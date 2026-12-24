"""Create a disabled Light Ramps schedule for an existing light or light group."""

from typing import Any
from unicodedata import normalize

import voluptuous as vol
from homeassistant import config_entries
from homeassistant.components.light import DOMAIN as LIGHT_DOMAIN
from homeassistant.const import ATTR_ENTITY_ID, CONF_NAME
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import selector

from . import CONF_SETTINGS, DOMAIN
from .planner import Settings
from .source import target_problem

_SCHEMA = vol.Schema(
    {
        vol.Required(CONF_NAME): selector.TextSelector(),
        vol.Required(ATTR_ENTITY_ID): selector.EntitySelector(
            selector.EntitySelectorConfig(domain=LIGHT_DOMAIN)
        ),
    }
)


def _normalized_name(name: str) -> str:
    return " ".join(normalize("NFKC", name).casefold().split())


class LightRampsConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Set up one named schedule; repeat for another window or light."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> config_entries.ConfigFlowResult:
        """Ask for a name and a target; all other settings start disabled."""
        errors: dict[str, str] = {}
        if user_input is not None:
            name = user_input[CONF_NAME].strip()
            target = user_input[ATTR_ENTITY_ID]
            if not name or len(name) > 100:
                errors[CONF_NAME] = "invalid_name"
            if not self._target_exists(target):
                errors[ATTR_ENTITY_ID] = "invalid_light"
            if not errors:
                normalized = _normalized_name(name)
                # Entity IDs cannot contain ':', so any name can follow it safely.
                await self.async_set_unique_id(f"{target}:{normalized}")
                self._abort_if_unique_id_configured()
                # Older entries use just the target as their unique ID. Keep
                # those IDs untouched, but still reserve their names.
                if any(
                    entry.data.get(ATTR_ENTITY_ID) == target
                    and _normalized_name(entry.title) == normalized
                    for entry in self._async_current_entries()
                ):
                    return self.async_abort(reason="already_configured")
                return self.async_create_entry(
                    title=name,
                    data={ATTR_ENTITY_ID: target, CONF_SETTINGS: Settings().to_dict()},
                )
        return self.async_show_form(step_id="user", data_schema=_SCHEMA, errors=errors)

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> config_entries.ConfigFlowResult:
        """Rename a schedule or move it to another light; keep its settings."""
        entry = self._get_reconfigure_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            name = user_input[CONF_NAME].strip()
            target = user_input[ATTR_ENTITY_ID]
            normalized = _normalized_name(name)
            if not name or len(name) > 100:
                errors[CONF_NAME] = "invalid_name"
            # An unchanged target may be temporarily missing; renaming must work.
            if target != entry.data[ATTR_ENTITY_ID] and not self._target_exists(target):
                errors[ATTR_ENTITY_ID] = "invalid_light"
            if not errors and any(
                other.entry_id != entry.entry_id
                and other.data.get(ATTR_ENTITY_ID) == target
                and _normalized_name(other.title) == normalized
                for other in self._async_current_entries()
            ):
                errors["base"] = "already_configured"
            if not errors and (problem := target_problem(self.hass, entry, target)):
                errors["base"] = problem.code
            if not errors:
                return self.async_update_and_abort(
                    entry,
                    title=name,
                    unique_id=f"{target}:{normalized}",
                    data_updates={ATTR_ENTITY_ID: target},
                )
        return self.async_show_form(
            step_id="reconfigure",
            data_schema=self.add_suggested_values_to_schema(
                _SCHEMA,
                user_input
                or {CONF_NAME: entry.title, ATTR_ENTITY_ID: entry.data[ATTR_ENTITY_ID]},
            ),
            errors=errors,
        )

    def _target_exists(self, target: str) -> bool:
        try:
            cv.entity_id(target)
        except vol.Invalid:
            return False
        if not target.startswith(f"{LIGHT_DOMAIN}."):
            return False
        if self.hass.states.get(target) is not None:
            return True
        entry = er.async_get(self.hass).async_get(target)
        return entry is not None and not entry.disabled
