"""Schedules can be renamed or moved to another light."""

import pytest

pytest.importorskip("homeassistant.core")

from custom_components import light_ramps
from test_card_source import _entry, _window
from test_ha_integration import (  # noqa: F401  (imported fixtures)
    _admin,
    _card,
    _light,
    _records,
    _save_cards,
    fast_debounce,
    hass,
)


async def _reconfigure(hass, entry, name, target):
    form = await hass.config_entries.flow.async_init(
        light_ramps.DOMAIN,
        context={"source": "reconfigure", "entry_id": entry.entry_id},
    )
    assert form["type"] == "form" and form["step_id"] == "reconfigure"
    result = await hass.config_entries.flow.async_configure(
        form["flow_id"], {"name": name, "entity_id": target}
    )
    await hass.async_block_till_done()
    return result


@pytest.mark.asyncio
async def test_rename_and_move_keep_settings_and_restart_on_the_new_light(hass):
    entry = await _entry(hass, "light.first", "First")
    _light(hass, "light.second")
    async with _admin(hass) as admin:
        await _save_cards(admin, _card(entry, brightness=33, enabled=True))
    runtime = entry.runtime_data

    result = await _reconfigure(hass, entry, "  Renamed ", "light.first")
    assert result["reason"] == "reconfigure_successful"
    assert entry.title == "Renamed" and entry.runtime_data is runtime

    result = await _reconfigure(hass, entry, "Moved", "light.second")
    assert result["reason"] == "reconfigure_successful"
    assert entry.unique_id == "light.second:moved"
    assert entry.runtime_data is not runtime
    assert entry.runtime_data.target == "light.second"
    assert entry.runtime_data.settings.brightness == 33
    assert entry.runtime_data.settings.enabled
    async with _admin(hass) as admin:
        assert (await _records(admin))[entry.entry_id]["title"] == "Moved"


@pytest.mark.asyncio
async def test_invalid_changes_are_refused_and_leave_the_entry_alone(hass):
    first = await _entry(hass, "light.first", "First")
    second = await _entry(hass, "light.second", "Second")
    async with _admin(hass) as admin:
        await _save_cards(
            admin,
            _card(first, **_window(60, 120)),
            _card(second, **_window(90, 150)),
        )
    before = (first.title, dict(first.data), first.unique_id)
    for name, target, key, error in (
        ("   ", "light.first", "name", "invalid_name"),
        ("First", "light.missing", "entity_id", "invalid_light"),
        ("SECOND", "light.second", "base", "already_configured"),
        ("First", "light.second", "base", "schedule_conflict"),
    ):
        result = await _reconfigure(hass, first, name, target)
        assert result["errors"] == {key: error}, (name, target)
        assert (first.title, dict(first.data), first.unique_id) == before


@pytest.mark.asyncio
async def test_renaming_works_while_the_light_is_missing(hass):
    entry = await _entry(hass, "light.first", "First")
    hass.states.async_remove("light.first")
    result = await _reconfigure(hass, entry, "Still here", "light.first")
    assert result["reason"] == "reconfigure_successful"
    assert entry.title == "Still here"
