"""Exercise Light Ramps against isolated HA Core and synthetic light entities."""

import asyncio
import socket
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest

pytest.importorskip("homeassistant.core")
pytest_asyncio = pytest.importorskip("pytest_asyncio")

from aiohttp import ClientSession
from homeassistant import loader
from homeassistant.auth.const import GROUP_ID_ADMIN, GROUP_ID_USER
from homeassistant.bootstrap import async_from_config_dict
from homeassistant.components import frontend
from homeassistant.config_entries import ConfigEntryDisabler
from homeassistant.core import HassJob, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError

from custom_components import light_ramps
from custom_components.light_ramps import source


@pytest.fixture(autouse=True)
def fast_debounce(monkeypatch):
    monkeypatch.setattr(source, "_DEBOUNCE_SECONDS", 0.02)


@asynccontextmanager
async def _running_hass(path, extra=None):
    """Run a real HA Core on a config directory, which may be reused to restart."""
    component = Path(light_ramps.__file__).parent
    custom_components = path / "custom_components"
    custom_components.mkdir(exist_ok=True)
    if not (link := custom_components / light_ramps.DOMAIN).exists():
        link.symlink_to(component, target_is_directory=True)
    instance = HomeAssistant(str(path))
    loader.async_setup(instance)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    try:
        assert (
            await async_from_config_dict(
                {
                    "homeassistant": {"time_zone": "Europe/Paris"},
                    "frontend": {},
                    "http": {"server_host": "127.0.0.1", "server_port": port},
                    "websocket_api": {},
                    **(extra or {}),
                },
                instance,
            )
            is instance
        )
        # Bind a free loopback port and exercise first-time integration setup
        # with HA's actual HTTP router already running.
        await instance.async_start()
        await instance.async_block_till_done()
        yield instance
    finally:
        await instance.async_stop(force=True)


@pytest_asyncio.fixture
async def hass(tmp_path):
    async with _running_hass(tmp_path) as instance:
        yield instance


def _light(hass, entity_id, minimum=2000, maximum=6500, *, state="off", modes=None):
    hass.states.async_set(
        entity_id,
        state,
        {
            "supported_color_modes": ["color_temp", "hs"] if modes is None else modes,
            "min_color_temp_kelvin": minimum,
            "max_color_temp_kelvin": maximum,
        },
    )


async def _flow(hass, target, name):
    form = await hass.config_entries.flow.async_init(
        light_ramps.DOMAIN, context={"source": "user"}
    )
    assert form["type"] == "form"
    return await hass.config_entries.flow.async_configure(
        form["flow_id"], {"name": name, "entity_id": target}
    )


async def _auth(hass, client, group):
    user = await hass.auth.async_create_user("Synthetic operator", group_ids=[group])
    refresh = await hass.auth.async_create_refresh_token(user, "http://localhost/")
    token = hass.auth.async_create_access_token(refresh)
    ws = await client.ws_connect("/api/websocket")
    assert (await ws.receive_json())["type"] == "auth_required"
    await ws.send_json({"type": "auth", "access_token": token})
    assert (await ws.receive_json())["type"] == "auth_ok"
    return ws


async def _send(ws, command_type, **kwargs):
    ws.command_id = getattr(ws, "command_id", 0) + 1
    await ws.send_json({"id": ws.command_id, "type": command_type, **kwargs})
    result = await ws.receive_json(timeout=10)
    assert result["id"] == ws.command_id
    return result


async def _command(ws, command, **kwargs):
    return await _send(ws, f"light_ramps/{command}", **kwargs)


async def _records(ws):
    result = await _command(ws, "list")
    return {record["entry_id"]: record for record in result["result"]}


def _card(entry, **settings):
    return {
        "type": "custom:light-ramps-card",
        "entry_id": entry.entry_id,
        "settings": settings,
    }


async def _save_cards(ws, *cards, url_path=None):
    """Save a dashboard as the frontend does, then wait for the scheduler."""
    saved = await _send(
        ws,
        "lovelace/config/save",
        url_path=url_path,
        config={"views": [{"cards": list(cards)}]},
    )
    assert saved["success"], saved
    return await _records(ws)


@asynccontextmanager
async def _admin(hass):
    async with ClientSession(base_url=f"http://127.0.0.1:{hass.http.server_port}") as client:
        ws = await _auth(hass, client, GROUP_ID_ADMIN)
        yield ws
        await ws.close()


@pytest.mark.asyncio
async def test_real_config_flow_websocket_and_static_asset(hass, monkeypatch):
    _light(hass, "light.first", 2200, 6700)
    _light(hass, "light.second", 2400, 5800)
    _light(hass, "light.white", modes=["brightness"])
    hass.states.async_set(
        "light.group", "off", {"entity_id": ["light.first", "light.second"]}
    )
    assert (await _flow(hass, "light.missing", "Missing"))["errors"] == {
        "entity_id": "invalid_light"
    }
    created = await _flow(hass, "light.group", "  Reading Room  ")
    assert created["type"] == "create_entry"
    entry = created["result"]
    assert entry.title == "Reading Room"
    assert entry.unique_id == "light.group:reading room"
    assert (await _flow(hass, "light.group", "ＲＥＡＤＩＮＧ   ROOM"))[
        "reason"
    ] == "already_configured"
    other = await _flow(hass, "light.white", "White")
    assert other["type"] == "create_entry"
    await hass.async_block_till_done()

    port = hass.http.server_port
    assert "frontend" in hass.config.components
    # Render the regular frontend shell, without completing the onboarding flow.
    monkeypatch.setattr(frontend.onboarding, "async_is_onboarded", lambda _: True)
    async with ClientSession(base_url=f"http://127.0.0.1:{port}") as client:
        async with client.get("/") as page:
            assert page.status == 200
            assert (await page.text()).count(f'import("{light_ramps.CARD_URL}")') == 1
        response = await client.get(light_ramps.CARD_URL)
        asset = Path(light_ramps.__file__).parent / "www" / "light-ramps-card.js"
        assert response.status == 200
        async with client.get(light_ramps.EDITOR_URL) as editor:
            assert editor.status == 200
            assert await editor.read() == asset.with_name("light-ramps-editor.js").read_bytes()
        assert "javascript" in response.content_type
        assert await response.read() == asset.read_bytes()

        admin = await _auth(hass, client, GROUP_ID_ADMIN)
        non_admin = await _auth(hass, client, GROUP_ID_USER)
        args = {"entry_id": entry.entry_id}
        for command, extra in (("list", {}), ("validate", {**args, "settings": {}})):
            denied = await _command(non_admin, command, **extra)
            assert denied["error"]["code"] == "unauthorized"
        removed = await _command(admin, "save", **args, settings={"enabled": True})
        assert removed["error"]["code"] == "unknown_command"
        records = await _records(admin)
        assert len(records) == 2
        defaults = light_ramps.Settings().to_dict()
        for wire, internal in {"start": "start_minute", "end": "end_minute", "duration": "duration_minutes"}.items():
            defaults[wire] = defaults.pop(internal)
        assert records[entry.entry_id] == {
            **args,
            "title": "Reading Room",
            "settings": defaults,
            "active_window": None,
            "capabilities": {
                "temperature": True,
                "rgb": True,
                "min_kelvin": 2400,
                "max_kelvin": 5800,
            },
            "source": {"state": "none", "code": None, "message": None, "dashboards": []},
        }

        async def validate(target, **settings):
            result = await _command(admin, "validate", entry_id=target, settings=settings)
            return result["result"]

        rgb = {
            "enabled": True,
            "mode": "rgb",
            "start_rgb": [0, 0, 0],
            "end_rgb": [1, 2, 3],
        }
        white = other["result"].entry_id
        assert (await validate(white, **rgb))["code"] == "unsupported_mode"
        assert (await validate("missing"))["code"] == "not_found"
        assert (await validate(entry.entry_id, steps=True))["code"] == "invalid_settings"
        assert (await validate(entry.entry_id, start_minute=1))["code"] == "invalid_settings"
        temperature = {"mode": "temperature", "start_kelvin": 2399, "end_kelvin": 5800}
        assert (await validate(entry.entry_id, **temperature))["code"] == "invalid_settings"
        assert await validate(entry.entry_id, **rgb) == {
            "valid": True, "code": None, "message": None,
        }
        assert entry.data["settings"] == light_ramps.Settings().to_dict()
        assert not entry.runtime_data.settings.enabled

        wanted = {**temperature, "enabled": True, "start_kelvin": 2400,
                  "start": "09:05", "end": 1065, "duration": 50}
        denied = await _send(
            non_admin, "lovelace/config/save",
            config={"views": [{"cards": [_card(entry, **wanted)]}]},
        )
        assert denied["error"]["code"] == "unauthorized"
        assert (await _records(admin))[entry.entry_id]["source"]["state"] == "none"
        assert not entry.runtime_data.settings.enabled

        record = (await _save_cards(admin, _card(entry, **wanted)))[entry.entry_id]
        assert record["source"] == {
            "state": "applied", "code": None, "message": None, "dashboards": [None],
        }
        assert record["active_window"]["start"] < record["active_window"]["end"]
        settings = record["settings"]
        assert settings["enabled"] and settings["start_kelvin"] == 2400
        assert (settings["start"], settings["end"], settings["duration"]) == (545, 1065, 50)
        stored = entry.data["settings"]
        assert entry.runtime_data.settings.to_dict() == stored
        assert (stored["start_minute"], stored["end_minute"], stored["duration_minutes"]) == (545, 1065, 50)

        hass.states.async_set("light.second", "unavailable")
        record = (await _save_cards(admin, _card(entry, **{**wanted, "enabled": False})))[entry.entry_id]
        assert record["source"]["state"] == "applied"
        assert not record["settings"]["enabled"] and record["active_window"] is None
        await non_admin.close()
        await admin.close()


@pytest.mark.asyncio
async def test_duration_only_save_clamps_steps_and_runs_short_ramp(hass, monkeypatch):
    start = datetime(2026, 2, 1, 9, tzinfo=ZoneInfo("Europe/Paris"))
    clock = SimpleNamespace(now=start - timedelta(seconds=1))
    monkeypatch.setattr(
        light_ramps, "dt_util", SimpleNamespace(DEFAULT_TIME_ZONE=start.tzinfo, now=lambda: clock.now)
    )
    timers = []

    def track(hass, action, point):
        timers.append((action, point))
        return lambda: timers.remove((action, point))

    monkeypatch.setattr(light_ramps, "async_track_point_in_utc_time", track)
    calls = []

    @callback
    def record(call):
        calls.append((clock.now, call.service, call.data.get("brightness")))

    hass.services.async_register("light", "turn_on", record)
    hass.services.async_register("light", "turn_off", record)
    _light(hass, "light.lamp")
    entry = (await _flow(hass, "light.lamp", "Short ramp"))["result"]
    async with _admin(hass) as admin:

        async def save(**settings):
            return (await _save_cards(admin, _card(entry, **settings)))[entry.entry_id]

        assert (await save(duration=25, steps=50))["source"]["state"] == "applied"
        stored = entry.data["settings"]
        for changes in ({"duration": 16}, {"duration": 1, "steps": 3}, {"duration": 10, "steps": 21}):
            record = await save(**changes)
            assert record["source"]["state"] == "invalid"
            assert record["source"]["code"] == "invalid_settings"
            assert entry.data["settings"] == stored
            assert entry.runtime_data.settings.to_dict() == stored
        # An omitted count is lowered to what the duration allows.
        assert (await save(duration=1))["settings"]["steps"] == 2
        assert entry.data["settings"]["steps"] == entry.runtime_data.settings.steps == 2
        record = await save(duration=1, end=542, enabled=True)
        window = record["active_window"]
        assert [offset for _, offset in window["steps"]] == [0, 60, 90, 120]
        assert not calls
        for instant_ms, _ in window["steps"]:
            ((action, point),) = timers
            timers.clear()
            assert point.timestamp() * 1000 == instant_ms
            clock.now = point
            action(point)
            await hass.async_block_till_done()
        assert calls == [
            (start + timedelta(seconds=offset), service, brightness)
            for offset, service, brightness in (
                (0, "turn_on", 51), (60, "turn_on", 102),
                (90, "turn_on", 51), (120, "turn_off", None),
            )
        ]
        assert (await save(duration=0))["settings"]["steps"] == 1


@pytest.mark.asyncio
async def test_legacy_steps_normalize_at_setup_list_conflict_and_save(hass, monkeypatch):
    monkeypatch.setattr(light_ramps, "async_track_point_in_utc_time", lambda *_: lambda: None)
    _light(hass, "light.lamp")
    legacy = (await _flow(hass, "light.lamp", "Legacy"))["result"]
    alternate = (await _flow(hass, "light.lamp", "Alternate"))["result"]
    old_settings = {**legacy.data["settings"], "duration_minutes": 10, "steps": 60, "enabled": True}
    assert await hass.config_entries.async_unload(legacy.entry_id)
    hass.config_entries.async_update_entry(legacy, data={**legacy.data, "settings": old_settings})
    assert await hass.config_entries.async_setup(legacy.entry_id)
    assert legacy.runtime_data.settings.steps == 20
    async with _admin(hass) as admin:
        records = await _records(admin)
        assert records[legacy.entry_id]["settings"]["steps"] == 20
        assert legacy.data["settings"] == old_settings  # No rewrite until a change.
        records = await _save_cards(admin, _card(alternate, enabled=True))
        assert records[alternate.entry_id]["source"]["code"] == "schedule_conflict"
        same = {"duration": 10, "enabled": True, "steps": 20}
        records = await _save_cards(admin, _card(legacy, **same))
        assert records[legacy.entry_id]["source"]["state"] == "applied"
        assert legacy.data["settings"] == old_settings
        records = await _save_cards(admin, _card(legacy, **{**same, "steps": 60}))
        assert records[legacy.entry_id]["source"]["code"] == "invalid_settings"
        assert legacy.data["settings"] == old_settings
        records = await _save_cards(admin, _card(legacy, **same, brightness=55))
        assert legacy.data["settings"] == {**old_settings, "steps": 20, "brightness": 55}
        assert await hass.config_entries.async_reload(legacy.entry_id)
        assert legacy.runtime_data.settings.to_dict() == legacy.data["settings"]


@pytest.mark.asyncio
async def test_named_schedules_conflicts_and_active_windows(hass, monkeypatch):
    zone = ZoneInfo("Europe/Paris")
    clock = SimpleNamespace(now=datetime(2026, 2, 2, 0, 30, tzinfo=zone))
    monkeypatch.setattr(
        light_ramps, "dt_util", SimpleNamespace(DEFAULT_TIME_ZONE=zone, now=lambda: clock.now)
    )
    monkeypatch.setattr(light_ramps, "async_track_point_in_utc_time", lambda *_: lambda: None)
    _light(hass, "light.lamp")
    _light(hass, "light.unrelated")
    hass.states.async_set("light.inner", "off", {"entity_id": ["light.lamp"]})
    hass.states.async_set("light.outer", "off", {"entity_id": ["light.inner"]})
    legacy = (await _flow(hass, "light.lamp", "Night shift"))["result"]
    hass.config_entries.async_update_entry(legacy, unique_id="light.lamp")
    assert (await _flow(hass, "light.lamp", " NIGHT  SHIFT "))["reason"] == "already_configured"
    second = (await _flow(hass, "light.lamp", "Morning: show"))["result"]
    grouped = (await _flow(hass, "light.outer", "Group"))["result"]
    unrelated = (await _flow(hass, "light.unrelated", "Night shift"))["result"]
    assert second.unique_id == "light.lamp:morning: show"
    assert second.data["settings"]["enabled"] is False

    async with _admin(hass) as admin:
        cards = {}

        async def save(entry, **settings):
            cards[entry.entry_id] = _card(entry, **settings)
            return (await _save_cards(admin, *cards.values()))[entry.entry_id]

        overnight = {"start": 23 * 60, "end": 60, "duration": 0, "enabled": True}
        record = await save(legacy, **overnight)
        expected = {
            "start": int(datetime(2026, 2, 1, 22, tzinfo=UTC).timestamp() * 1000),
            "end": int(datetime(2026, 2, 2, 0, tzinfo=UTC).timestamp() * 1000),
        }
        expected["steps"] = [[expected["start"], 0], [expected["end"], 7200]]
        assert record["active_window"] == expected
        for entry, start in ((second, 45), (second, 60), (grouped, 0)):
            record = await save(entry, start=start, end=120, duration=0, enabled=True)
            assert record["source"]["state"] == "invalid"
            assert record["source"]["code"] == "schedule_conflict"
            assert '"Night shift"' in record["source"]["message"]
            assert entry.data["settings"]["enabled"] is False
            del cards[entry.entry_id]
        assert (await save(grouped, **{**overnight, "enabled": False}))["source"]["state"] == "applied"
        assert (await save(unrelated, **overnight))["source"]["state"] == "applied"
        record = await save(second, start=61, end=120, duration=0, enabled=True)
        assert record["source"]["state"] == "applied"
        record = await save(legacy, **{**overnight, "end": 61})
        assert record["source"]["code"] == "schedule_conflict"
        record = await save(legacy, **{**overnight, "end": "60"})
        assert record["source"]["code"] == "invalid_settings"
        assert legacy.unique_id == "light.lamp"
        assert legacy.data["settings"]["end_minute"] == 60
        assert legacy.runtime_data.settings.end_minute == 60

        clock.now = datetime(2026, 2, 2, 1, tzinfo=zone)  # Exact final-off deadline.
        records = await _records(admin)
        window = records[legacy.entry_id]["active_window"]
        assert window["start"] == expected["start"] + 86_400_000
        assert window["end"] == expected["end"] + 86_400_000
        assert window["steps"] == [[window["start"], 0], [window["end"], 7200]]
        assert records[grouped.entry_id]["active_window"] is None


@pytest.mark.asyncio
async def test_active_window_steps_match_spring_forward_scheduler(hass, monkeypatch):
    zone = ZoneInfo("Europe/Paris")
    now = datetime(2026, 3, 29, 1, 45, tzinfo=zone)
    monkeypatch.setattr(
        light_ramps, "dt_util", SimpleNamespace(DEFAULT_TIME_ZONE=zone, now=lambda: now)
    )
    scheduled = []

    def track(hass, action, point):
        scheduled.append(point)
        return lambda: None

    monkeypatch.setattr(light_ramps, "async_track_point_in_utc_time", track)
    _light(hass, "light.lamp")
    entry = (await _flow(hass, "light.lamp", "Spring"))["result"]

    def epoch_ms(hour, minute=0, second=0):
        return int(datetime(2026, 3, 29, hour, minute, second, tzinfo=UTC).timestamp() * 1000)

    async with _admin(hass) as admin:
        card = _card(entry, start=60, end=240, duration=90, steps=5, enabled=True)
        saved = (await _save_cards(admin, card))[entry.entry_id]
        window = saved["active_window"]
        assert window == {
            "start": epoch_ms(0),
            "end": epoch_ms(2),
            "steps": [
                [epoch_ms(0), 0],
                [epoch_ms(0, 22, 30), 1350],
                [epoch_ms(0, 45), 2700],
                [epoch_ms(1), 6480],  # Last of the steps in the missing 02:00 hour.
                [epoch_ms(1, 6), 7560],
                [epoch_ms(1, 24), 8640],
                [epoch_ms(1, 42), 9720],
                [epoch_ms(2), 10800],  # Final off.
            ],
        }
        now_ms = int(now.timestamp() * 1000)
        assert max(offset for instant, offset in window["steps"] if instant <= now_ms) == 2700
        assert min(instant for instant, _ in window["steps"] if instant > now_ms) == epoch_ms(1)
        assert scheduled == [datetime(2026, 3, 29, 1, tzinfo=UTC)]
        assert await _records(admin) == {entry.entry_id: saved}

        await hass.config_entries.async_set_disabled_by(entry.entry_id, ConfigEntryDisabler.USER)
        disabled = (await _records(admin))[entry.entry_id]
        assert disabled["settings"] == saved["settings"]
        assert disabled["active_window"] is None


@pytest.mark.asyncio
async def test_runtime_off_wins_when_dst_compresses_two_schedule_boundaries(hass, monkeypatch):
    zone = ZoneInfo("Europe/Paris")
    start = datetime(2026, 3, 29, 1, 45, tzinfo=zone)
    clock = SimpleNamespace(now=start)
    monkeypatch.setattr(
        light_ramps, "dt_util", SimpleNamespace(DEFAULT_TIME_ZONE=zone, now=lambda: clock.now)
    )
    timers = []

    def track(hass, action, point):
        timers.append((action, point))
        return lambda: None

    monkeypatch.setattr(light_ramps, "async_track_point_in_utc_time", track)
    _light(hass, "light.lamp")
    early = (await _flow(hass, "light.lamp", "Early"))["result"]
    later = (await _flow(hass, "light.lamp", "Later"))["result"]
    early.runtime_data.replace(light_ramps.Settings(
        enabled=True, start_minute=60, end_minute=140, duration_minutes=0, steps=1
    ))
    later.runtime_data.replace(light_ramps.Settings(
        enabled=True, start_minute=160, end_minute=240, duration_minutes=0, steps=1
    ))
    calls = []

    @callback
    def record(call):
        calls.append(call.service)

    hass.services.async_register("light", "turn_on", record)
    hass.services.async_register("light", "turn_off", record)
    assert len(timers) == 2
    both = datetime(2026, 3, 29, 3, tzinfo=zone)
    clock.now = both
    for action, point in reversed(timers.copy()):
        assert point == both
        action(point)
    await hass.async_block_till_done()
    assert calls == ["turn_off"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("settings", "service_payload"),
    [
        ({}, {}),
        (
            {"mode": "temperature", "start_kelvin": 3000, "end_kelvin": 6200},
            {"color_temp_kelvin": 5800},
        ),
        (
            {"mode": "rgb", "start_rgb": [10, 0, 0], "end_rgb": [100, 25, 50]},
            {"rgb_color": (100, 25, 50)},
        ),
    ],
)
async def test_runtime_skips_stale_events_and_isolates_service_failure(
    hass, monkeypatch, settings, service_payload
):
    zone = ZoneInfo("Europe/Paris")
    clock = SimpleNamespace(now=datetime(2026, 2, 1, 8, 59, tzinfo=zone))
    monkeypatch.setattr(
        light_ramps,
        "dt_util",
        SimpleNamespace(DEFAULT_TIME_ZONE=zone, now=lambda: clock.now),
    )
    scheduled = []
    cancelled = []
    calls = []

    def track(hass, action, point):
        scheduled.append((action, point))
        return lambda: cancelled.append(point)

    @callback
    def record(call):
        calls.append((call.service, dict(call.data), len(scheduled)))
        if call.service == "turn_on" and call.data["entity_id"] == "light.first":
            raise HomeAssistantError("synthetic light failed")

    monkeypatch.setattr(light_ramps, "async_track_point_in_utc_time", track)
    hass.services.async_register("light", "turn_on", record)
    hass.services.async_register("light", "turn_off", record)
    _light(hass, "light.first")
    _light(hass, "light.second", maximum=5800)
    hass.states.async_set(
        "light.group", "off", {"entity_id": ["light.first", "light.second"]}
    )
    created = await _flow(hass, "light.group", "Timers")
    entry = created["result"]
    assert calls == [] and scheduled == []
    entry.runtime_data.replace(
        light_ramps.Settings.from_dict(
            {**settings, "enabled": True, "duration_minutes": 0, "steps": 1}
        )
    )
    assert calls == [] and len(scheduled) == 1
    start_action, start_time = scheduled[-1]
    assert (start_time.hour, start_time.utcoffset()) == (9, timedelta(hours=1))
    clock.now = start_time
    start_action(start_time)
    await hass.async_block_till_done()
    assert calls == [
        (
            "turn_on",
            {"brightness": 102, "entity_id": "light.first", **service_payload},
            2,
        ),
        (
            "turn_on",
            {"brightness": 102, "entity_id": "light.second", **service_payload},
            2,
        ),
    ]
    off_action, off_time = scheduled[-1]
    clock.now = off_time
    off_action(off_time)
    await hass.async_block_till_done()
    assert calls[-2:] == [
        ("turn_off", {"entity_id": "light.first"}, 3),
        ("turn_off", {"entity_id": "light.second"}, 3),
    ]
    next_action, next_time = scheduled[-1]
    clock.now = next_time + timedelta(hours=2)
    next_action(next_time)
    assert len(calls) == 4 and len(scheduled) == 4
    stale_action, stale_time = scheduled[-1]
    assert await hass.config_entries.async_unload(entry.entry_id)
    clock.now = stale_time
    stale_action(stale_time)
    assert stale_time in cancelled and len(calls) == 4 and len(scheduled) == 4


async def _transport_schedule(hass, monkeypatch):
    start = datetime(2026, 2, 1, 9, tzinfo=ZoneInfo("Europe/Paris"))
    clock = SimpleNamespace(now=start - timedelta(seconds=1))
    monkeypatch.setattr(
        light_ramps,
        "dt_util",
        SimpleNamespace(DEFAULT_TIME_ZONE=start.tzinfo, now=lambda: clock.now),
    )
    events = [
        (start + timedelta(seconds=index), payload)
        for index, payload in enumerate(
            ({"brightness": 1}, {"brightness": 2}, {"brightness": 3}, None)
        )
    ]
    monkeypatch.setattr(
        light_ramps,
        "next_event",
        lambda settings, now: next(
            (event for event in events if settings.enabled and event[0] > now), None
        ),
    )
    timer = []

    def track(hass, action, point):
        timer[:] = [(action, point)]
        return lambda: timer.clear()

    monkeypatch.setattr(light_ramps, "async_track_point_in_utc_time", track)
    _light(hass, "light.transport")
    entry = (await _flow(hass, "light.transport", "Transport"))["result"]
    entry.runtime_data.replace(light_ramps.Settings.from_dict({"enabled": True}))

    async def fire():
        ((action, point),) = timer
        clock.now = point
        # Run through the actual HA job API, regardless of the timer job type.
        hass.async_run_hass_job(HassJob(action), point)
        await asyncio.sleep(0)

    return entry, clock, fire


@pytest.mark.asyncio
async def test_runtime_serializes_off_after_blocked_on(hass, monkeypatch):
    _, _, fire = await _transport_schedule(hass, monkeypatch)
    calls = []
    started = asyncio.Event()
    release = asyncio.Event()
    off = asyncio.Event()

    async def turn_on(call):
        calls.append(("on", call.data["brightness"]))
        started.set()
        await release.wait()
        calls.append(("on done", call.data["brightness"]))

    async def turn_off(call):
        calls.append(("off", None))
        off.set()

    hass.services.async_register("light", "turn_on", turn_on)
    hass.services.async_register("light", "turn_off", turn_off)
    try:
        await fire()
        await asyncio.wait_for(started.wait(), timeout=1)
        for _ in range(3):
            await fire()
        assert calls == [("on", 1)]
    finally:
        release.set()
    await asyncio.wait_for(off.wait(), timeout=1)
    await hass.async_block_till_done()
    assert calls == [("on", 1), ("on done", 1), ("off", None)]


@pytest.mark.asyncio
@pytest.mark.parametrize("outcome", ["latest", "expired", "edited"])
async def test_runtime_keeps_only_latest_fresh_step(hass, monkeypatch, outcome):
    entry, clock, fire = await _transport_schedule(hass, monkeypatch)
    calls = []
    started = asyncio.Event()
    release = asyncio.Event()

    async def turn_on(call):
        brightness = call.data["brightness"]
        calls.append(brightness)
        if brightness == 1:
            started.set()
            await release.wait()

    hass.services.async_register("light", "turn_on", turn_on)
    try:
        await fire()
        await asyncio.wait_for(started.wait(), timeout=1)
        await fire()
        await fire()
        if outcome == "expired":
            clock.now += timedelta(seconds=3)
        elif outcome == "edited":
            entry.runtime_data.replace(light_ramps.Settings())
        assert calls == [1]
    finally:
        release.set()
    await hass.async_block_till_done()
    assert calls == ([1, 3] if outcome == "latest" else [1])


@pytest.mark.asyncio
@pytest.mark.parametrize("unload", [False, True], ids=["timeout", "unload"])
async def test_runtime_does_not_wait_for_service_cancellation_cleanup(
    hass, monkeypatch, unload
):
    monkeypatch.setattr(light_ramps, "_SERVICE_TIMEOUT_SECONDS", 5 if unload else 0.1)
    entry, clock, fire = await _transport_schedule(hass, monkeypatch)
    calls = []
    started = asyncio.Event()
    cancelled = asyncio.Event()
    release = asyncio.Event()
    done = asyncio.Event()
    off = asyncio.Event()

    async def turn_on(call):
        calls.append("on")
        started.set()
        try:
            await asyncio.Future()
        except asyncio.CancelledError:
            cancelled.set()
            await release.wait()
            raise
        finally:
            done.set()

    async def turn_off(call):
        calls.append("off")
        off.set()

    hass.services.async_register("light", "turn_on", turn_on)
    hass.services.async_register("light", "turn_off", turn_off)
    try:
        await fire()
        await asyncio.wait_for(started.wait(), timeout=1)
        for _ in range(3):
            await fire()
        # A timely final off must survive a delay that would expire an on step.
        clock.now += timedelta(seconds=3)
        if unload:
            unloading = hass.async_create_task(
                hass.config_entries.async_unload(entry.entry_id)
            )
            done_tasks, _ = await asyncio.wait((unloading,), timeout=1)
            assert unloading in done_tasks and unloading.result()
        else:
            await asyncio.wait_for(off.wait(), timeout=1)
        await asyncio.wait_for(cancelled.wait(), timeout=1)
        assert not done.is_set()
        assert calls == (["on"] if unload else ["on", "off"])
    finally:
        release.set()
    await asyncio.wait_for(done.wait(), timeout=1)
    await hass.async_block_till_done()
    assert calls == (["on"] if unload else ["on", "off"])


@pytest.mark.asyncio
async def test_real_ha_point_timer_dispatches_only_after_deadline(hass, monkeypatch):
    _light(hass, "light.clock")
    received = asyncio.Event()
    calls = []

    @callback
    def record(call):
        calls.append(dict(call.data))
        received.set()

    hass.services.async_register("light", "turn_on", record)
    entry = (await _flow(hass, "light.clock", "Timer smoke test"))["result"]
    deadline = light_ramps.dt_util.now() + timedelta(milliseconds=100)
    monkeypatch.setattr(
        light_ramps,
        "next_event",
        lambda settings, now: (
            (deadline, {"brightness": 37})
            if settings.enabled and now < deadline
            else None
        ),
    )
    entry.runtime_data.replace(light_ramps.Settings.from_dict({"enabled": True}))
    assert not calls
    await asyncio.wait_for(received.wait(), timeout=3)
    assert calls == [{"entity_id": "light.clock", "brightness": 37}]
