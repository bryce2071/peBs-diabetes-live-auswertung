"""Ablauf in Home Assistant: Daten holen, auswerten, speichern, Sensoren füttern, Push schicken."""

from __future__ import annotations

import asyncio
import datetime as dt
from functools import partial
import logging
import os
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.util import dt as dt_util

from . import logik, speicher
from .const import (
    DATEN_STUNDEN,
    DOMAIN,
    EREIGNIS,
    GERAET,
    HISTORIE_TAGE,
    INTERVALL_MIN,
    NACHHOLEN_STUNDEN,
    OPT_AUFSTEHEN_WERKTAGS,
    OPT_AUFSTEHEN_WOCHENENDE,
    OPT_DASHBOARD,
    OPT_GMI,
    OPT_MELDEN,
    OPT_PUSH,
    OPT_SCHLAF,
    OPT_SCHLAFENSZEIT,
    OPT_SPAETESTENS,
    ORDNER,
    SIGNAL_NEU,
    STANDARD,
    START_VERZOEGERUNG_S,
    VERLAUF_ANZAHL,
    VERSION,
    YOURLOOPS,
    YOURLOOPS_TAKT,
)
from .nach_start import async_call_later, async_track_time_interval

_LOGGER = logging.getLogger(__name__)

SIGNAL_LIVE = SIGNAL_NEU + "_live"
KONFIG_SCHLUESSEL = (OPT_AUFSTEHEN_WERKTAGS, OPT_AUFSTEHEN_WOCHENENDE, OPT_SCHLAFENSZEIT, OPT_SPAETESTENS)


def schlaf_signal_vorschlag(hass: HomeAssistant, ziele: list[str]) -> str:
    """Ladezustand des ersten Handys aus den Push-Zielen (mobile_app_<gerät> → sensor.<gerät>_battery_state)."""
    for ziel in ziele or []:
        name = str(ziel).removeprefix("notify.").removeprefix("mobile_app_")
        for eid in (f"sensor.{name}_battery_state", f"sensor.{name}_sleep_confidence"):
            if hass.states.get(eid) is not None:
                return eid
    return ""


def schlaf_quelle_text(hass: HomeAssistant, eid: str) -> str:
    """So heißt das Schlaf-Signal im Text der Nacht („erkannt über …“)."""
    if not eid:
        return ""
    if eid.endswith(("_battery_state", "_is_charging")):
        return "Handy am Ladegerät"
    if eid.endswith("_sleep_confidence"):
        return "Schlaf-Konfidenz der Companion-App"
    zustand = hass.states.get(eid)
    return (zustand.name if zustand is not None else "") or eid


class Auswerter:
    """Hält den Zustand der Integration und führt die Läufe aus."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self.hass = hass
        self.entry = entry
        self.opt: dict[str, Any] = {**STANDARD, **(entry.options or {})}
        self.ordner = hass.config.path(ORDNER)
        self.zustand: dict[str, Any] = {}
        self.signal_entity: str = self.opt.get(OPT_SCHLAF) or schlaf_signal_vorschlag(hass, self.opt.get(OPT_MELDEN))
        self.live: dict[str, Any] = {}
        self.schlaf: dict[str, Any] = {}
        self.letzte: dict[str, Any] | None = None
        self.morgen: dict[str, Any] = {}
        self.heute: list[dict[str, Any]] = []
        self.verlauf: list[dict[str, Any]] = []
        self.status: dict[str, Any] = {"zustand": "startet", "version": VERSION}
        self._abmelden: list[Any] = []
        self._sperre = asyncio.Lock()
        self._geplant: Any = None
        self._tb_cache: dict[str, tuple[float, dict[str, Any] | None]] = {}  # Datum → (Dateistand, Tagesbericht)

    # ------------------------------------------------------------------ Start und Stopp

    def geraet_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, "diabetes_live")},
            name=GERAET,
            manufacturer="peBs",
            model="Auswertung der DBLG1-Daten aus YourLoops",
            sw_version=VERSION,
            entry_type=DeviceEntryType.SERVICE,
            configuration_url=None,
        )

    async def async_start(self) -> None:
        self.zustand = await self.hass.async_add_executor_job(speicher.lesen, self.ordner, "zustand.json", {})
        if not isinstance(self.zustand, dict):
            self.zustand = {}
        await self._anzeige_aus_dateien()
        self._abmelden.append(
            async_track_time_interval(self.hass, self._takt, dt.timedelta(minutes=INTERVALL_MIN), name=f"{DOMAIN} Takt")
        )
        beobachten = [YOURLOOPS_TAKT] + ([self.signal_entity] if self.signal_entity else [])
        self._abmelden.append(async_track_state_change_event(self.hass, beobachten, self._aenderung))
        self._abmelden.append(async_call_later(self.hass, START_VERZOEGERUNG_S, self._takt))

    @callback
    def async_stop(self) -> None:
        for abmelden in self._abmelden:
            abmelden()
        self._abmelden.clear()
        if self._geplant:
            self._geplant()
            self._geplant = None

    @callback
    def _aenderung(self, _event: Event) -> None:
        """Neue YourLoops-Daten oder Handy an/ab: in 20 Sekunden auswerten (mehrere Änderungen bündeln)."""
        if self._geplant is None:
            self._geplant = async_call_later(self.hass, 20, self._geplant_lauf)

    async def _geplant_lauf(self, _jetzt: Any = None) -> None:
        self._geplant = None
        await self.async_lauf("Änderung")

    async def _takt(self, _jetzt: Any = None) -> None:
        await self.async_lauf("Takt")

    # ------------------------------------------------------------------ Lauf

    async def async_lauf(self, grund: str = "Takt", neu_berechnen: bool = False) -> dict[str, Any]:
        async with self._sperre:
            try:
                if neu_berechnen:
                    await self._vergessen()
                return await self._lauf(grund, still=neu_berechnen)
            except Exception as err:  # noqa: BLE001 – Auswertung darf Home Assistant nicht stören
                _LOGGER.exception("Diabetes-Live-Auswertung: Lauf fehlgeschlagen")
                self._status("fehler", fehler=f"{type(err).__name__}: {err}")
                return {"ergebnis": "fehler", "text": str(err)}

    async def async_tagesberichte(self, tage: int | None = None) -> list[dict[str, Any]]:
        """Gespeicherte Tagesberichte, neueste zuerst – höchstens ``tage`` Stück (ohne Angabe: alle)."""
        return await self.hass.async_add_executor_job(self._tagesberichte_lesen, tage)

    def _tagesberichte_lesen(self, tage: int | None) -> list[dict[str, Any]]:
        erg: list[dict[str, Any]] = []
        for datum in reversed(speicher.tage_auflisten(self.ordner)):
            try:
                stempel = os.stat(speicher.tag_pfad(self.ordner, datum)).st_mtime
            except OSError:
                continue
            vorher = self._tb_cache.get(datum)
            if vorher and vorher[0] == stempel:
                bericht = vorher[1]
            else:
                bericht = next((e for e in speicher.tag_lesen(self.ordner, datum) if e.get("art") == "tag"), None)
                self._tb_cache[datum] = (stempel, bericht)
            if bericht:
                erg.append(bericht)
                if tage and len(erg) >= tage:
                    break
        return erg

    async def _vergessen(self) -> None:
        """Auswertungen von gestern und heute verwerfen, damit sie mit der aktuellen Logik neu entstehen."""
        heute = dt_util.now().date()
        tage = {(heute - dt.timedelta(days=1)).isoformat(), heute.isoformat()}
        for datum in tage:
            await self.hass.async_add_executor_job(speicher.tag_leeren, self.ordner, datum)
        z = self.zustand
        z["gemeldet"] = {k: v for k, v in (z.get("gemeldet") or {}).items() if v not in tage}
        z["historie"] = [h for h in z.get("historie") or [] if h.get("datum") not in tage]
        z["tage"] = [t for t in z.get("tage") or [] if t.get("datum") not in tage]
        z["naechte"] = {k: v for k, v in (z.get("naechte") or {}).items() if k not in tage}

    async def async_entfernen(self, datum: str, schluessel: list[str]) -> dict[str, Any]:
        """Einzelne gespeicherte Auswertungen eines Tages löschen (z. B. doppelte).

        Der Schlüssel bleibt als gemeldet vermerkt, damit dieselbe Auswertung nicht wieder entsteht.
        """
        weg = set(schluessel)
        async with self._sperre:
            anzahl = await self.hass.async_add_executor_job(speicher.tag_entfernen, self.ordner, datum, weg)
            z = self.zustand
            z["historie"] = [h for h in z.get("historie") or [] if h.get("schluessel") not in weg]
            await self.hass.async_add_executor_job(speicher.schreiben, self.ordner, "zustand.json", z)
            self._tb_cache.pop(datum, None)
            await self._anzeige_aus_dateien()
        return {"datum": datum, "entfernt": anzahl}

    async def _lauf(self, grund: str, still: bool = False) -> dict[str, Any]:
        if self.hass.is_stopping:
            return {"ergebnis": "wartet"}  # beim Herunterfahren ist der Recorder schon weg – nichts auswerten
        if not self.hass.services.has_service(YOURLOOPS, "daten"):
            self._status("wartet", fehler="peBs YourLoops (ab Version 3.1.0) fehlt oder ist noch nicht geladen")
            return {"ergebnis": "wartet"}
        antwort = await self.hass.services.async_call(
            YOURLOOPS, "daten", {"stunden": DATEN_STUNDEN}, blocking=True, return_response=True
        )
        eintraege = (antwort or {}).get("eintraege") or []
        if not eintraege:
            self._status("leer", fehler="YourLoops liefert noch keine Daten")
            return {"ergebnis": "leer"}
        jetzt = dt_util.utcnow()
        signal = await self._signal_verlauf(jetzt - dt.timedelta(hours=DATEN_STUNDEN + 2), jetzt)
        if signal is None:
            self._status("wartet", fehler="Verlauf des Schlaf-Signals gerade nicht lesbar – nächster Versuch beim nächsten Lauf")
            return {"ergebnis": "wartet"}
        heute = dt_util.now().date()
        gestern = heute - dt.timedelta(days=1)
        gespeichert = {}
        for datum in (gestern, heute):
            gespeichert[datum.isoformat()] = await self.hass.async_add_executor_job(
                speicher.tag_lesen, self.ordner, datum.isoformat()
            )
        gemeldet = set((self.zustand.get("gemeldet") or {}).keys())
        grenze = (heute - dt.timedelta(days=14)).isoformat()
        historie = [h for h in self.zustand.get("historie") or [] if str(h.get("datum")) >= grenze]
        gmi = self._zahl(self.opt.get(OPT_GMI))
        gmi_werte = self.zustand.get("gmi") or {}
        gmi_vorher = gmi_werte.get((gestern - dt.timedelta(days=1)).isoformat())
        tage_vorher = [t for t in (self.zustand.get("tage") or []) if t.get("datum") != gestern.isoformat()][-7:]
        konfig = {k: self.opt.get(k) for k in KONFIG_SCHLUESSEL}
        konfig["schlaf_quelle"] = schlaf_quelle_text(self.hass, self.signal_entity)
        naechte = dict(self.zustand.get("naechte") or {})
        erg = await self.hass.async_add_executor_job(
            partial(
                logik.lauf,
                eintraege,
                signal,
                jetzt,
                str(self.hass.config.time_zone),
                konfig,
                gemeldet,
                historie,
                gespeichert,
                gmi,
                gmi_vorher,
                tage_vorher,
                naechte,
            )
        )
        self.live = erg["live"]
        self.schlaf = erg["schlaf"]
        naechte_neu = erg.get("naechte_neu") or {}
        if naechte_neu:
            # Ausgewertete Nächte festhalten: Später bestimmt sie kein anderes oder lückenhaftes Signal mehr neu.
            grenze = (heute - dt.timedelta(days=HISTORIE_TAGE)).isoformat()
            self.zustand["naechte"] = {d: n for d, n in {**naechte, **naechte_neu}.items() if d >= grenze}
        neu = erg["neu"]
        if neu:
            await self._neu_verarbeiten(neu, jetzt, still)  # schreibt zustand.json mit
        elif naechte_neu:
            await self.hass.async_add_executor_job(speicher.schreiben, self.ordner, "zustand.json", self.zustand)
        self._status(
            "ok",
            fehler=None,
            letzter_lauf=dt_util.as_local(jetzt).isoformat(timespec="seconds"),
            grund=grund,
            eintraege=len(eintraege),
            letzte_daten=(antwort or {}).get("letzte_daten"),
            schlaf_signal=self.signal_entity or "keins (feste Zeiten)",
            letzte_nacht=self.schlaf.get("letzte_nacht"),
            heute_nacht=self.schlaf.get("heute_nacht"),
            neu=len(neu),
        )
        async_dispatcher_send(self.hass, SIGNAL_LIVE)
        return {"ergebnis": "ok", "neu": [e["titel"] for e in neu], "live": self.live}

    async def _signal_verlauf(self, start: dt.datetime, ende: dt.datetime) -> list[tuple[dt.datetime, str]] | None:
        """Verlauf des Schlaf-Signals (z. B. Ladezustand des Handys) aus dem Recorder.

        ``None``, wenn der Recorder da ist, die Abfrage aber scheitert (z. B. beim Herunterfahren): Dann lieber
        diesen Lauf auslassen – mit nur dem aktuellen Zustand fiele die Nacht auf die Ersatzzeiten, und Nacht und
        Morgen entstünden doppelt. Ohne Recorder zählt nur der aktuelle Zustand.
        """
        eid = self.signal_entity
        if not eid:
            return []
        liste: list[tuple[dt.datetime, str]] = []
        if "recorder" in self.hass.config.components:
            try:
                from homeassistant.components.recorder import get_instance, history  # noqa: PLC0415

                erg = await get_instance(self.hass).async_add_executor_job(
                    partial(
                        history.state_changes_during_period,
                        self.hass,
                        start,
                        ende,
                        eid,
                        no_attributes=True,
                        include_start_time_state=True,
                    )
                )
                liste = [(s.last_changed, s.state) for s in erg.get(eid, [])]
            except Exception as err:  # noqa: BLE001
                _LOGGER.debug("Diabetes-Live-Auswertung: Verlauf von %s nicht lesbar: %s", eid, err)
                return None
        jetzt = self.hass.states.get(eid)
        if jetzt is not None:
            liste.append((jetzt.last_changed, jetzt.state))
        return liste

    def _zahl(self, eid: Any) -> float | None:
        zustand = self.hass.states.get(str(eid or ""))
        try:
            return round(float(zustand.state), 2) if zustand else None
        except ValueError:
            return None

    # ------------------------------------------------------------------ Neue Auswertungen

    async def _neu_verarbeiten(self, neu: list[dict[str, Any]], jetzt: dt.datetime, still: bool = False) -> None:
        erstellt = dt_util.as_local(jetzt).isoformat(timespec="seconds")
        je_tag: dict[str, list[dict[str, Any]]] = {}
        for e in neu:
            e["erstellt"] = erstellt
            je_tag.setdefault(e["datum"], []).append(e)
        for datum, liste in je_tag.items():
            await self.hass.async_add_executor_job(speicher.tag_ergaenzen, self.ordner, datum, liste)
        z = self.zustand
        gemeldet = z.setdefault("gemeldet", {})
        historie = z.setdefault("historie", [])
        for e in neu:
            gemeldet[e["schluessel"]] = e["datum"]
            historie.append({"datum": e["datum"], "name": e["name"], "art": e["art"], "codes": e.get("codes") or [],
                             "note": e["note"], "schluessel": e["schluessel"]})
            if e["art"] == "tag":
                z.setdefault("tage", []).append({"datum": e["datum"], "kennzahlen": {"im_ziel": e["kennzahlen"].get("im_ziel")}})
                if e.get("gmi") is not None:
                    z.setdefault("gmi", {})[e["datum"]] = e["gmi"]
        grenze = (dt_util.now().date() - dt.timedelta(days=HISTORIE_TAGE)).isoformat()
        z["gemeldet"] = {k: v for k, v in gemeldet.items() if str(v) >= grenze}
        z["historie"] = [h for h in historie if str(h.get("datum")) >= grenze]
        z["tage"] = [t for t in z.get("tage") or [] if str(t.get("datum")) >= grenze][-HISTORIE_TAGE:]
        z["gmi"] = {k: v for k, v in (z.get("gmi") or {}).items() if k >= grenze}
        if not still:
            await self._melden(neu, jetzt)
        await self.hass.async_add_executor_job(speicher.schreiben, self.ordner, "zustand.json", z)
        for e in neu:
            self.hass.bus.async_fire(
                EREIGNIS,
                {x: e.get(x) for x in ("schluessel", "art", "name", "bewertung", "note", "titel", "kurz", "beginn", "ende")},
            )
        await self._anzeige_aus_dateien()

    # ------------------------------------------------------------------ Push

    def _push_wuerdig(self, e: dict[str, Any]) -> bool:
        modus = self.opt.get(OPT_PUSH) or "alle"
        if modus == "alle":
            return e["art"] in ("mahlzeit", "abend", "tag") or e["note"] >= 3
        if modus == "auffaellig":
            return e["note"] >= 3
        return False

    async def _melden(self, neu: list[dict[str, Any]], jetzt: dt.datetime) -> None:
        modus = self.opt.get(OPT_PUSH) or "alle"
        warte = self.zustand.setdefault("warteschlange", [])
        schlaeft = (self.live or {}).get("art") == "nacht"
        morgen = [e for e in neu if e["art"] in ("nacht", "tag")]
        for e in neu:
            if e["art"] in ("nacht", "tag"):
                continue
            ende = logik.zeit(e.get("ende"))
            if ende is None or jetzt - ende > dt.timedelta(hours=NACHHOLEN_STUNDEN) or not self._push_wuerdig(e):
                continue
            if schlaeft:
                warte.append({"name": e["name"], "bewertung": e["bewertung"], "titel": e["titel"]})
                continue
            await self._push_einzeln(e)
        if morgen and modus != "aus":
            nacht = next((e for e in morgen if e["art"] == "nacht"), None)
            wach = logik.zeit(nacht.get("ende")) if nacht else None
            if wach is None or jetzt - wach <= dt.timedelta(hours=NACHHOLEN_STUNDEN):
                await self._push_morgen(morgen, list(warte))
            warte.clear()

    async def _push(self, titel: str, text: str, art: str, note: int) -> None:
        ziele = [str(z).removeprefix("notify.") for z in self.opt.get(OPT_MELDEN) or [] if z]
        if not ziele:
            return
        daten = {
            "title": titel,
            "message": text,
            "data": {
                "clickAction": self.opt.get(OPT_DASHBOARD) or STANDARD[OPT_DASHBOARD],
                "url": self.opt.get(OPT_DASHBOARD) or STANDARD[OPT_DASHBOARD],
                "channel": "Diabetes-Auswertung",
                "tag": f"diabetes-live-{art}",
                "notification_icon": "mdi:diabetes",
                "color": logik.FARBE.get(note, "#558b2f"),
            },
        }
        for ziel in ziele:
            if not self.hass.services.has_service("notify", ziel):
                _LOGGER.warning("Diabetes-Live-Auswertung: Push-Ziel notify.%s gibt es nicht", ziel)
                continue
            try:
                await self.hass.services.async_call("notify", ziel, daten, blocking=False)
            except Exception as err:  # noqa: BLE001
                _LOGGER.warning("Diabetes-Live-Auswertung: Push an %s fehlgeschlagen: %s", ziel, err)

    async def _push_einzeln(self, e: dict[str, Any]) -> None:
        zeilen = [e["titel"]]
        grund = next((u["text"] for u in e.get("ursachen") or [] if u["code"] != "gut"), None)
        if grund:
            zeilen.append(grund)
        elif e.get("ursachen"):
            zeilen.append(e["ursachen"][0]["text"])
        if e.get("tipps") and grund:
            zeilen.append("→ " + e["tipps"][0])
        await self._push(f"{e['name']}: {e['bewertung']}", "\n".join(zeilen), e["art"], e["note"])

    async def _push_morgen(self, morgen: list[dict[str, Any]], warte: list[dict[str, Any]]) -> None:
        nacht = next((e for e in morgen if e["art"] == "nacht"), None)
        tag = next((e for e in morgen if e["art"] == "tag"), None)
        kopf = []
        zeilen = []
        note = 1
        if nacht:
            kopf.append(f"Nacht {nacht['bewertung']}")
            note = max(note, nacht["note"])
            zeilen.append(nacht["titel"])
            grund = next((u["text"] for u in nacht.get("ursachen") or [] if u["code"] != "gut"), None)
            if grund:
                zeilen.append(grund)
        if tag:
            kopf.append(f"gestern {tag['bewertung']}")
            note = max(note, tag["note"])
            zeilen.append("Gestern: " + tag["titel"].split(": ", 1)[-1])
            if tag.get("hebel"):
                zeilen.append("Größter Hebel: " + (tag["hebel"][0].get("tipp") or tag["hebel"][0].get("text")))
        if warte:
            zeilen.append("Außerdem: " + ", ".join(f"{w['name']} {w['bewertung']}" for w in warte[-4:]))
        await self._push("Guten Morgen – " + ", ".join(kopf), "\n".join(zeilen), "morgen", note)

    async def async_test_push(self) -> dict[str, Any]:
        e = self.letzte
        if not e:
            return {"ok": False, "text": "Noch keine Auswertung vorhanden."}
        if e["art"] in ("nacht", "tag"):
            await self._push_morgen([x for x in (self.morgen.get("nacht"), self.morgen.get("tag")) if x], [])
        else:
            await self._push_einzeln(e)
        return {"ok": True, "text": f"Push zu „{e['titel']}“ verschickt an {', '.join(self.opt.get(OPT_MELDEN) or []) or 'niemanden'}."}

    # ------------------------------------------------------------------ Anzeige

    async def _anzeige_aus_dateien(self) -> None:
        """Sensoren aus den gespeicherten Auswertungen der letzten Tage füllen."""
        tage = await self.hass.async_add_executor_job(speicher.tage_auflisten, self.ordner)
        alle: list[dict[str, Any]] = []
        for datum in tage[-6:]:
            alle += await self.hass.async_add_executor_job(speicher.tag_lesen, self.ordner, datum)
        alle.sort(key=lambda e: e.get("erstellt") or e.get("ende") or "")
        self.letzte = alle[-1] if alle else None
        nacht = [e for e in alle if e.get("art") == "nacht"]
        tag = [e for e in alle if e.get("art") == "tag"]
        self.morgen = {"nacht": nacht[-1] if nacht else None, "tag": tag[-1] if tag else None}
        wach = logik.zeit(((self.schlaf or {}).get("letzte_nacht") or {}).get("wach"))
        if wach is None:
            heute0 = dt_util.start_of_local_day()
            wach = heute0
        heute = [e for e in alle if e.get("art") not in ("nacht", "tag") and (logik.zeit(e.get("beginn")) or wach) >= wach]
        heute.sort(key=lambda e: e.get("beginn") or "")
        self.heute = heute
        # Neueste zuerst nach Beginn; der Tagesbericht steht damit am Ende seines Tages
        self.verlauf = sorted(alle, key=lambda e: (e.get("beginn") or "", e.get("art") != "tag"), reverse=True)[:VERLAUF_ANZAHL]
        async_dispatcher_send(self.hass, SIGNAL_NEU)

    def _status(self, zustand: str, **attr: Any) -> None:
        self.status = {**self.status, "zustand": zustand, **attr}
        async_dispatcher_send(self.hass, SIGNAL_LIVE)
