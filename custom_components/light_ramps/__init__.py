"""Run independent Light Ramps schedules and serve their dashboard editor."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.components.light import (
    ATTR_COLOR_TEMP_KELVIN,
    ATTR_MAX_COLOR_TEMP_KELVIN,
    ATTR_MIN_COLOR_TEMP_KELVIN,
    ATTR_SUPPORTED_COLOR_MODES,
    color_supported,
    color_temp_supported,
)
from homeassistant.components.light import DOMAIN as LIGHT_DOMAIN
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import (
    ATTR_ENTITY_ID,
    EVENT_CORE_CONFIG_UPDATE,
    SERVICE_TURN_OFF,
    SERVICE_TURN_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_point_in_utc_time
from homeassistant.helpers.typing import ConfigType
from homeassistant.setup import async_when_setup
from homeassistant.util import dt as dt_util

from .planner import (
    Settings,
    cycle_timeline,
    is_off_deadline,
    max_steps_for_duration,
    next_event,
    windows_conflict,
)

DOMAIN = "light_ramps"
CONF_SETTINGS = "settings"
CARD_URL = "/light_ramps/light-ramps-card.js"
EDITOR_URL = "/light_ramps/light-ramps-editor.js"
# Allow normal event loop jitter, not catch-up after a stall or wall-clock jump.
_MAX_LATENESS_SECONDS = 2
_SERVICE_TIMEOUT_SECONDS = 5
_LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True)
class _Capabilities:
    # None internally means capability information is incomplete, not unsupported.
    temperature: bool | None
    rgb: bool | None
    min_kelvin: int | None = None
    max_kelvin: int | None = None

    def as_dict(self) -> dict[str, bool | int | None]:
        """Expose only verified capabilities in the dashboard record."""
        return {
            "temperature": self.temperature is True,
            "rgb": self.rgb is True,
            "min_kelvin": self.min_kelvin,
            "max_kelvin": self.max_kelvin,
        }


@callback
def _light_members(hass: HomeAssistant, entity_id: str) -> set[str]:
    """Expand HA light groups, deduplicating members and avoiding group loops."""
    leaves: set[str] = set()
    visited: set[str] = set()
    pending = [entity_id]
    while pending:
        target = pending.pop()
        if target in visited:
            continue
        visited.add(target)
        state = hass.states.get(target)
        members = state.attributes.get(ATTR_ENTITY_ID) if state else None
        if (
            isinstance(members, (list, tuple))
            and members
            and all(
                isinstance(item, str) and item.startswith("light.") for item in members
            )
        ):
            pending.extend(members)
        else:
            leaves.add(target)
    return leaves


@callback
def _light_capabilities(hass: HomeAssistant, entity_id: str) -> _Capabilities:
    """Read advertised modes, falling back to registry metadata while offline."""
    state = hass.states.get(entity_id)
    attrs: Mapping[str, Any] = state.attributes if state else {}
    if (
        not attrs.get(ATTR_SUPPORTED_COLOR_MODES)
        and (state is None or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN))
        and (registry_entry := er.async_get(hass).async_get(entity_id))
    ):
        attrs = registry_entry.capabilities or {}
    modes = attrs.get(ATTR_SUPPORTED_COLOR_MODES)
    if not isinstance(modes, (list, tuple, set, frozenset)) or not modes:
        return _Capabilities(None, None)
    rgb = color_supported(modes)
    if not color_temp_supported(modes):
        return _Capabilities(False, rgb)
    minimum = attrs.get(ATTR_MIN_COLOR_TEMP_KELVIN)
    maximum = attrs.get(ATTR_MAX_COLOR_TEMP_KELVIN)
    if (
        type(minimum) is not int
        or type(maximum) is not int
        or not 0 < minimum <= maximum
    ):
        return _Capabilities(None, rgb)
    return _Capabilities(True, rgb, minimum, maximum)


def _common_support(values: list[bool | None]) -> bool | None:
    if False in values:
        return False
    return True if values and all(value is True for value in values) else None


@callback
def _capabilities(hass: HomeAssistant, targets: set[str]) -> _Capabilities:
    """A group's color modes must work on every member; intersect Kelvin bounds."""
    capabilities = [_light_capabilities(hass, target) for target in targets]
    rgb = _common_support([item.rgb for item in capabilities])
    temperature = _common_support([item.temperature for item in capabilities])
    if temperature is not True:
        return _Capabilities(temperature, rgb)
    minima = [item.min_kelvin for item in capabilities if item.min_kelvin is not None]
    maxima = [item.max_kelvin for item in capabilities if item.max_kelvin is not None]
    minimum, maximum = max(minima), min(maxima)
    if minimum > maximum:
        return _Capabilities(False, rgb)
    return _Capabilities(True, rgb, minimum, maximum)


@dataclass(frozen=True)
class _Command:
    generation: int
    scheduled: datetime
    payload: Mapping[str, Any] | None

    def is_due(self, now: datetime) -> bool:
        return 0 <= now.timestamp() - self.scheduled.timestamp() <= _MAX_LATENESS_SECONDS


class _Schedule:
    """Keep one timer and serialize its commands through one runtime worker."""

    def __init__(self, hass: HomeAssistant, target: str) -> None:
        self.hass = hass
        self.target = target
        self.settings = Settings()
        self._zone = dt_util.DEFAULT_TIME_ZONE
        self._cancel: Callable[[], None] | None = None
        self._generation = 0
        self._active = True
        self._pending: _Command | None = None
        self._worker: asyncio.Task[None] | None = None
        self._inflight: dict[tuple[str, str], asyncio.Task[None]] = {}

    @callback
    def replace(self, settings: Settings) -> None:
        """Discard queued work and rearm without overtaking an in-flight call."""
        if not self._active:
            return
        self._cancel_timer()
        self.settings = settings
        self._zone = dt_util.DEFAULT_TIME_ZONE
        self._arm(dt_util.now(), self._generation)

    @callback
    def core_config_updated(self, event: Event) -> None:
        """Recalculate wall-clock times when HA's timezone changes."""
        if self._zone != dt_util.DEFAULT_TIME_ZONE:
            self.replace(self.settings)

    @callback
    def stop(self) -> None:
        """Invalidate queued work and cancel any HA calls the worker awaits."""
        if not self._active:
            return
        self._active = False
        self._cancel_timer()
        if self._worker is not None:
            self._worker.cancel()

    async def async_stop(self) -> None:
        """Drain the worker, not a service handler's potentially slow cleanup."""
        worker = self._worker
        self.stop()
        if worker is not None:
            await asyncio.wait((worker,))

    @callback
    def _cancel_timer(self) -> None:
        self._generation += 1
        self._pending = None
        if self._cancel is not None:
            self._cancel()
            self._cancel = None

    @callback
    def _arm(self, now: datetime, generation: int) -> None:
        if (event := next_event(self.settings, now)) is None:
            return
        instant, payload = event

        @callback
        def run(scheduled: datetime) -> None:
            if generation != self._generation or self.hass.is_stopping:
                return
            self._cancel = None
            now = dt_util.now()
            self._arm(now, generation)
            command = _Command(generation, scheduled, payload)
            if command.is_due(now):
                self._enqueue(command)

        self._cancel = async_track_point_in_utc_time(self.hass, run, instant)

    @callback
    def _enqueue(self, command: _Command) -> None:
        # An on step never displaces a final off that is waiting to run.
        if command.payload is not None and self._pending_off():
            return
        self._pending = command
        if self._worker is None:
            self._worker = self.hass.async_create_task(
                self._work(), f"Light Ramps: {self.target}", eager_start=False
            )

    def _pending_off(self) -> bool:
        return self._pending is not None and self._pending.payload is None

    def _can_dispatch(self, command: _Command) -> bool:
        return (
            command.generation == self._generation
            and not self.hass.is_stopping
            # A timely off remains valid while waiting for an earlier call.
            and (
                command.payload is None
                or (not self._pending_off() and command.is_due(dt_util.now()))
            )
        )

    async def _work(self) -> None:
        try:
            while (command := self._pending) is not None:
                self._pending = None
                if self._can_dispatch(command):
                    await self._dispatch(command)
        finally:
            self._worker = None

    async def _dispatch(self, command: _Command) -> None:
        payload = command.payload
        states = self.hass.states
        root = states.get(self.target)
        if root is None or root.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
            return
        targets = _light_members(self.hass, self.target)
        data = {} if payload is None else dict(payload)
        if payload is not None and self.settings.mode != "brightness":
            capabilities = _capabilities(self.hass, targets)
            if self.settings.mode == "rgb" and capabilities.rgb is not True:
                return
            if self.settings.mode == "temperature":
                minimum, maximum = capabilities.min_kelvin, capabilities.max_kelvin
                if minimum is None or maximum is None:
                    return
                # The live range may have narrowed since the schedule was saved.
                data[ATTR_COLOR_TEMP_KELVIN] = max(
                    minimum, min(maximum, data[ATTR_COLOR_TEMP_KELVIN])
                )
        service = SERVICE_TURN_OFF if payload is None else SERVICE_TURN_ON
        if payload is not None:
            # A forward clock jump can collapse two separate wall-clock
            # windows' boundaries onto the same instant. Final off wins on
            # the shared members, independent of which timer fires first.
            local = command.scheduled.astimezone(self._zone)
            for entry in self.hass.config_entries.async_entries(DOMAIN):
                if entry.state is not ConfigEntryState.LOADED:
                    continue
                peer = entry.runtime_data
                if peer is not self and is_off_deadline(peer.settings, local):
                    targets.difference_update(_light_members(self.hass, peer.target))

        async def send(target: str) -> None:
            if not self._can_dispatch(command):
                return
            state = states.get(target)
            if state is None or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
                return
            try:
                await self.hass.services.async_call(
                    LIGHT_DOMAIN,
                    service,
                    {**data, ATTR_ENTITY_ID: target},
                    blocking=True,
                )
            except Exception:
                _LOGGER.exception(
                    "Light Ramps could not call light.%s for %s", service, target
                )

        calls: dict[asyncio.Task[None], str] = {}
        for target in sorted(targets):
            key = (target, service)
            # Do not pile up calls if a handler is still cleaning up after
            # cancellation. A pending turn_on must not prevent a final off.
            if key in self._inflight or (
                service == SERVICE_TURN_ON
                and (target, SERVICE_TURN_OFF) in self._inflight
            ):
                continue
            task = asyncio.create_task(send(target))
            self._inflight[key] = task
            task.add_done_callback(lambda _, key=key: self._inflight.pop(key))
            calls[task] = target
        if not calls:
            return
        try:
            _, pending = await asyncio.wait(calls, timeout=_SERVICE_TIMEOUT_SECONDS)
            for task in pending:
                _LOGGER.warning(
                    "Light Ramps timed out calling light.%s for %s", service, calls[task]
                )
        finally:
            # Bound how long the worker waits even if a handler defers cancellation.
            # Cancelling an HA call cannot recall commands already sent to a device.
            for task in calls:
                if not task.done():
                    task.cancel()


type LightRampsEntry = ConfigEntry[_Schedule]


async def _async_register_card(hass: HomeAssistant, _component: str) -> None:
    """Load the card through the frontend without editing Lovelace storage."""
    add_extra_js_url(hass, CARD_URL)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register the admin API and load the bundled dashboard card."""
    assets = Path(__file__).parent / "www"
    await hass.http.async_register_static_paths(
        [
            StaticPathConfig(CARD_URL, str(assets / "light-ramps-card.js"), cache_headers=False),
            StaticPathConfig(EDITOR_URL, str(assets / "light-ramps-editor.js"), cache_headers=False),
        ]
    )
    async_when_setup(hass, "frontend", _async_register_card)
    websocket_api.async_register_command(hass, _ws_list)
    websocket_api.async_register_command(hass, _ws_save)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: LightRampsEntry) -> bool:
    """Load settings and arm the next future step without commanding a light."""
    settings = Settings.from_storage(entry.data[CONF_SETTINGS])
    schedule = _Schedule(hass, entry.data[ATTR_ENTITY_ID])
    entry.runtime_data = schedule
    entry.async_on_unload(schedule.stop)
    entry.async_on_unload(
        hass.bus.async_listen(EVENT_CORE_CONFIG_UPDATE, schedule.core_config_updated)
    )
    schedule.replace(settings)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: LightRampsEntry) -> bool:
    """Cancel this entry's timer and command worker without sending new commands."""
    await entry.runtime_data.async_stop()
    return True


@callback
def _record(
    hass: HomeAssistant, entry: LightRampsEntry, now: datetime
) -> dict[str, Any]:
    profile = Settings.from_storage(entry.data[CONF_SETTINGS])
    timeline = cycle_timeline(profile, now) if entry.disabled_by is None else None
    active_window = None
    if timeline is not None:
        steps = [(round(instant.timestamp() * 1000), offset) for instant, offset in timeline]
        active_window = {"start": steps[0][0], "end": steps[-1][0], "steps": steps}
    settings = profile.to_dict()
    for wire, internal in _WIRE_TIME_FIELDS.items():
        settings[wire] = settings.pop(internal)
    return {
        "entry_id": entry.entry_id,
        "title": entry.title,
        "settings": settings,
        "active_window": active_window,
        "capabilities": _capabilities(
            hass, _light_members(hass, entry.data[ATTR_ENTITY_ID])
        ).as_dict(),
    }


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/list"})
@websocket_api.require_admin
@callback
def _ws_list(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict
) -> None:
    """List all entries with current capabilities."""
    now = dt_util.now()
    connection.send_result(
        msg["id"],
        [_record(hass, entry, now) for entry in hass.config_entries.async_entries(DOMAIN)],
    )


@callback
def _conflicting_schedule(
    hass: HomeAssistant, entry: LightRampsEntry, settings: Settings
) -> LightRampsEntry | None:
    if not settings.enabled:
        return None
    target = entry.data[ATTR_ENTITY_ID]
    members = _light_members(hass, target)
    for other in hass.config_entries.async_entries(DOMAIN):
        if other is entry:
            continue
        try:
            profile = Settings.from_storage(other.data.get(CONF_SETTINGS))
        except ValueError:
            # Malformed profiles cannot arm a timer.
            continue
        if not windows_conflict(settings, profile):
            continue
        other_target = other.data[ATTR_ENTITY_ID]
        if target == other_target or members & _light_members(hass, other_target):
            return other
    return None


def _color_profile(settings: Settings) -> tuple:
    if settings.mode == "temperature":
        return (settings.mode, settings.start_kelvin, settings.end_kelvin)
    if settings.mode == "rgb":
        return (settings.mode, settings.start_rgb, settings.end_rgb)
    return (settings.mode,)


_WIRE_TIME_FIELDS = {
    "start": "start_minute",
    "end": "end_minute",
    "duration": "duration_minutes",
}


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/save",
        vol.Required("entry_id"): str,
        vol.Required("settings"): dict,
    }
)
@websocket_api.require_admin
@callback
def _ws_save(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict
) -> None:
    """Validate settings before persisting, then re-arm without immediate dispatch."""
    msg_id = msg["id"]
    entry = hass.config_entries.async_get_entry(msg["entry_id"])
    if entry is None or entry.domain != DOMAIN:
        connection.send_error(msg_id, "not_found", "Light Ramps schedule not found")
        return
    try:
        changes = msg["settings"]
        if set(changes).intersection(_WIRE_TIME_FIELDS.values()):
            raise ValueError("Use start, end and duration for schedule times")
        updates = {_WIRE_TIME_FIELDS.get(key, key): value for key, value in changes.items()}
        previous = Settings.from_storage(entry.data[CONF_SETTINGS])
        if "duration_minutes" in updates and "steps" not in updates:
            # A duration edit may reduce capacity, but an explicitly supplied
            # count is a new setting and must pass validation without clamping.
            updates["steps"] = min(
                previous.steps, max_steps_for_duration(updates["duration_minutes"])
            )
        settings = Settings.from_dict({**previous.to_dict(), **updates})
    except (TypeError, ValueError) as err:
        connection.send_error(msg_id, "invalid_settings", str(err))
        return

    if conflict := _conflicting_schedule(hass, entry, settings):
        connection.send_error(
            msg_id,
            "schedule_conflict",
            f'This window overlaps or touches "{conflict.title}" on a shared light. '
            "Leave a gap between enabled schedules.",
        )
        return

    color_changed = _color_profile(previous) != _color_profile(settings)
    # Disabling an existing profile must still work when a light goes offline or
    # changes capabilities. Newly edited colors must be valid even in a draft.
    if settings.mode != "brightness" and (settings.enabled or color_changed):
        targets = _light_members(hass, entry.data[ATTR_ENTITY_ID])
        capabilities = _capabilities(hass, targets)
        temperature = settings.mode == "temperature"
        supported = capabilities.temperature if temperature else capabilities.rgb
        if supported is None:
            connection.send_error(
                msg_id, "capabilities_unavailable", "Light capabilities are unavailable"
            )
            return
        if not supported:
            connection.send_error(
                msg_id,
                "unsupported_mode",
                "The target does not support this color mode",
            )
            return
        if temperature:
            minimum, maximum = capabilities.min_kelvin, capabilities.max_kelvin
            assert minimum is not None and maximum is not None
            assert settings.start_kelvin is not None and settings.end_kelvin is not None
            endpoints = (settings.start_kelvin, settings.end_kelvin)
            if not all(minimum <= value <= maximum for value in endpoints):
                connection.send_error(
                    msg_id,
                    "invalid_settings",
                    f"Kelvin endpoints must be between {minimum} and {maximum}",
                )
                return

    updated = hass.config_entries.async_update_entry(
        entry, data={**entry.data, CONF_SETTINGS: settings.to_dict()}
    )
    if updated and entry.state is ConfigEntryState.LOADED:
        entry.runtime_data.replace(settings)
    connection.send_result(msg_id, _record(hass, entry, dt_util.now()))
