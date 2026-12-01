"""Einrichtung und Optionen: Push-Ziele, Push-Umfang, Dashboard, Schlaf-Signal und Ersatzzeiten."""

from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import selector

from .auswerter import schlaf_signal_vorschlag
from .const import (
    DOMAIN,
    NAME,
    OPT_AUFSTEHEN_WERKTAGS,
    OPT_AUFSTEHEN_WOCHENENDE,
    OPT_DASHBOARD,
    OPT_GMI,
    OPT_MELDEN,
    OPT_PUSH,
    OPT_SCHLAF,
    OPT_SCHLAFENSZEIT,
    OPT_SPAETESTENS,
    PUSH_ARTEN,
    STANDARD,
    YOURLOOPS,
)

ZEITEN = (OPT_AUFSTEHEN_WERKTAGS, OPT_AUFSTEHEN_WOCHENENDE, OPT_SCHLAFENSZEIT, OPT_SPAETESTENS)


def _push_ziele(hass: HomeAssistant) -> list[str]:
    return sorted(s for s in hass.services.async_services_for_domain("notify") if s.startswith("mobile_app_"))


def _vorgaben(hass: HomeAssistant) -> dict[str, Any]:
    """Push-Ziele wie bei peBs YourLoops, Schlaf-Signal = Ladezustand des ersten Handys."""
    v = dict(STANDARD)
    for eintrag in hass.config_entries.async_entries(YOURLOOPS):
        ziele = [z for z in eintrag.options.get("benachrichtigen") or [] if str(z).startswith("mobile_app_")]
        if ziele:
            v[OPT_MELDEN] = ziele[:1]
            break
    if not v[OPT_MELDEN]:
        v[OPT_MELDEN] = _push_ziele(hass)[:1]
    v[OPT_SCHLAF] = schlaf_signal_vorschlag(hass, v[OPT_MELDEN])
    return v


def _schema(hass: HomeAssistant, v: dict[str, Any]) -> vol.Schema:
    ziele = sorted(set(_push_ziele(hass)) | set(v.get(OPT_MELDEN) or []))
    felder: dict[Any, Any] = {
        vol.Optional(OPT_MELDEN, default=list(v.get(OPT_MELDEN) or [])): selector.SelectSelector(
            selector.SelectSelectorConfig(
                options=ziele, multiple=True, custom_value=True, mode=selector.SelectSelectorMode.DROPDOWN
            )
        ),
        vol.Required(OPT_PUSH, default=v.get(OPT_PUSH) or "alle"): selector.SelectSelector(
            selector.SelectSelectorConfig(
                options=list(PUSH_ARTEN), translation_key="push", mode=selector.SelectSelectorMode.LIST
            )
        ),
        vol.Optional(OPT_DASHBOARD, default=v.get(OPT_DASHBOARD) or STANDARD[OPT_DASHBOARD]): selector.TextSelector(),
        vol.Optional(OPT_SCHLAF, description={"suggested_value": v.get(OPT_SCHLAF) or None}): selector.EntitySelector(
            selector.EntitySelectorConfig(domain=["sensor", "binary_sensor", "input_boolean"])
        ),
    }
    for schluessel in ZEITEN:
        felder[vol.Required(schluessel, default=str(v.get(schluessel) or STANDARD[schluessel])[:5])] = (
            selector.TimeSelector()
        )
    felder[vol.Optional(OPT_GMI, description={"suggested_value": v.get(OPT_GMI) or None})] = selector.EntitySelector(
        selector.EntitySelectorConfig(domain="sensor")
    )
    return vol.Schema(felder)


def _bereinigen(eingabe: dict[str, Any]) -> dict[str, Any]:
    x = dict(eingabe)
    x[OPT_MELDEN] = [str(z).removeprefix("notify.").strip() for z in x.get(OPT_MELDEN) or [] if str(z).strip()]
    for schluessel in ZEITEN:
        x[schluessel] = str(x.get(schluessel) or STANDARD[schluessel])[:5]
    x[OPT_SCHLAF] = x.get(OPT_SCHLAF) or ""
    x[OPT_GMI] = x.get(OPT_GMI) or ""
    return x


class LiveConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        if self._async_current_entries():
            return self.async_abort(reason="single_instance_allowed")
        if user_input is not None:
            return self.async_create_entry(title=NAME, data={}, options=_bereinigen(user_input))
        return self.async_show_form(step_id="user", data_schema=_schema(self.hass, _vorgaben(self.hass)))

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return LiveOptionsFlow()


class LiveOptionsFlow(OptionsFlow):
    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        if user_input is not None:
            return self.async_create_entry(data=_bereinigen(user_input))
        v = {**STANDARD, **(self.config_entry.options or {})}
        return self.async_show_form(step_id="init", data_schema=_schema(self.hass, v))
