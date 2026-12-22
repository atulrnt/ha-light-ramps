"""Exercise Light Ramps against isolated HA Core and synthetic light entities."""

import asyncio
import socket
from datetime import datetime, timedelta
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
from homeassistant.core import HassJob, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError

from custom_components import light_ramps


@pytest_asyncio.fixture
async def hass(tmp_path):
    component = Path(light_ramps.__file__).parent
    custom_components = tmp_path / "custom_components"
    custom_components.mkdir()
    (custom_components / light_ramps.DOMAIN).symlink_to(
        component, target_is_directory=True
    )
    instance = HomeAssistant(str(tmp_path))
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


async def _command(ws, command_id, command, **kwargs):
    await ws.send_json({"id": command_id, "type": f"light_ramps/{command}", **kwargs})
    result = await ws.receive_json(timeout=3)
    assert result["id"] == command_id
    return result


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
    assert (await _flow(hass, "light.group", "Duplicate"))[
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
        assert "javascript" in response.content_type
        assert await response.read() == asset.read_bytes()

        admin = await _auth(hass, client, GROUP_ID_ADMIN)
        non_admin = await _auth(hass, client, GROUP_ID_USER)
        args = {"entry_id": entry.entry_id}
        denied = await _command(non_admin, 1, "list")
        assert denied["error"]["code"] == "unauthorized"
        denied = await _command(
            non_admin, 2, "save", **args, settings={"enabled": True}
        )
        assert denied["error"]["code"] == "unauthorized"
        result = await _command(admin, 1, "list")
        records = {record["entry_id"]: record for record in result["result"]}
        assert len(records) == 2
        defaults = light_ramps.Settings().to_dict()
        for wire, internal in {"start": "start_minute", "end": "end_minute", "duration": "duration_minutes"}.items():
            defaults[wire] = defaults.pop(internal)
        assert records[entry.entry_id] == {
            **args,
            "title": "Reading Room",
            "settings": defaults,
            "capabilities": {
                "temperature": True,
                "rgb": True,
                "min_kelvin": 2400,
                "max_kelvin": 5800,
            },
        }
        rgb = {
            "enabled": True,
            "mode": "rgb",
            "start_rgb": [0, 0, 0],
            "end_rgb": [1, 2, 3],
        }
        denied = await _command(
            admin, 2, "save", entry_id=other["result"].entry_id, settings=rgb
        )
        assert denied["error"]["code"] == "unsupported_mode"
        hass.states.async_set("light.second", "unavailable")
        denied = await _command(admin, 3, "save", **args, settings=rgb)
        assert denied["error"]["code"] == "capabilities_unavailable"
        _light(hass, "light.second", 2400, 5800)
        temperature = {
            "enabled": False,
            "mode": "temperature",
            "start_kelvin": 2399,
            "end_kelvin": 5800,
        }
        denied = await _command(admin, 4, "save", **args, settings=temperature)
        assert denied["error"]["code"] == "invalid_settings"
        denied = await _command(admin, 5, "save", **args, settings={"steps": True})
        assert denied["error"]["code"] == "invalid_settings"
        assert entry.data["settings"] == light_ramps.Settings().to_dict()
        saved = await _command(
            admin,
            6,
            "save",
            **args,
            settings={**temperature, "enabled": True, "start_kelvin": 2400,
                      "start": 545, "end": 1065, "duration": 50},
        )
        assert saved["success"]
        settings = saved["result"]["settings"]
        assert settings["enabled"] and settings["start_kelvin"] == 2400
        assert (settings["start"], settings["end"], settings["duration"]) == (545, 1065, 50)
        stored = entry.data["settings"]
        assert entry.runtime_data.settings.to_dict() == stored
        assert (stored["start_minute"], stored["end_minute"], stored["duration_minutes"]) == (545, 1065, 50)
        reread = await _command(admin, 7, "list")
        assert saved["result"] in reread["result"]
        hass.states.async_set("light.second", "unavailable")
        disabled = await _command(admin, 8, "save", **args, settings={"enabled": False})
        assert disabled["success"] and not disabled["result"]["settings"]["enabled"]
        await non_admin.close()
        await admin.close()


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
            {**settings, "enabled": True, "duration_minutes": 0}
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
