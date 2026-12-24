"""Apply the settings of the cards saved in Home Assistant's dashboards.

Saving a dashboard requires an administrator, and YAML dashboards require access
to the configuration directory, so card settings are trusted to control lights
once they validate. Scanning never sends a light command.
"""

from __future__ import annotations

import asyncio
import logging
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from types import SimpleNamespace
from typing import Any

from homeassistant.components.lovelace.const import DOMAIN as LOVELACE_DOMAIN
from homeassistant.components.lovelace.const import LOVELACE_DATA, ConfigNotFound
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import ATTR_ENTITY_ID, EVENT_LOVELACE_UPDATED
from homeassistant.core import CoreState, Event, HomeAssistant, callback
from homeassistant.helpers.start import async_at_started

from .const import CONF_SETTINGS, DOMAIN
from .lights import light_capabilities, light_members, members_known
from .planner import Settings, max_steps_for_duration, windows_conflict

CARD_TYPE = "custom:light-ramps-card"
WIRE_TIME_FIELDS = {
    "start": "start_minute",
    "end": "end_minute",
    "duration": "duration_minutes",
}
_DEBOUNCE_SECONDS = 0.5
# Events arriving during a load make it stale, but must not postpone it forever.
_MAX_STALE_LOADS = 5
_SETTLE_SECONDS = 3
_LOGGER = logging.getLogger(__name__)

# The parts of a card which matter here: (entry_id, schedule, settings).
type _Card = tuple[object, object, object]


@dataclass(frozen=True)
class Problem:
    """Why card settings cannot be applied."""

    code: str
    message: str


def _parse(raw: object) -> Settings:
    """Read card settings; omitted fields take their defaults."""
    if not isinstance(raw, Mapping):
        raise ValueError("settings must be a mapping")
    if set(raw).intersection(WIRE_TIME_FIELDS.values()):
        raise ValueError("Use start, end and duration for schedule times")
    values = {WIRE_TIME_FIELDS.get(key, key): value for key, value in raw.items()}
    for name in ("start_minute", "end_minute"):
        if isinstance(value := values.get(name), str):
            match = re.fullmatch(r"([01][0-9]|2[0-3]):([0-5][0-9])", value)
            if match is None:
                raise ValueError("start and end must be HH:MM or minutes after midnight")
            values[name] = 60 * int(match[1]) + int(match[2])
    if "steps" not in values:
        # Only an explicit count can be invalid: a short ramp lowers the default.
        duration = values.get("duration_minutes", Settings.duration_minutes)
        values["steps"] = min(Settings.steps, max_steps_for_duration(duration))
    return Settings.from_dict(values)


def _applied(entry: ConfigEntry) -> Settings | None:
    """Return the settings an entry currently stores, if they are readable."""
    try:
        return Settings.from_storage(entry.data.get(CONF_SETTINGS))
    except ValueError:
        return None


def _color_profile(settings: Settings) -> tuple:
    if settings.mode == "temperature":
        return (settings.mode, settings.start_kelvin, settings.end_kelvin)
    if settings.mode == "rgb":
        return (settings.mode, settings.start_rgb, settings.end_rgb)
    return (settings.mode,)


@callback
def _color_problem(
    hass: HomeAssistant,
    entry: ConfigEntry,
    previous: Settings | None,
    settings: Settings,
) -> Problem | None:
    """Reject only colors which a light is known not to support.

    Lights which are still unknown or unavailable, as at startup, do not block:
    the runtime checks them again before every command.
    """
    if settings.mode == "brightness":
        return None
    # Disabling, or editing a disabled draft without touching colors, must work.
    if (
        not settings.enabled
        and previous is not None
        and (previous.enabled or _color_profile(previous) == _color_profile(settings))
    ):
        return None
    unsupported = Problem("unsupported_mode", "The target does not support this color mode")
    for target in sorted(light_members(hass, entry.data[ATTR_ENTITY_ID])):
        capabilities = light_capabilities(hass, target)
        if settings.mode == "rgb":
            if capabilities.rgb is False:
                return unsupported
            continue
        if capabilities.temperature is False:
            return unsupported
        minimum, maximum = capabilities.min_kelvin, capabilities.max_kelvin
        if capabilities.temperature and not all(
            minimum <= value <= maximum
            for value in (settings.start_kelvin, settings.end_kelvin)
        ):
            return Problem(
                "invalid_settings",
                f"Kelvin endpoints must be between {minimum} and {maximum}",
            )
    return None


@callback
def _overlap(
    hass: HomeAssistant,
    first: ConfigEntry,
    first_settings: Settings | None,
    second: ConfigEntry,
    second_settings: Settings | None,
) -> Problem | None:
    """Explain why two schedules cannot both be enabled, if they cannot."""
    if (
        first_settings is None
        or second_settings is None
        or not windows_conflict(first_settings, second_settings)
    ):
        return None
    target, other = first.data[ATTR_ENTITY_ID], second.data[ATTR_ENTITY_ID]
    if target == other or light_members(hass, target) & light_members(hass, other):
        return Problem(
            "schedule_conflict",
            f'This window overlaps or touches "{second.title}" on a shared light. '
            "Leave a gap between enabled schedules.",
        )
    if not (members_known(hass, target) and members_known(hass, other)):
        return Problem(
            "members_unavailable",
            f'This window overlaps "{second.title}" and the lights of a group are '
            "unknown while it is unavailable. Save again once it is available.",
        )
    return None


@callback
def target_problem(
    hass: HomeAssistant, entry: ConfigEntry, target: str
) -> Problem | None:
    """Check that an entry's applied settings can move to another target."""
    if (settings := _applied(entry)) is None or target == entry.data[ATTR_ENTITY_ID]:
        return None
    moved = SimpleNamespace(data={ATTR_ENTITY_ID: target}, title=entry.title)
    # A disabled schedule commands nothing; the runtime checks colors anyway.
    if settings.enabled and (problem := _color_problem(hass, moved, None, settings)):
        return problem
    for other in hass.config_entries.async_entries(DOMAIN):
        if other is not entry and (
            problem := _overlap(hass, moved, settings, other, _applied(other))
        ):
            return problem
    return None


@callback
def validate_settings(
    hass: HomeAssistant, entry_id: str, raw: object
) -> Problem | None:
    """Check one card's settings against what is applied now, without side effects."""
    entry = hass.config_entries.async_get_entry(entry_id)
    if entry is None or entry.domain != DOMAIN:
        return Problem("not_found", "Light Ramps schedule not found")
    try:
        settings = _parse(raw)
    except ValueError as err:
        return Problem("invalid_settings", str(err))
    previous = _applied(entry)
    if settings == previous:
        return None
    if problem := _color_problem(hass, entry, previous, settings):
        return problem
    for other in hass.config_entries.async_entries(DOMAIN):
        if other is not entry and (
            problem := _overlap(hass, entry, settings, other, _applied(other))
        ):
            return problem
    return None


def _find_cards(config: object) -> list[_Card]:
    """Find our cards at any depth of a dashboard's views.

    Sections, stacks and wrapper cards all nest differently, so follow every
    value. Strategies only describe generated cards, which are never saved.
    """
    cards: list[_Card] = []
    pending = [config.get("views")] if isinstance(config, Mapping) else []
    seen: set[int] = set()
    while pending:
        node = pending.pop()
        # YAML anchors can share, or even recurse into, the same object.
        if id(node) in seen:
            continue
        seen.add(id(node))
        if isinstance(node, list):
            pending.extend(node)
        elif isinstance(node, Mapping):
            if node.get("type") != CARD_TYPE:
                pending.extend(
                    value for key, value in node.items() if key != "strategy"
                )
            elif "settings" in node:
                cards.append(
                    (node.get("entry_id"), node.get("schedule"), node["settings"])
                )
    return cards


def _card_entry(card: _Card, entries: list[ConfigEntry]) -> ConfigEntry | None:
    """Resolve a card's schedule the way the card itself does."""
    entry_id, title, _ = card
    if title is not None:
        matches = [entry for entry in entries if entry.title == title]
        if len(matches) != 1 or entry_id not in (None, matches[0].entry_id):
            return None
        return matches[0]
    return next((entry for entry in entries if entry.entry_id == entry_id), None)


class CardSource:
    """Keep config entries in step with the cards in all dashboards."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self._attached: set[str] = set()
        self._unsubscribe: list[Callable[[], None]] = []
        self._task: asyncio.Task[None] | None = None
        self._dirty = False
        # Dashboards never read since startup: their cards are unknown.
        self._unread: list[str | None] = []
        # The last successfully loaded cards of each dashboard.
        self._cards: dict[str | None, list[_Card]] = {}
        self._status: dict[str, tuple[str, Problem | None, list[str | None]]] = {}
        self._loading: tuple[str | None] | None = None
        self._echoed = False

    @callback
    def status(self, entry_id: str) -> dict[str, Any]:
        """Describe how the dashboards relate to one entry."""
        state, problem, dashboards = self._status.get(entry_id, ("none", None, []))
        return {
            "state": state,
            "code": problem.code if problem else None,
            "message": problem.message if problem else None,
            "dashboards": list(dashboards),
        }

    @callback
    def attach(self, entry_id: str) -> Callable[[], None]:
        """Watch dashboards until every attached entry has been unloaded."""
        self._attached.add(entry_id)
        if not self._unsubscribe:
            self._unsubscribe = [
                self.hass.bus.async_listen(EVENT_LOVELACE_UPDATED, self._updated),
                async_at_started(self.hass, self._started),
            ]
        self.request()

        @callback
        def detach() -> None:
            self._attached.discard(entry_id)
            if self._attached:
                return
            while self._unsubscribe:
                self._unsubscribe.pop()()
            if self._task is not None:
                self._task.cancel()
                self._task = None

        return detach

    @callback
    def _started(self, hass: HomeAssistant) -> None:
        self.request()

    @callback
    def _updated(self, event: Event) -> None:
        if self._loading == (event.data.get("url_path"),):
            self._echoed = True
        else:
            self.request()

    @callback
    def request(self) -> None:
        """Schedule a debounced scan; before HA has started there is nothing to do."""
        if not self._unsubscribe or self.hass.state is not CoreState.running:
            return
        self._dirty = True
        if self._task is None or self._task.done():
            self._task = self.hass.async_create_background_task(
                self._scan(), "Light Ramps: read dashboards", eager_start=False
            )

    async def async_settle(self) -> None:
        """Give a pending scan a bounded time to finish."""
        if self._task is not None and not self._task.done():
            await asyncio.wait((self._task,), timeout=_SETTLE_SECONDS)

    async def _scan(self) -> None:
        """Load and apply serially, so an older load can never win."""
        stale = 0
        while self._dirty:
            await asyncio.sleep(_DEBOUNCE_SECONDS)
            self._dirty = False
            try:
                loaded = await self._async_load()
                if self._dirty and stale < _MAX_STALE_LOADS:
                    stale += 1
                    continue
                stale = 0
                if loaded is not None and not self.hass.is_stopping:
                    self._apply(loaded)
            except Exception:
                _LOGGER.exception("Light Ramps could not read the dashboards")

    async def _async_load(self) -> dict[str | None, list[_Card]] | None:
        """Read the cards of every dashboard; None if Lovelace is not available."""
        data = self.hass.data.get(LOVELACE_DATA)
        if not isinstance(dashboards := getattr(data, "dashboards", None), Mapping):
            return None
        loaded: dict[str | None, list[_Card]] = {}
        unread: list[str | None] = []
        for url_path, dashboard in list(dashboards.items()):
            # A "lovelace" dashboard replaces the unnamed default one.
            if url_path is None and LOVELACE_DOMAIN in dashboards:
                continue
            try:
                config = await self._async_load_dashboard(url_path, dashboard)
                loaded[url_path] = _find_cards(config)
            except ConfigNotFound:
                loaded[url_path] = []
            except Exception as err:
                # A failed load says nothing about the cards: keep what was read.
                _LOGGER.warning(
                    "Light Ramps could not load dashboard %s: %s", url_path, err
                )
                if url_path in self._cards:
                    loaded[url_path] = self._cards[url_path]
                else:
                    unread.append(url_path)
        self._cards, self._unread = loaded, unread
        return loaded

    async def _async_load_dashboard(self, url_path: str | None, dashboard: Any) -> Any:
        # Reloading a changed YAML file fires lovelace_updated from inside the
        # load. Never force: that fires even when the file did not change.
        yaml = dashboard.mode == "yaml"
        self._loading = (url_path,) if yaml else None
        self._echoed = False
        config = None
        try:
            config = await dashboard.async_load(False)
        finally:
            self._loading = None
            # HA never caches an empty YAML config, so scanning again for its
            # event would loop. Otherwise scanning again is cheap and settles.
            if self._echoed and config:
                self.request()
        return config

    @callback
    def _apply(self, dashboards: dict[str | None, list[_Card]]) -> None:
        """Judge the cards of all entries together, then persist the changes."""
        entries = self.hass.config_entries.async_entries(DOMAIN)
        # Per entry, the distinct values its cards ask for.
        wanted: dict[str, set[Settings | Problem]] = {}
        paths: dict[str, list[str | None]] = {}
        for url_path, cards in dashboards.items():
            for card in cards:
                if (entry := _card_entry(card, entries)) is None:
                    continue
                try:
                    value: Settings | Problem = _parse(card[2])
                except ValueError as err:
                    value = Problem("invalid_settings", str(err))
                wanted.setdefault(entry.entry_id, set()).add(value)
                found = paths.setdefault(entry.entry_id, [])
                if url_path not in found:
                    found.append(url_path)

        current = {entry.entry_id: _applied(entry) for entry in entries}
        changes: dict[str, Settings] = {}
        status: dict[str, tuple[str, Problem | None, list[str | None]]] = {}
        for entry in entries:
            if (values := wanted.get(entry.entry_id)) is None:
                continue
            state, problem = "applied", None
            value = next(iter(values))
            if self._unread:
                # An unread dashboard may hold a conflicting card: change nothing.
                names = ", ".join(path or "default" for path in self._unread)
                state = "invalid"
                problem = Problem(
                    "dashboard_unavailable",
                    f"Fix the dashboard which cannot be loaded: {names}",
                )
            elif len(values) > 1:
                state = "conflict"
                problem = Problem(
                    "conflicting_cards",
                    "Cards for this schedule have different settings",
                )
            elif isinstance(value, Problem):
                state, problem = "invalid", value
            elif value != current[entry.entry_id]:
                problem = _color_problem(
                    self.hass, entry, current[entry.entry_id], value
                )
                if problem:
                    state = "invalid"
                else:
                    changes[entry.entry_id] = value
            status[entry.entry_id] = (state, problem, paths[entry.entry_id])

        # Windows are judged on the resulting set, so two can swap in one save.
        while changes:
            desired = {**current, **changes}

            def overlaps(changed_peers: bool) -> dict[str, Problem]:
                return {
                    entry.entry_id: problem
                    for entry in entries
                    if entry.entry_id in changes
                    for other in entries
                    if other is not entry
                    and (other.entry_id in changes) is changed_peers
                    and (
                        problem := _overlap(
                            self.hass,
                            entry,
                            desired[entry.entry_id],
                            other,
                            desired[other.entry_id],
                        )
                    )
                }

            # First reject changes which hit a schedule that stays put; only
            # then changes which collide with each other.
            if not (rejected := overlaps(False) or overlaps(True)):
                break
            for entry_id, problem in rejected.items():
                del changes[entry_id]
                status[entry_id] = ("invalid", problem, paths[entry_id])

        self._status = status
        for entry in entries:
            if (settings := changes.get(entry.entry_id)) is None:
                continue
            self.hass.config_entries.async_update_entry(
                entry, data={**entry.data, CONF_SETTINGS: settings.to_dict()}
            )
            if entry.state is ConfigEntryState.LOADED:
                entry.runtime_data.replace(settings)
