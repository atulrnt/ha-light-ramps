"""Saved dashboard cards are the source of the scheduler settings."""

import asyncio
import json

import pytest

pytest.importorskip("homeassistant.core")

from homeassistant.components.lovelace.const import LOVELACE_DATA
from homeassistant.config_entries import ConfigEntryDisabler
from homeassistant.core import callback
from homeassistant.util import dt as dt_util

from custom_components import light_ramps
from custom_components.light_ramps import source
from test_ha_integration import (  # noqa: F401  (imported fixtures)
    _admin,
    _card,
    _command,
    _flow,
    _light,
    _records,
    _running_hass,
    _save_cards,
    _send,
    fast_debounce,
    hass,
)

DEFAULTS = light_ramps.Settings()


def _window(start, end, **extra):
    return {"start": start, "end": end, "duration": 0, "enabled": True, **extra}


async def _entry(hass, target="light.lamp", name="Lamp"):
    if hass.states.get(target) is None:
        _light(hass, target)
    entry = (await _flow(hass, target, name))["result"]
    await hass.async_block_till_done()
    return entry


async def _dashboard(admin, url_path):
    created = await _send(
        admin, "lovelace/dashboards/create", url_path=url_path, title=url_path
    )
    assert created["success"], created
    return created["result"]["id"]


async def _save(admin, config, url_path=None):
    saved = await _send(admin, "lovelace/config/save", url_path=url_path, config=config)
    assert saved["success"], saved
    return await _records(admin)


@pytest.mark.asyncio
async def test_nested_cards_multiple_dashboards_conflicts_and_removal(hass):
    entry = await _entry(hass)
    wanted = _card(entry, brightness=70, enabled=True)
    by_title = {
        "type": "custom:light-ramps-card",
        "schedule": "Lamp",
        # The same settings spelled differently are still identical.
        "settings": {"brightness": 70, "enabled": True, "start": "09:00", "steps": 6},
    }
    nested = {
        "views": [
            {
                "type": "sections",
                "sections": [
                    {
                        "cards": [
                            {
                                "type": "vertical-stack",
                                "cards": [
                                    {
                                        "type": "conditional",
                                        "conditions": [],
                                        "card": wanted,
                                    }
                                ],
                            }
                        ]
                    }
                ],
            }
        ]
    }
    ignored = [
        {"type": "custom:light-ramps-card", "entry_id": entry.entry_id},
        {"type": "custom:light-ramps-card", "settings": {"brightness": 1}},
        {"type": "custom:light-ramps-card", "entry_id": "gone", "settings": {}},
        {"type": "custom:light-ramps-card", "entry_id": ["bad"], "settings": {}},
        {"type": "custom:light-ramps-card", "schedule": "Nope", "settings": {}},
        {**_card(entry, brightness=1), "schedule": "Other title"},
        None,
        "text",
    ]
    async with _admin(hass) as admin:
        await _dashboard(admin, "dash-two")
        records = await _save(admin, nested)
        assert records[entry.entry_id]["source"]["state"] == "applied"
        assert entry.runtime_data.settings.brightness == 70
        records = await _save_cards(admin, by_title, *ignored, url_path="dash-two")
        status = records[entry.entry_id]["source"]
        assert status["state"] == "applied"
        assert sorted(status["dashboards"], key=str) == [None, "dash-two"]

        records = await _save_cards(
            admin, _card(entry, brightness=20, enabled=True), url_path="dash-two"
        )
        status = records[entry.entry_id]["source"]
        assert (status["state"], status["code"]) == ("conflict", "conflicting_cards")
        assert entry.runtime_data.settings.brightness == 70

        # An invalid card which differs from a valid one is a conflict as well.
        records = await _save_cards(
            admin, _card(entry, brightness=0), url_path="dash-two"
        )
        assert records[entry.entry_id]["source"]["state"] == "conflict"
        records = await _save(admin, {"views": []})
        assert records[entry.entry_id]["source"]["state"] == "invalid"
        assert entry.runtime_data.settings.brightness == 70

        records = await _save_cards(admin, url_path="dash-two")
        assert records[entry.entry_id]["source"] == {
            "state": "none", "code": None, "message": None, "dashboards": [],
        }
        assert entry.data["settings"]["brightness"] == 70
        assert entry.runtime_data.settings.enabled

        # Deleting a whole dashboard config or dashboard keeps the settings too.
        await _save_cards(admin, _card(entry, brightness=30), url_path="dash-two")
        assert entry.runtime_data.settings.brightness == 30
        deleted = await _send(admin, "lovelace/config/delete", url_path="dash-two")
        assert deleted["success"]
        assert (await _records(admin))[entry.entry_id]["source"]["state"] == "none"
        await _save_cards(admin, _card(entry, brightness=35), url_path="dash-two")
        removed = await _send(
            admin, "lovelace/dashboards/delete", dashboard_id="dash_two"
        )
        assert removed["success"], removed
        assert (await _records(admin))[entry.entry_id]["source"]["state"] == "none"
        assert entry.runtime_data.settings.brightness == 35


@pytest.mark.asyncio
async def test_applying_an_active_window_does_not_command_lights(hass):
    calls = []

    @callback
    def record(call):
        calls.append(call.service)

    hass.services.async_register("light", "turn_on", record)
    hass.services.async_register("light", "turn_off", record)
    entry = await _entry(hass)
    now = dt_util.now()
    minute = 60 * now.hour + now.minute
    async with _admin(hass) as admin:
        await _save_cards(
            admin, _card(entry, **_window((minute - 30) % 1440, (minute + 30) % 1440))
        )
        assert entry.runtime_data.settings.enabled
        await hass.async_block_till_done()
        assert not calls


@pytest.mark.asyncio
async def test_windows_are_judged_as_a_whole(hass):
    morning = await _entry(hass, name="Morning")
    evening = await _entry(hass, name="Evening")
    other = await _entry(hass, "light.other", "Other")
    noon = await _entry(hass, name="Noon")
    entries = (morning, evening, noon)

    def starts():
        return [entry.runtime_data.settings.start_minute for entry in entries]

    async with _admin(hass) as admin:
        records = await _save_cards(
            admin,
            _card(morning, **_window(60, 120)),
            _card(evening, **_window(180, 240)),
        )
        assert [records[e.entry_id]["source"]["state"] for e in (morning, evening)] == [
            "applied", "applied",
        ]
        records = await _save_cards(
            admin,
            _card(morning, **_window(180, 240)),
            _card(evening, **_window(60, 120)),
        )
        assert starts() == [180, 60, 540]
        assert all(
            records[e.entry_id]["source"]["state"] == "applied"
            for e in (morning, evening)
        )

        # Morning hits evening, which stays put, so only morning is refused.
        # Noon collides only with that refused window and therefore applies.
        records = await _save_cards(
            admin,
            _card(morning, **_window(90, 400)),
            _card(evening, **_window(60, 120)),
            _card(noon, **_window(300, 350)),
            _card(other, **_window(90, 400)),
        )
        assert records[morning.entry_id]["source"]["code"] == "schedule_conflict"
        assert records[noon.entry_id]["source"]["state"] == "applied"
        assert starts() == [180, 60, 300]
        assert other.runtime_data.settings.start_minute == 90

        # Two changes colliding with each other are both refused.
        records = await _save_cards(
            admin,
            _card(morning, **_window(700, 800)),
            _card(evening, **_window(750, 850)),
        )
        assert [records[e.entry_id]["source"]["code"] for e in (morning, evening)] == [
            "schedule_conflict", "schedule_conflict",
        ]
        assert starts() == [180, 60, 300]

        records = await _save_cards(
            admin,
            _card(morning, **_window(500, 560, enabled=False)),
            _card(evening, **_window(500, 560, enabled=False)),
        )
        assert not morning.runtime_data.settings.enabled
        assert not evening.runtime_data.settings.enabled


@pytest.mark.asyncio
async def test_colors_rejected_only_when_known_unsupported(hass):
    _light(hass, "light.white", modes=["brightness"])
    hass.states.async_set("light.offline", "unavailable")
    hass.states.async_set("light.narrow", "off", {
        "supported_color_modes": ["color_temp"],
        "min_color_temp_kelvin": 2700,
        "max_color_temp_kelvin": 4000,
    })
    hass.states.async_set(
        "light.group", "off", {"entity_id": ["light.offline", "light.narrow"]}
    )
    white = await _entry(hass, "light.white", "White")
    offline = await _entry(hass, "light.offline", "Offline")
    group = await _entry(hass, "light.group", "Group")
    rgb = {"mode": "rgb", "start_rgb": [1, 2, 3], "end_rgb": [4, 5, 6], "enabled": True}
    warm = {"mode": "temperature", "start_kelvin": 2000, "end_kelvin": 3000, "enabled": True}
    async with _admin(hass) as admin:
        records = await _save_cards(admin, _card(white, **rgb), _card(offline, **rgb))
        assert records[white.entry_id]["source"]["code"] == "unsupported_mode"
        assert records[offline.entry_id]["source"]["state"] == "applied"
        records = await _save_cards(admin, _card(group, **warm, start=60, end=120, duration=0))
        assert records[group.entry_id]["source"]["code"] == "invalid_settings"
        assert "2700 and 4000" in records[group.entry_id]["source"]["message"]
        records = await _save_cards(
            admin, _card(group, **{**warm, "start_kelvin": 2700}, start=60, end=120, duration=0)
        )
        assert records[group.entry_id]["source"]["state"] == "applied"


@pytest.mark.asyncio
async def test_malformed_and_strategy_dashboards_do_not_crash(hass):
    entry = await _entry(hass)
    async with _admin(hass) as admin:
        await _dashboard(admin, "auto-dash")
        await _save(admin, {"strategy": {"type": "original-states"}}, "auto-dash")
        for config in (
            "not a mapping",
            {"views": "nope"},
            {"views": [None, 1, {"cards": {"odd": [None]}}]},
            {"views": [{"strategy": {"cards": [_card(entry, brightness=9)]}}]},
        ):
            records = await _save(admin, config)
            assert records[entry.entry_id]["source"]["state"] == "none"
        for settings in (None, [], "x", {1: 2}, {"start": "9:00"}, {"mode": "rgb"}):
            card = {**_card(entry), "settings": settings}
            records = await _save_cards(admin, card)
            assert records[entry.entry_id]["source"]["code"] == "invalid_settings"
        assert entry.runtime_data.settings == DEFAULTS
        # One broken card does not stop the others.
        other = await _entry(hass, "light.other", "Other")
        records = await _save_cards(
            admin, {**_card(entry), "settings": 5}, _card(other, brightness=12)
        )
        assert other.runtime_data.settings.brightness == 12


@pytest.mark.asyncio
async def test_new_disabled_and_reloaded_entries_pick_up_cards(hass):
    first = await _entry(hass, "light.first", "First")
    card = {
        "type": "custom:light-ramps-card",
        "schedule": "Later",
        "settings": {"brightness": 66},
    }
    async with _admin(hass) as admin:
        await _save_cards(admin, card)
        later = await _entry(hass, "light.later", "Later")
        assert (await _records(admin))[later.entry_id]["source"]["state"] == "applied"
        assert later.runtime_data.settings.brightness == 66

        assert await hass.config_entries.async_set_disabled_by(
            later.entry_id, ConfigEntryDisabler.USER
        )
        await _save_cards(admin, {**card, "settings": {"brightness": 77}})
        assert await hass.config_entries.async_set_disabled_by(later.entry_id, None)
        await _records(admin)
        assert later.runtime_data.settings.brightness == 77

        # Renaming an entry changes which cards name it.
        hass.config_entries.async_update_entry(first, title="Renamed")
        await _save_cards(admin, {**card, "schedule": "Third"})
        hass.config_entries.async_update_entry(first, title="Third")
        await hass.async_block_till_done()
        await _records(admin)
        assert first.runtime_data.settings.brightness == 66


@pytest.mark.asyncio
async def test_removing_a_blocking_entry_applies_the_waiting_card(hass):
    holder = await _entry(hass, name="Holder")
    waiting = await _entry(hass, name="Waiting")
    async with _admin(hass) as admin:
        await _save_cards(admin, _card(holder, **_window(60, 120)))
        records = await _save_cards(admin, _card(waiting, **_window(90, 150)))
        assert records[waiting.entry_id]["source"]["code"] == "schedule_conflict"
        await hass.config_entries.async_remove(holder.entry_id)
        await hass.async_block_till_done()
        records = await _records(admin)
        assert records[waiting.entry_id]["source"]["state"] == "applied"
        assert waiting.runtime_data.settings.start_minute == 90


@pytest.mark.asyncio
async def test_a_slow_stale_load_cannot_win(hass, monkeypatch):
    entry = await _entry(hass)
    async with _admin(hass) as admin:
        await _save_cards(admin, _card(entry, brightness=10))
        dashboard = hass.data[LOVELACE_DATA].dashboards[None]
        real = dashboard.async_load
        started, release = asyncio.Event(), asyncio.Event()
        applied = []
        monkeypatch.setattr(
            light_ramps._Schedule,
            "replace",
            lambda self, settings: applied.append(settings.brightness),
        )

        async def slow(force):
            config = await real(force)
            if not started.is_set():
                started.set()
                await release.wait()
            return config

        monkeypatch.setattr(dashboard, "async_load", slow)
        for brightness in (20, 30):
            saved = await _send(
                admin,
                "lovelace/config/save",
                config={"views": [{"cards": [_card(entry, brightness=brightness)]}]},
            )
            assert saved["success"]
            await asyncio.wait_for(started.wait(), 2)
        release.set()
        await _records(admin)
        assert applied == [30]
        assert entry.data["settings"]["brightness"] == 30


@pytest.mark.asyncio
async def test_unloading_every_entry_stops_watching(hass):
    before = hass.bus.async_listeners().get("lovelace_updated", 0)
    first = await _entry(hass, "light.first", "First")
    second = await _entry(hass, "light.second", "Second")
    assert hass.bus.async_listeners()["lovelace_updated"] == before + 1
    async with _admin(hass) as admin:
        saved = await _send(
            admin,
            "lovelace/config/save",
            config={"views": [{"cards": [_card(first, brightness=5)]}]},
        )
        assert saved["success"]
        for entry in (first, second):
            assert await hass.config_entries.async_unload(entry.entry_id)
        assert hass.bus.async_listeners().get("lovelace_updated", 0) == before
        await asyncio.sleep(0.1)
        assert first.data["settings"] == DEFAULTS.to_dict()
        assert await hass.config_entries.async_setup(first.entry_id)
        await _records(admin)
        assert first.runtime_data.settings.brightness == 5


@pytest.mark.asyncio
async def test_restart_applies_cards_without_any_client(tmp_path):
    async with _running_hass(tmp_path) as first:
        entry = await _entry(first)
        async with _admin(first) as admin:
            await _dashboard(admin, "dash-two")
            await _save_cards(admin, _card(entry, brightness=11), url_path="dash-two")
        entry_id = entry.entry_id

    # Change the stored card while HA is down.
    stored = tmp_path / ".storage" / "lovelace.dash_two"
    data = json.loads(stored.read_text())
    card = data["data"]["config"]["views"][0]["cards"][0]
    card["settings"] = {"brightness": 88, "enabled": True, "mode": "rgb",
                        "start_rgb": [1, 2, 3], "end_rgb": [4, 5, 6]}
    stored.write_text(json.dumps(data))

    # No lamp state exists at startup, which must not block the card.
    async with _running_hass(tmp_path) as second:
        await second.data[light_ramps.DOMAIN].async_settle()
        restored = second.config_entries.async_get_entry(entry_id)
        assert restored.runtime_data.settings.brightness == 88
        assert restored.data["settings"]["enabled"]


@pytest.mark.asyncio
async def test_yaml_dashboard_startup_reload_and_failed_load(tmp_path, monkeypatch):
    yaml = tmp_path / "ramps.yaml"
    empty = tmp_path / "empty.yaml"
    empty.write_text("")

    def write(brightness):
        yaml.write_text(
            "views:\n  - cards:\n      - type: custom:light-ramps-card\n"
            "        schedule: Lamp\n        settings:\n"
            f"          brightness: {brightness}\n"
            "          start: 09:00\n          end: 17:00\n"
        )

    write(21)
    extra = {
        "lovelace": {
            "dashboards": {
                url: {"mode": "yaml", "filename": name, "title": url}
                for url, name in (("yaml-ramps", "ramps.yaml"), ("yaml-empty", "empty.yaml"))
            }
        }
    }
    scans = []
    real = source.CardSource._apply

    def apply(self, dashboards):
        scans.append(dashboards)
        real(self, dashboards)

    monkeypatch.setattr(source.CardSource, "_apply", apply)
    async with _running_hass(tmp_path, extra) as hass:
        entry = await _entry(hass)
        async with _admin(hass) as admin:

            async def reload():
                # What the dashboard's refresh button sends.
                await _send(admin, "lovelace/config", url_path="yaml-ramps", force=True)
                return (await _records(admin))[entry.entry_id]

            record = (await _records(admin))[entry.entry_id]
            assert record["source"]["dashboards"] == ["yaml-ramps"]
            assert entry.runtime_data.settings.brightness == 21
            # An empty YAML file reloads on every read; scanning must still stop.
            await asyncio.sleep(0.3)
            count = len(scans)
            await asyncio.sleep(0.3)
            assert len(scans) == count

            write(42)
            assert (await reload())["settings"]["brightness"] == 42

            # With a second dashboard agreeing, a broken file keeps its cards.
            await _save_cards(admin, _card(entry, brightness=42))
            yaml.write_text("views: [unclosed")
            record = await reload()
            assert record["source"]["state"] == "applied"
            assert sorted(record["source"]["dashboards"], key=str) == [None, "yaml-ramps"]
            record = (await _save_cards(admin, _card(entry, brightness=50)))[entry.entry_id]
            assert record["source"]["state"] == "conflict"
            assert entry.runtime_data.settings.brightness == 42
            yaml.unlink()
            record = (await _save_cards(admin, _card(entry, brightness=51)))[entry.entry_id]
            assert record["source"]["state"] == "conflict"
            assert entry.runtime_data.settings.brightness == 42


@pytest.mark.asyncio
async def test_a_dashboard_unread_since_startup_holds_every_change(tmp_path):
    yaml = tmp_path / "ramps.yaml"
    yaml.write_text("views: []\n")
    extra = {"lovelace": {"dashboards": {"yaml-ramps": {
        "mode": "yaml", "filename": "ramps.yaml", "title": "y",
    }}}}
    async with _running_hass(tmp_path, extra) as hass:
        entry = await _entry(hass)
        async with _admin(hass) as admin:
            await _save_cards(admin, _card(entry, brightness=20))
        entry_id = entry.entry_id
    yaml.write_text("views: [unclosed")
    async with _running_hass(tmp_path, extra) as hass:
        entry = hass.config_entries.async_get_entry(entry_id)
        async with _admin(hass) as admin:
            record = (await _save_cards(admin, _card(entry, brightness=90)))[entry_id]
            assert record["source"]["code"] == "dashboard_unavailable"
            assert entry.runtime_data.settings.brightness == 20


@pytest.mark.asyncio
async def test_an_unavailable_group_does_not_release_a_rejected_overlap(hass):
    _light(hass, "light.member")
    hass.states.async_set("light.group", "off", {
        "entity_id": ["light.member"], "supported_color_modes": ["brightness"],
    })
    holder = await _entry(hass, "light.member", "Holder")
    group = await _entry(hass, "light.group", "Group")
    cards = [_card(holder, **_window(60, 120)), _card(group, **_window(90, 150))]
    async with _admin(hass) as admin:
        records = await _save_cards(admin, *cards)
        assert records[group.entry_id]["source"]["state"] == "invalid"
        hass.states.async_set("light.group", "unavailable")
        records = await _save_cards(admin, *cards, {"type": "markdown", "content": "x"})
        assert records[group.entry_id]["source"]["code"] == "members_unavailable"
        assert not group.runtime_data.settings.enabled
