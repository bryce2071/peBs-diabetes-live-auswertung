"""Sensoren: laufende Phase, letzte Auswertung, Morgenbericht, Auswertungen heute, Verlauf und Status."""

from __future__ import annotations

from collections import Counter
from typing import Any

from homeassistant.components.sensor import SensorEntity
from homeassistant.const import MATCH_ALL, EntityCategory
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import logik
from .auswerter import SIGNAL_LIVE, Auswerter
from .const import DOMAIN, SIGNAL_NEU

ANZEIGE = ("name", "art", "bewertung", "note", "titel", "kurz", "markdown", "beginn", "ende", "erstellt", "datum")


def _anzeige(e: dict[str, Any] | None, mit_markdown: bool = True) -> dict[str, Any] | None:
    """Was das Dashboard braucht; ``inhalt`` = Markdown ohne die Überschrift (für aufklappbare Einträge)."""
    if not e:
        return None
    x = {k: e.get(k) for k in ANZEIGE if mit_markdown or k != "markdown"}
    md = str(e.get("markdown") or "")
    x["inhalt"] = md.split("\n", 1)[1].lstrip("\n") if md.startswith("### ") and "\n" in md else md
    x["symbol"] = logik.SYMBOL.get(e.get("note"), "mdi:help-circle")
    x["farbe"] = logik.FARBE.get(e.get("note"), "#9e9e9e")
    return x


async def async_setup_entry(hass: HomeAssistant, entry: Any, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    a: Auswerter = entry.runtime_data
    async_add_entities(
        [
            PhaseSensor(a),
            LetzteSensor(a),
            MorgenSensor(a),
            HeuteSensor(a),
            VerlaufSensor(a),
            StatusSensor(a),
        ]
    )


class Basis(SensorEntity):
    _attr_has_entity_name = True
    _attr_should_poll = False
    signal = SIGNAL_NEU

    def __init__(self, a: Auswerter, key: str, name: str, icon: str) -> None:
        self.a = a
        self._attr_unique_id = f"{DOMAIN}_{key}"
        self.entity_id = f"sensor.diabetes_live_{key}"
        self._attr_name = name
        self._attr_icon = icon
        self._attr_device_info = a.geraet_info()

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(async_dispatcher_connect(self.hass, self.signal, self._neu))

    @callback
    def _neu(self) -> None:
        self.async_write_ha_state()


class PhaseSensor(Basis):
    """Was gerade läuft: Phase, bisherige Werte und ein kurzer Satz (wird alle 5 Minuten aktualisiert)."""

    signal = SIGNAL_LIVE
    _unrecorded_attributes = frozenset({"kennzahlen", "mahlzeit", "letzte_nacht", "heute_nacht"})

    def __init__(self, a: Auswerter) -> None:
        super().__init__(a, "phase", "Laufende Phase", "mdi:timeline-clock-outline")

    @property
    def native_value(self) -> str | None:
        return (self.a.live or {}).get("phase")

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        live = self.a.live or {}
        kz = live.get("kennzahlen") or {}
        return {
            "text": live.get("text"),
            "art": live.get("art"),
            "seit": live.get("seit"),
            "glukose": live.get("glukose"),
            "glukose_zeit": live.get("glukose_zeit"),
            "trend": live.get("trend"),
            "im_ziel": kz.get("im_ziel"),
            "spitze": kz.get("max"),
            "tiefster": kz.get("min"),
            "kennzahlen": kz,
            "mahlzeit": live.get("mahlzeit"),
            "letzte_nacht": (self.a.schlaf or {}).get("letzte_nacht"),
            "heute_nacht": (self.a.schlaf or {}).get("heute_nacht"),
        }


class LetzteSensor(Basis):
    _unrecorded_attributes = frozenset({"markdown", "ursachen", "tipps", "team", "hinweise", "kennzahlen", "kurve"})

    def __init__(self, a: Auswerter) -> None:
        super().__init__(a, "letzte_auswertung", "Letzte Auswertung", "mdi:clipboard-text-clock-outline")

    @property
    def native_value(self) -> str | None:
        e = self.a.letzte
        return str(e.get("titel"))[:250] if e else None

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        e = self.a.letzte or {}
        x = _anzeige(e) or {}
        x.update({k: e.get(k) for k in ("ursachen", "tipps", "team", "hinweise", "kennzahlen", "kurve")})
        return x


class MorgenSensor(Basis):
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(self, a: Auswerter) -> None:
        super().__init__(a, "morgenbericht", "Morgenbericht", "mdi:weather-sunset-up")

    @property
    def native_value(self) -> str | None:
        n, t = self.a.morgen.get("nacht"), self.a.morgen.get("tag")
        teile = []
        if n:
            teile.append(f"Nacht {n['bewertung']}")
        if t:
            teile.append(f"Tag {t['bewertung']}")
        return " · ".join(teile) or None

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        t = self.a.morgen.get("tag") or {}
        return {
            "nacht": _anzeige(self.a.morgen.get("nacht")),
            "tag": _anzeige(t),
            "ziele": t.get("ziele"),
            "gmi": t.get("gmi"),
            "phasen": t.get("phasen"),
        }


class HeuteSensor(Basis):
    """Alle Auswertungen seit dem Aufstehen (für das Dashboard)."""

    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(self, a: Auswerter) -> None:
        super().__init__(a, "heute", "Auswertungen heute", "mdi:format-list-checks")

    @property
    def native_value(self) -> int:
        return len(self.a.heute)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        zaehler = Counter(e.get("bewertung") for e in self.a.heute)
        return {
            "zusammenfassung": " · ".join(f"{n} {b}" for b, n in zaehler.items()) or "noch nichts",
            "auswertungen": [_anzeige(e, mit_markdown=False) for e in self.a.heute],
        }


class VerlaufSensor(Basis):
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(self, a: Auswerter) -> None:
        super().__init__(a, "verlauf", "Verlauf der Auswertungen", "mdi:history")

    @property
    def native_value(self) -> int:
        return len(self.a.verlauf)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {"auswertungen": [_anzeige(e, mit_markdown=False) for e in self.a.verlauf]}


class StatusSensor(Basis):
    signal = SIGNAL_LIVE
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _unrecorded_attributes = frozenset({"letzte_nacht", "heute_nacht"})

    def __init__(self, a: Auswerter) -> None:
        super().__init__(a, "status", "Status", "mdi:information-outline")

    @property
    def native_value(self) -> str:
        return str(self.a.status.get("zustand"))

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {k: v for k, v in self.a.status.items() if k != "zustand"}
