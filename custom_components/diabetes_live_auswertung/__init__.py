"""peBs Diabetes-Live-Auswertung – wertet die DBLG1-Daten aus peBs YourLoops laufend aus.

Holt alle 5 Minuten (und nach jedem neuen YourLoops-Abruf) die Einträge über den Dienst ``yourloops.daten``,
erkennt Schlaf über ein Signal (z. B. Ladezustand des Handys) und bewertet jede Phase des Tages: Morgen,
Mahlzeiten mit der Zeit danach, Zeiten dazwischen, Abend, Nacht mit dem Abend davor und morgens den Tagesbericht.
Jede Auswertung enthält Kennzahlen, Bewertung, erkannte Ursachen und Tipps; sie wird gespeichert, in Sensoren
angezeigt und auf Wunsch als Push gemeldet. Nur zur Auswertung – keine Medizinprodukt-Software.
"""

from __future__ import annotations

import datetime as dt
import hashlib
from pathlib import Path

import voluptuous as vol

from homeassistant.components import frontend
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse, SupportsResponse
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType
from homeassistant.util import dt as dt_util

from . import logik, speicher
from .auswerter import Auswerter
from .const import DOMAIN, KARTE_DATEI, KARTE_URL, STATIC_URL

PLATFORMS = [Platform.SENSOR]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

type LiveConfigEntry = ConfigEntry[Auswerter]

SCHEMA_AUSWERTEN = vol.Schema(
    {vol.Optional("test_push", default=False): cv.boolean, vol.Optional("neu_berechnen", default=False): cv.boolean}
)
SCHEMA_AUSWERTUNGEN = vol.Schema({vol.Optional("datum"): cv.date})
SCHEMA_TAGESBERICHTE = vol.Schema({vol.Optional("tage"): vol.All(vol.Coerce(int), vol.Range(min=1, max=3660))})
SCHEMA_ENTFERNEN = vol.Schema(
    {vol.Required("datum"): cv.date, vol.Required("schluessel"): vol.All(cv.ensure_list, [cv.string])}
)


def _auswerter(hass: HomeAssistant) -> Auswerter:
    for eintrag in hass.config_entries.async_entries(DOMAIN):
        if eintrag.state is ConfigEntryState.LOADED:
            return eintrag.runtime_data
    raise ServiceValidationError("Die Diabetes-Live-Auswertung ist nicht eingerichtet oder noch nicht geladen.")


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    async def _auswerten(call: ServiceCall) -> ServiceResponse:
        a = _auswerter(hass)
        erg = await a.async_lauf("von Hand", neu_berechnen=bool(call.data.get("neu_berechnen")))
        if call.data.get("test_push"):
            erg["test_push"] = await a.async_test_push()
        return erg

    async def _auswertungen(call: ServiceCall) -> ServiceResponse:
        a = _auswerter(hass)
        datum: dt.date = call.data.get("datum") or dt_util.now().date()
        liste = await hass.async_add_executor_job(speicher.tag_lesen, a.ordner, datum.isoformat())
        return {"datum": datum.isoformat(), "anzahl": len(liste), "auswertungen": liste}

    async def _tagesberichte(call: ServiceCall) -> ServiceResponse:
        liste = await _auswerter(hass).async_tagesberichte(call.data.get("tage"))
        return {"anzahl": len(liste), "tagesberichte": [logik.anzeige(e, mit_markdown=False) for e in liste]}

    async def _entfernen(call: ServiceCall) -> ServiceResponse:
        datum: dt.date = call.data["datum"]
        return await _auswerter(hass).async_entfernen(datum.isoformat(), call.data["schluessel"])

    hass.services.async_register(
        DOMAIN, "auswerten", _auswerten, schema=SCHEMA_AUSWERTEN, supports_response=SupportsResponse.OPTIONAL
    )
    hass.services.async_register(
        DOMAIN, "tagesberichte", _tagesberichte, schema=SCHEMA_TAGESBERICHTE, supports_response=SupportsResponse.ONLY
    )
    hass.services.async_register(
        DOMAIN, "auswertungen", _auswertungen, schema=SCHEMA_AUSWERTUNGEN, supports_response=SupportsResponse.ONLY
    )
    hass.services.async_register(
        DOMAIN, "entfernen", _entfernen, schema=SCHEMA_ENTFERNEN, supports_response=SupportsResponse.OPTIONAL
    )
    return True


async def async_setup_entry(hass: HomeAssistant, entry: LiveConfigEntry) -> bool:
    auswerter = Auswerter(hass, entry)
    entry.runtime_data = auswerter
    entry.async_on_unload(auswerter.async_stop)
    await _karte_anmelden(hass)
    entry.async_on_unload(lambda: _karte_abmelden(hass))
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    await auswerter.async_start()
    entry.async_on_unload(entry.add_update_listener(_optionen_geaendert))
    return True


async def async_unload_entry(hass: HomeAssistant, entry: LiveConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def _optionen_geaendert(hass: HomeAssistant, entry: LiveConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


def _pruefsumme(datei: Path) -> str:
    return hashlib.sha1(datei.read_bytes()).hexdigest()[:10]


async def _karte_anmelden(hass: HomeAssistant) -> None:
    """Karte „diabetes-live-liste“ ausliefern und auf allen Dashboards laden.

    Die Adresse trägt die Prüfsumme der Datei: Nach einem Update der Karte lädt der Browser sie neu,
    und dafür reicht schon ein Neuladen der Integration.
    """
    merker = hass.data.setdefault(DOMAIN, {})
    ordner = Path(__file__).parent / "frontend"
    if not merker.get("statisch"):
        await hass.http.async_register_static_paths([StaticPathConfig(STATIC_URL, str(ordner), True)])
        merker["statisch"] = True
    if not merker.get("karte"):
        stempel = await hass.async_add_executor_job(_pruefsumme, ordner / KARTE_DATEI)
        url = f"{KARTE_URL}?v={stempel}"
        frontend.add_extra_js_url(hass, url)
        merker["karte"] = url


def _karte_abmelden(hass: HomeAssistant) -> None:
    url = hass.data.setdefault(DOMAIN, {}).pop("karte", None)
    if url:
        frontend.remove_extra_js_url(hass, url)
