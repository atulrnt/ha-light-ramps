"""Read light group membership and advertised color capabilities."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from homeassistant.components.light import (
    ATTR_MAX_COLOR_TEMP_KELVIN,
    ATTR_MIN_COLOR_TEMP_KELVIN,
    ATTR_SUPPORTED_COLOR_MODES,
    color_supported,
    color_temp_supported,
)
from homeassistant.const import ATTR_ENTITY_ID, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er


@dataclass(frozen=True)
class Capabilities:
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
def light_members(hass: HomeAssistant, entity_id: str) -> set[str]:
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
def members_known(hass: HomeAssistant, entity_id: str) -> bool:
    """Tell whether light_members can be trusted for this target right now.

    An absent or unavailable group does not list its members, so it looks like a
    single lamp. Only a registered entity which is not a group is known to be one.
    """
    registry = er.async_get(hass)
    for target in light_members(hass, entity_id):
        state = hass.states.get(target)
        if state is not None and state.state not in (
            STATE_UNAVAILABLE,
            STATE_UNKNOWN,
        ):
            continue
        entry = registry.async_get(target)
        if entry is None or entry.platform == "group":
            return False
    return True


@callback
def light_capabilities(hass: HomeAssistant, entity_id: str) -> Capabilities:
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
        return Capabilities(None, None)
    rgb = color_supported(modes)
    if not color_temp_supported(modes):
        return Capabilities(False, rgb)
    minimum = attrs.get(ATTR_MIN_COLOR_TEMP_KELVIN)
    maximum = attrs.get(ATTR_MAX_COLOR_TEMP_KELVIN)
    if (
        type(minimum) is not int
        or type(maximum) is not int
        or not 0 < minimum <= maximum
    ):
        return Capabilities(None, rgb)
    return Capabilities(True, rgb, minimum, maximum)


def common_support(values: list[bool | None]) -> bool | None:
    if False in values:
        return False
    return True if values and all(value is True for value in values) else None


@callback
def group_capabilities(hass: HomeAssistant, targets: set[str]) -> Capabilities:
    """A group's color modes must work on every member; intersect Kelvin bounds."""
    capabilities = [light_capabilities(hass, target) for target in targets]
    rgb = common_support([item.rgb for item in capabilities])
    temperature = common_support([item.temperature for item in capabilities])
    if temperature is not True:
        return Capabilities(temperature, rgb)
    minima = [item.min_kelvin for item in capabilities if item.min_kelvin is not None]
    maxima = [item.max_kelvin for item in capabilities if item.max_kelvin is not None]
    minimum, maximum = max(minima), min(maxima)
    if minimum > maximum:
        return Capabilities(False, rgb)
    return Capabilities(True, rgb, minimum, maximum)
