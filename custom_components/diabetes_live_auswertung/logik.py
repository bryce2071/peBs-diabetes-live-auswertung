"""Rechenkern der Diabetes-Live-Auswertung – ohne Home Assistant, damit er sich testen lässt.

Eingang:
- Einträge aus dem Dienst ``yourloops.daten`` (Zeiten in UTC): ``cbg`` (Glukose), ``bolus``, ``basal``,
  ``mahlzeit`` (eingegebene Mahlzeit mit Bolus), ``kh_extra`` (Hypo-/Extra-KH), ``alarm``, ``aktivitaet``,
  ``warmup`` (Sensorstart) und ``modus``.
- Verlauf eines Schlaf-Signals, z. B. der Ladezustand des Handys: Liste von (Zeit, Zustand).

``lauf()`` liefert die laufende Phase (live) und alle fertigen Auswertungen: Morgen, Mahlzeiten mit der Zeit
danach, Zeiten dazwischen, Abend, Nacht (mit dem Abend davor als möglicher Ursache) und den Tagesbericht für
gestern. Jede Auswertung hat Kennzahlen, eine Bewertung, erkannte Ursachen und Tipps.

Die Tipps betreffen nur das Verhalten (Eingabe, Timing, Hypo-Behandlung, Sensorwechsel …). Änderungen an Insulin
oder DBLG1-Einstellungen schlägt die Auswertung nie vor; solche Punkte erscheinen als Frage fürs Diabetesteam.
"""

from __future__ import annotations

import bisect
import datetime as dt
from statistics import mean, pstdev
from typing import Any
from zoneinfo import ZoneInfo

UTC = dt.UTC
MIN = dt.timedelta(minutes=1)

STANDARD: dict[str, Any] = {
    "unter": 70,  # Unterzucker (Stufe 1)
    "unter_schwer": 54,  # Unterzucker (Stufe 2)
    "ober": 180,  # obere Grenze des Zielbereichs
    "ober_schwer": 250,
    "zurueck": 140,  # nach einer Mahlzeit: wieder unter diesem Wert
    "zielwert": 100,  # Zielwert des DBLG1 (nur zur Anzeige)
    "bewertung_h": 4.0,  # Mahlzeit: in diesem Fenster wieder unter „zurueck“
    "mahlzeit_max_h": 4.0,  # Mahlzeit-Phase endet spätestens nach … Stunden (danach Zeit dazwischen)
    "aufstehen_werktags": "06:30",  # nur wenn das Schlaf-Signal nichts liefert
    "aufstehen_wochenende": "08:00",
    "schlafenszeit": "23:30",
    "spaetestens": "13:00",  # Morgenbericht spätestens um diese Zeit, auch wenn das Schlaf-Signal noch an ist
    "schlaf_quelle": "Handy am Ladegerät",  # Name des Schlaf-Signals im Text („erkannt über …“)
}

BEWERTUNGEN = {1: "gut", 2: "ok", 3: "auffällig", 4: "kritisch"}
SYMBOL = {1: "mdi:check-circle", 2: "mdi:check", 3: "mdi:alert", 4: "mdi:alert-octagon"}
FARBE = {1: "#2e7d32", 2: "#558b2f", 3: "#ef6c00", 4: "#c62828"}

ANZEIGE = ("name", "art", "bewertung", "note", "titel", "kurz", "markdown", "beginn", "ende", "erstellt", "datum")


def anzeige(e: dict[str, Any] | None, mit_markdown: bool = True) -> dict[str, Any] | None:
    """Was das Dashboard braucht; ``inhalt`` = Markdown ohne die Überschrift (für aufklappbare Einträge)."""
    if not e:
        return None
    x = {k: e.get(k) for k in ANZEIGE if mit_markdown or k != "markdown"}
    md = str(e.get("markdown") or "")
    x["inhalt"] = md.split("\n", 1)[1].lstrip("\n") if md.startswith("### ") and "\n" in md else md
    x["symbol"] = SYMBOL.get(e.get("note"), "mdi:help-circle")
    x["farbe"] = FARBE.get(e.get("note"), "#9e9e9e")
    if e.get("art") == "tag":
        kz = e.get("kennzahlen") or {}
        x.update({"im_ziel": kz.get("im_ziel"), "unter": kz.get("unter"), "mittel": kz.get("mittel"),
                  "ziele_erreicht": e.get("ziele_erreicht")})
    x["bild"] = _bild(e)
    return x


BILD_WERTE = ("im_ziel", "unter", "unter_schwer", "ueber", "ueber_schwer", "mittel", "min", "max", "min_unter", "min_ueber", "cv")
BILD_INSULIN = ("gesamt", "basal", "bolus_mahlzeit", "bolus_auto", "bolus_hand")
BILD_FELDER = ("tipps", "team", "hinweise", "hand_boli", "hypo_kh", "hypo_kh_anzahl", "kurve")
BILD_TAG = ("ziele", "ziele_erreicht", "hebel", "gmi", "gmi_vorher", "im_ziel_7_tage", "kh", "mahlzeiten")


def _bild(e: dict[str, Any]) -> dict[str, Any]:
    """Die Werte hinter dem Text, aus denen die Karte ihre Bildansicht zeichnet (Kurve, Kacheln, Farben, Icons).

    Entsteht beim Anzeigen aus der gespeicherten Auswertung – damit haben auch ältere Tage die Bildansicht.
    """
    kz, ins = e.get("kennzahlen") or {}, e.get("insulin") or {}
    b: dict[str, Any] = {
        "note": e.get("note"),
        "werte": {s: kz[s] for s in BILD_WERTE if kz.get(s) is not None},
        "insulin": {s: ins[s] for s in BILD_INSULIN if ins.get(s) is not None},
    }
    b.update({s: e[s] for s in BILD_FELDER if e.get(s)})
    if e.get("art") == "tag":
        b.update({s: e[s] for s in BILD_TAG if e.get(s) is not None})
        b["phasen"] = [{s: p.get(s) for s in ("name", "art", "beginn", "bewertung", "note")} for p in e.get("phasen") or []]
        return b
    tipps = e.get("tipps") or []
    b["gruende"] = [
        {"code": u["code"], "text": u["text"], **({"tipp": TIPPS[u["code"]]} if TIPPS.get(u["code"]) in tipps else {})}
        for u in e.get("ursachen") or [] if u.get("code") != "gut"
    ]
    for s in ("mahlzeit", "mahlzeit_info", "nacht"):
        if e.get(s):
            b[s] = e[s]
    return b

# Schlaf-Signal: Zustände, die „schläft / Handy am Ladegerät“ bzw. „wach“ bedeuten
SCHLAF_ZUSTAENDE = {"charging", "full", "not_charging", "on", "sleeping", "asleep", "schlaeft", "schläft"}
WACH_ZUSTAENDE = {"discharging", "off", "awake", "wach"}


# --------------------------------------------------------------------------------------------- Hilfen


def zeit(wert: Any) -> dt.datetime | None:
    if isinstance(wert, dt.datetime):
        return wert if wert.tzinfo else wert.replace(tzinfo=UTC)
    if not wert:
        return None
    try:
        t = dt.datetime.fromisoformat(str(wert).replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=UTC)


def iso(t: dt.datetime | None) -> str | None:
    return t.astimezone(UTC).isoformat(timespec="seconds") if t else None


def _zahl(wert: Any) -> float | None:
    try:
        return float(wert)
    except (TypeError, ValueError):
        return None


def z(wert: float | None, stellen: int = 1) -> str:
    """Zahl deutsch formatiert (Komma), ohne überflüssige Nachkommastellen."""
    if wert is None:
        return "–"
    if stellen == 0 or float(wert).is_integer():
        return f"{round(wert):d}" if stellen == 0 else f"{int(wert):d}"
    return f"{wert:.{stellen}f}".replace(".", ",")


def z1(wert: float | None) -> str:
    return "–" if wert is None else f"{wert:.1f}".replace(".", ",")


def dauer(minuten: float | None) -> str:
    if minuten is None:
        return "–"
    m = int(round(minuten))
    if m < 60:
        return f"{m} min"
    return f"{m // 60} h {m % 60:02d} min" if m % 60 else f"{m // 60} h"


def uhr(t: dt.datetime | None, tz: ZoneInfo) -> str:
    return t.astimezone(tz).strftime("%H:%M") if t else "–"


def _hhmm(text: str, standard: str) -> tuple[int, int]:
    try:
        h, m = str(text or standard).split(":")[:2]
        return max(0, min(23, int(h))), max(0, min(59, int(m)))
    except ValueError:
        h, m = standard.split(":")
        return int(h), int(m)


def _um(datum: dt.date, text: str, standard: str, tz: ZoneInfo) -> dt.datetime:
    h, m = _hhmm(text, standard)
    return dt.datetime(datum.year, datum.month, datum.day, h, m, tzinfo=tz)


def _mitternacht(datum: dt.date, tz: ZoneInfo) -> dt.datetime:
    return dt.datetime(datum.year, datum.month, datum.day, tzinfo=tz)


# --------------------------------------------------------------------------------------------- Daten


class Daten:
    """Einträge nach Art sortiert, mit Zeiten als datetime (Schlüssel ``_t``)."""

    def __init__(self, eintraege: list[dict[str, Any]]) -> None:
        self.cbg: list[tuple[dt.datetime, int]] = []
        self.arten: dict[str, list[dict[str, Any]]] = {}
        for e in eintraege or []:
            if not isinstance(e, dict):
                continue
            t = zeit(e.get("t"))
            if t is None:
                continue
            k = str(e.get("k") or "")
            if k == "cbg":
                v = _zahl(e.get("v"))
                if v is not None and 20 <= v <= 600:
                    self.cbg.append((t, int(round(v))))
                continue
            x = dict(e)
            x["_t"] = t
            if x.get("ende"):
                x["_ende"] = zeit(x["ende"])
            self.arten.setdefault(k, []).append(x)
        self.cbg.sort(key=lambda p: p[0])
        # doppelte Zeitpunkte entfernen
        einmal: list[tuple[dt.datetime, int]] = []
        for p in self.cbg:
            if not einmal or p[0] != einmal[-1][0]:
                einmal.append(p)
        self.cbg = einmal
        for liste in self.arten.values():
            liste.sort(key=lambda x: x["_t"])
        self.kurve = Kurve(self.cbg)

    def liste(self, art: str) -> list[dict[str, Any]]:
        return self.arten.get(art, [])

    def zwischen(self, art: str, a: dt.datetime, b: dt.datetime) -> list[dict[str, Any]]:
        return [x for x in self.liste(art) if a <= x["_t"] < b]


class Kurve:
    """Glukosekurve (5-Minuten-Werte) mit schnellem Zugriff auf Abschnitte."""

    def __init__(self, punkte: list[tuple[dt.datetime, int]]) -> None:
        self.p = punkte
        self.ts = [t for t, _ in punkte]

    def zwischen(self, a: dt.datetime, b: dt.datetime) -> list[tuple[dt.datetime, int]]:
        return self.p[bisect.bisect_left(self.ts, a) : bisect.bisect_left(self.ts, b)]

    def wert_bei(self, t: dt.datetime, toleranz_min: float = 10) -> int | None:
        i = bisect.bisect_left(self.ts, t)
        beste = None
        for j in (i - 1, i):
            if 0 <= j < len(self.p):
                abstand = abs((self.p[j][0] - t).total_seconds()) / 60
                if abstand <= toleranz_min and (beste is None or abstand < beste[0]):
                    beste = (abstand, self.p[j][1])
        return beste[1] if beste else None

    def steigung(self, t: dt.datetime, minuten: float = 20) -> float | None:
        """mg/dL pro Minute in den ``minuten`` vor ``t``."""
        pk = self.zwischen(t - dt.timedelta(minutes=minuten), t + dt.timedelta(minutes=2.5))
        if len(pk) < 2:
            return None
        spanne = (pk[-1][0] - pk[0][0]).total_seconds() / 60
        if spanne < 9:
            return None
        return (pk[-1][1] - pk[0][1]) / spanne

    def letzte(self) -> dt.datetime | None:
        return self.ts[-1] if self.ts else None

    def luecken(self, a: dt.datetime, b: dt.datetime, ab_min: float = 20) -> list[tuple[dt.datetime, dt.datetime]]:
        pk = self.zwischen(a - dt.timedelta(minutes=ab_min), b + dt.timedelta(minutes=ab_min))
        erg = []
        for (t1, _), (t2, _) in zip(pk, pk[1:], strict=False):
            if (t2 - t1).total_seconds() / 60 > ab_min and t2 > a and t1 < b:
                erg.append((t1, t2))
        return erg


def episoden(
    punkte: list[tuple[dt.datetime, int]], pruefen: Any, min_minuten: float = 15
) -> list[dict[str, Any]]:
    """Zusammenhängende Abschnitte, in denen ``pruefen(wert)`` gilt (Lücken bis 16 min überbrückt)."""
    roh: list[dict[str, Any]] = []
    akt: dict[str, Any] | None = None
    for t, v in punkte:
        if pruefen(v):
            if akt and (t - akt["ende"]).total_seconds() <= 16 * 60:
                akt["ende"] = t
                akt["werte"].append((t, v))
            else:
                if akt:
                    roh.append(akt)
                akt = {"beginn": t, "ende": t, "werte": [(t, v)]}
        elif akt:
            roh.append(akt)
            akt = None
    if akt:
        roh.append(akt)
    erg = []
    for e in roh:
        minuten = (e["ende"] - e["beginn"]).total_seconds() / 60 + 5
        if minuten >= min_minuten:
            tief = min(e["werte"], key=lambda p: p[1])
            hoch = max(e["werte"], key=lambda p: p[1])
            erg.append(
                {
                    "beginn": e["beginn"],
                    "ende": e["ende"],
                    "minuten": int(round(minuten)),
                    "min": tief[1],
                    "min_zeit": tief[0],
                    "max": hoch[1],
                    "max_zeit": hoch[0],
                }
            )
    return erg


# --------------------------------------------------------------------------------------------- Kennzahlen


def kennzahlen(d: Daten, a: dt.datetime, b: dt.datetime, k: dict[str, Any]) -> dict[str, Any]:
    pk = d.kurve.zwischen(a, b)
    erwartet = max(1.0, (b - a).total_seconds() / 300)
    erg: dict[str, Any] = {"werte": len(pk), "abdeckung": min(100, round(100 * len(pk) / erwartet))}
    if not pk:
        return erg
    v = [x for _, x in pk]
    n = len(v)
    m = mean(v)
    sd = pstdev(v) if n > 1 else 0.0

    def anteil(f: Any) -> float:
        return round(100 * sum(1 for x in v if f(x)) / n, 1)

    tief = min(pk, key=lambda p: p[1])
    hoch = max(pk, key=lambda p: p[1])
    u, us, o, os_ = k["unter"], k["unter_schwer"], k["ober"], k["ober_schwer"]
    erg.update(
        {
            "mittel": round(m),
            "sd": round(sd, 1),
            "cv": round(100 * sd / m, 1) if m else None,
            "min": tief[1],
            "min_zeit": tief[0],
            "max": hoch[1],
            "max_zeit": hoch[0],
            "start": v[0],
            "ende_wert": v[-1],
            "im_ziel": anteil(lambda x: u <= x <= o),
            "eng": anteil(lambda x: u <= x <= k["zurueck"]),
            "unter": anteil(lambda x: x < u),
            "unter_schwer": anteil(lambda x: x < us),
            "ueber": anteil(lambda x: x > o),
            "ueber_schwer": anteil(lambda x: x > os_),
            "min_unter": 5 * sum(1 for x in v if x < u),
            "min_ueber": 5 * sum(1 for x in v if x > o),
            "min_ueber_schwer": 5 * sum(1 for x in v if x > os_),
            "hypos": episoden(pk, lambda x: x < u),
            "hypos_schwer": episoden(pk, lambda x: x < us),
            "hypers": episoden(pk, lambda x: x > os_),
            "hoch_300_min": max([e["minuten"] for e in episoden(pk, lambda x: x > 300)] or [0]),
            "hoch_250_min": max([e["minuten"] for e in episoden(pk, lambda x: x > os_)] or [0]),
        }
    )
    return erg


def insulin(d: Daten, a: dt.datetime, b: dt.datetime) -> dict[str, Any]:
    basal = 0.0
    sicherheit = 0.0
    bl = d.liste("basal")
    for i, x in enumerate(bl):
        t1 = x["_t"]
        ms = _zahl(x.get("ms")) or 0
        t2 = t1 + dt.timedelta(milliseconds=ms)
        if i + 1 < len(bl):
            t2 = min(t2, bl[i + 1]["_t"])
        lo, hi = max(t1, a), min(t2, b)
        if hi <= lo:
            continue
        h = (hi - lo).total_seconds() / 3600
        basal += (_zahl(x.get("rate")) or 0) * h
        if str(x.get("art") or "") == "scheduled":
            sicherheit += h * 60
    auto = mahl = hand = 0.0
    hand_liste = []
    for x in d.zwischen("bolus", a, b):
        ie = _zahl(x.get("ie")) or 0
        if ie <= 0:
            continue
        if x.get("kh"):
            mahl += ie
        elif str(x.get("art")) == "manual":
            hand += ie
            hand_liste.append(x)
        else:
            auto += ie
    return {
        "basal": round(basal, 2),
        "bolus_mahlzeit": round(mahl, 2),
        "bolus_auto": round(auto, 2),
        "bolus_hand": round(hand, 2),
        "gesamt": round(basal + mahl + auto + hand, 2),
        "sicherheitsbasal_min": int(round(sicherheit)),
        "hand": hand_liste,
    }


def iob_bei(d: Daten, t: dt.datetime) -> float | None:
    """Aktives Insulin laut DBLG1 beim letzten Bolus vor ``t`` (höchstens 2 h alt)."""
    vorher = [
        x for x in d.liste("bolus")
        if x["_t"] <= t and x.get("iob") is not None and str(x.get("art")) != "manual" and (_zahl(x.get("iob")) or 0) > 0
    ]
    if not vorher or (t - vorher[-1]["_t"]) > dt.timedelta(hours=2):
        return None
    return _zahl(vorher[-1].get("iob"))


def hand_boli(d: Daten, a: dt.datetime, b: dt.datetime) -> list[dict[str, Any]]:
    """Boli von Hand am Handheld (im DBLG1-Verlauf „Benutzer“, Korrektur) mit dem Verlauf danach."""
    erg = []
    for x in d.zwischen("bolus", a, b):
        ie = _zahl(x.get("ie")) or 0
        if ie <= 0 or x.get("kh") or str(x.get("art")) != "manual":
            continue
        t = x["_t"]
        nach = d.kurve.zwischen(t + dt.timedelta(minutes=5), t + dt.timedelta(hours=4))
        tief = min(nach, key=lambda p: p[1]) if nach else None
        erg.append({
            "zeit": iso(t),
            "ie": round(ie, 2),
            "wert": d.kurve.wert_bei(t, 15),
            "aktiv": iob_bei(d, t),
            "nach_2h": d.kurve.wert_bei(t + dt.timedelta(hours=2), 10),
            "tiefster": tief[1] if tief else None,
            "tiefster_um": iso(tief[0]) if tief else None,
        })
    return erg


def hand_text(h: dict[str, Any], tz: ZoneInfo) -> str:
    """„3 IE um 14:15 bei 232 (aktiv laut DBLG1 15 IE) → nach 2 h 150, tiefster Wert danach 120“"""
    text = f"{z(h.get('ie'))} IE um {uhr(zeit(h.get('zeit')), tz)}"
    if h.get("wert") is not None:
        text += f" bei {h['wert']}"
    if h.get("aktiv"):
        text += f" (aktiv laut DBLG1 schon {z(h['aktiv'])} IE)"
    danach = []
    if h.get("nach_2h") is not None:
        danach.append(f"nach 2 h {h['nach_2h']}")
    if h.get("tiefster") is not None:
        if h["tiefster"] < 70:
            danach.append(f"Unterzucker bis {h['tiefster']} um {uhr(zeit(h.get('tiefster_um')), tz)}")
        else:
            danach.append(f"tiefster Wert danach {h['tiefster']}")
    return text + (" → " + ", ".join(danach) if danach else "")


def sensor_unterbrechungen(d: Daten, a: dt.datetime, b: dt.datetime) -> list[dict[str, Any]]:
    """Sensorwechsel (Aufwärmen) und Lücken über 30 Minuten im Abschnitt."""
    erg = []
    for w in d.zwischen("warmup", a - dt.timedelta(hours=2), b):
        ende = w.get("_ende") or w["_t"] + dt.timedelta(hours=2)
        if ende > a:
            erg.append({"beginn": w["_t"], "ende": ende, "art": "sensorwechsel"})
    for t1, t2 in d.kurve.luecken(a, b, 30):
        if not any(e["beginn"] - dt.timedelta(minutes=30) <= t1 <= e["ende"] for e in erg):
            erg.append({"beginn": t1, "ende": t2, "art": "luecke"})
    return erg


# --------------------------------------------------------------------------------------------- Mahlzeiten


def eingegebene_mahlzeiten(d: Daten, a: dt.datetime, b: dt.datetime) -> list[dict[str, Any]]:
    """Eingegebene Mahlzeiten; Eingaben innerhalb von 40 Minuten zählen als eine Mahlzeit."""
    erg: list[dict[str, Any]] = []
    for m in d.zwischen("mahlzeit", a, b):
        if erg and m["_t"] - erg[-1]["beginn"] <= dt.timedelta(minutes=40):
            erg[-1]["teile"].append(m)
            continue
        erg.append({"beginn": m["_t"], "teile": [m], "eingegeben": True})
    boli = {str(x.get("id") or ""): x for x in d.liste("bolus")}
    for m in erg:
        m["kh"] = round(sum(_zahl(x.get("kh")) or 0 for x in m["teile"]), 1)
        m["fett"] = any(bool(x.get("fett")) for x in m["teile"])
        empf = [_zahl(x.get("empf")) for x in m["teile"] if _zahl(x.get("empf")) is not None]
        m["empfohlen"] = round(sum(empf), 2) if empf else None
        gefunden: list[dict[str, Any]] = []
        for x in m["teile"]:
            for i in x.get("ids") or []:
                b_ = boli.get("bolus-" + str(i))
                if b_ is not None and b_ not in gefunden:
                    gefunden.append(b_)
        if not gefunden:  # ohne Verweis: Bolus mit KH kurz nach der Eingabe
            gefunden = [
                x
                for x in d.liste("bolus")
                if x.get("kh") and m["beginn"] - 5 * MIN <= x["_t"] <= m["teile"][-1]["_t"] + 15 * MIN
            ]
        bips = {x.get("bip") for x in gefunden if x.get("bip")}
        for x in d.liste("bolus"):
            if x.get("bip") in bips and x not in gefunden:
                gefunden.append(x)
        m["boli"] = sorted(gefunden, key=lambda x: x["_t"])
        m["bolus"] = round(sum(_zahl(x.get("ie")) or 0 for x in m["boli"]), 2)
        m["zweigeteilt"] = bool(bips)
        # Von Hand geändert (hybrid) oder unterbrochen: abgegeben weniger als vorgeschlagen
        erste = [x for x in m["boli"] if not x.get("teil") or str(x.get("teil")) in ("1", "0")]
        geaendert = [x for x in erste if str(x.get("art")) == "hybrid"]
        if m["empfohlen"] is not None and geaendert:
            abgegeben = sum(_zahl(x.get("ie")) or 0 for x in erste)
            if abgegeben < m["empfohlen"] - 0.4:
                m["reduziert"] = (round(abgegeben, 2), m["empfohlen"])
    return erg


def anstiege(d: Daten, a: dt.datetime, b: dt.datetime) -> list[dt.datetime]:
    """Beginn schneller Anstiege: mindestens 60 mg/dL in 40–50 Minuten, Startwert unter 220."""
    erg: list[dt.datetime] = []
    for t, v in d.kurve.zwischen(a, b):
        if v >= 220:
            continue
        spaeter = d.kurve.zwischen(t + dt.timedelta(minutes=40), t + dt.timedelta(minutes=50.5))
        if not spaeter or max(x for _, x in spaeter) - v < 60:
            continue
        if erg and t - erg[-1] < dt.timedelta(hours=3):
            continue
        erg.append(t)
    return erg


def nicht_eingegebene_mahlzeiten(
    d: Daten, a: dt.datetime, b: dt.datetime, eingegeben: list[dict[str, Any]], k: dict[str, Any]
) -> list[dict[str, Any]]:
    """Schnelle Anstiege ohne Eingabe, nicht nach Unterzucker/Hypo-KH und nicht nach einem Sensorwechsel."""
    erg = []
    unterzucker = [t for t, v in d.cbg if v < k["unter"]]
    for start in anstiege(d, a, b):
        if any(m["beginn"] - 45 * MIN <= start <= m["beginn"] + 150 * MIN for m in eingegeben):
            continue
        if any(x["_t"] - 45 * MIN <= start <= x["_t"] + 150 * MIN for x in d.liste("kh_extra")):
            continue
        g = d.kurve.wert_bei(start, 5)
        if g is not None and g < 80:
            continue
        i = bisect.bisect_right(unterzucker, start + 30 * MIN)
        if i > 0 and start - 150 * MIN <= unterzucker[i - 1]:
            continue
        if any(u["beginn"] - 10 * MIN <= start <= u["ende"] + 60 * MIN for u in sensor_unterbrechungen(d, start - 3 * dt.timedelta(hours=1), start + MIN)):
            continue
        erg.append({"beginn": start - 10 * MIN, "anstieg": start, "eingegeben": False, "kh": None, "boli": [], "bolus": 0.0})
    return erg


def _tageszeit(t: dt.datetime, tz: ZoneInfo) -> str:
    lt = t.astimezone(tz)
    h = lt.hour + lt.minute / 60
    if 5 <= h < 9:
        return "Morgen"
    if 9 <= h < 12:
        return "Vormittag"
    if 12 <= h < 14:
        return "Mittag"
    if 14 <= h < 17.5:
        return "Nachmittag"
    if 17.5 <= h < 23.5:
        return "Abend"
    return "Nacht"


def zeitraum_name(a: dt.datetime, b: dt.datetime, tz: ZoneInfo) -> str:
    erst, zuletzt = _tageszeit(a, tz), _tageszeit(b - MIN, tz)
    return erst if erst == zuletzt else f"{erst} bis {zuletzt}"


def mahlzeit_name(t: dt.datetime, wach: dt.datetime, schon: set[str], tz: ZoneInfo) -> str:
    lt = t.astimezone(tz)
    h = lt.hour + lt.minute / 60
    if "Frühstück" not in schon and (h < 11 or (h < 12.5 and t - wach <= dt.timedelta(hours=3))):
        return "Frühstück"
    if "Mittagessen" not in schon and 11 <= h < 15.5:
        return "Mittagessen"
    if "Abendessen" not in schon and 17 <= h < 22.5:
        return "Abendessen"
    if h >= 22.5 or h < 4:
        return "Spätmahlzeit"
    return "Zwischenmahlzeit"


# --------------------------------------------------------------------------------------------- Schlaf


def schlaf_zustand(zustand: Any) -> bool | None:
    s = str(zustand or "").strip().lower()
    if s in SCHLAF_ZUSTAENDE:
        return True
    if s in WACH_ZUSTAENDE:
        return False
    zahl = _zahl(s)
    if zahl is not None:  # z. B. Schlaf-Konfidenz 0–100
        return True if zahl >= 75 else (False if zahl < 50 else None)
    return None


def schlaf_intervalle(
    signal: list[tuple[dt.datetime, Any]], jetzt: dt.datetime, luecke_min: float = 15
) -> list[dict[str, Any]]:
    """Abschnitte „schläft / Handy lädt“; kurze Unterbrechungen (bis ``luecke_min``) werden überbrückt."""
    roh: list[list[Any]] = []
    akt: dt.datetime | None = None
    for t, s in sorted(signal or [], key=lambda x: x[0]):
        z_ = schlaf_zustand(s)
        if z_ is None:
            continue
        if z_ and akt is None:
            akt = t
        elif not z_ and akt is not None:
            roh.append([akt, t])
            akt = None
    if akt is not None:
        roh.append([akt, None])
    erg: list[list[Any]] = []
    for a, b in roh:
        if erg and erg[-1][1] is not None and (a - erg[-1][1]).total_seconds() / 60 <= luecke_min:
            erg[-1][1] = b
        else:
            erg.append([a, b])
    return [{"beginn": a, "ende": b, "offen": b is None, "bis": b or jetzt} for a, b in erg]


def nacht_finden(
    datum: dt.date,
    intervalle: list[dict[str, Any]],
    d: Daten,
    tz: ZoneInfo,
    k: dict[str, Any],
    jetzt: dt.datetime,
    signal_da: bool,
    fest: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """Die Nacht, die am Morgen von ``datum`` endet: Schlafbeginn (bett) und Aufstehen (wach).

    Mit Schlaf-Signal: längster Lade-/Schlafabschnitt, der zwischen 18 und 5 Uhr beginnt und mindestens 3 Stunden
    dauert (Schlafbeginn schon nach 30 Minuten bekannt). Aufstehen = Ende des Abschnitts (10 Minuten bestätigt)
    oder eine Mahlzeiteneingabe nach 4:30 Uhr. Ohne Signal: feste Zeiten aus den Optionen.

    ``fest``: die schon ausgewertete Nacht (bett, wach, quelle). Sie bleibt, wie sie war – auch wenn das
    Schlaf-Signal inzwischen anders aussieht (anderes Signal eingestellt, Lücke im Verlauf, später eingetroffene
    Daten). Sonst entstünden Nacht und Morgen ein zweites Mal mit anderen Zeiten.
    """
    if fest:
        f_bett, f_wach = zeit(fest.get("bett")), zeit(fest.get("wach"))
        if f_bett and f_wach and f_wach > f_bett:
            return {"bett": f_bett, "wach": f_wach, "quelle": fest.get("quelle") or "gespeichert",
                    "sicher": bool(fest.get("sicher", True))}
    signal_name = k.get("schlaf_quelle") or STANDARD["schlaf_quelle"]
    fenster_a = _mitternacht(datum, tz) - dt.timedelta(hours=6)  # 18 Uhr am Vortag
    fenster_b = _mitternacht(datum, tz) + dt.timedelta(hours=5)
    spaetestens = _um(datum, k.get("spaetestens"), STANDARD["spaetestens"], tz)
    wochenende = datum.weekday() >= 5
    feste_wach = _um(
        datum,
        k.get("aufstehen_wochenende" if wochenende else "aufstehen_werktags"),
        STANDARD["aufstehen_wochenende" if wochenende else "aufstehen_werktags"],
        tz,
    )
    kandidaten = []
    for iv in intervalle:
        if not (fenster_a <= iv["beginn"] < fenster_b):
            continue
        laenge = iv["bis"] - iv["beginn"]
        if iv["offen"] and laenge >= dt.timedelta(minutes=30):
            kandidaten.append(iv)
        elif not iv["offen"] and laenge >= dt.timedelta(hours=3):
            kandidaten.append(iv)
    morgens_ab = _mitternacht(datum, tz) + dt.timedelta(hours=4, minutes=30)
    if kandidaten:
        iv = max(kandidaten, key=lambda x: x["bis"] - x["beginn"])
        bett = iv["beginn"]
        # Noch etwas eingegeben, nachdem das Schlaf-Signal anging (vor 3 Uhr)? Dann später ins Bett.
        grenze = min(bett + dt.timedelta(hours=4), _mitternacht(datum, tz) + dt.timedelta(hours=3))
        spaeter = [m["_t"] for m in d.liste("mahlzeit") if bett < m["_t"] < grenze]
        spaeter += [x["_t"] for x in d.liste("bolus") if str(x.get("art")) == "manual" and bett < x["_t"] < grenze]
        if spaeter:
            bett = max(spaeter) + dt.timedelta(minutes=20)
        wach = None
        quelle = signal_name
        if not iv["offen"] and jetzt >= iv["ende"] + dt.timedelta(minutes=10):
            wach = iv["ende"]
        fruehstueck = [m["_t"] for m in d.liste("mahlzeit") if max(morgens_ab, bett) <= m["_t"] < (wach or jetzt)]
        if fruehstueck and fruehstueck[0] > bett + dt.timedelta(hours=2):
            wach = fruehstueck[0] if wach is None or fruehstueck[0] < wach else wach
            if wach == fruehstueck[0]:
                quelle = "erste Mahlzeiteneingabe"
        if wach is None and jetzt >= spaetestens:
            wach = spaetestens
            noch = "Handy lädt noch" if signal_name == STANDARD["schlaf_quelle"] else "Schlaf-Signal noch an"
            quelle = f"spätestens-Zeit ({noch})"
        if wach is not None and wach <= bett:
            wach = None
        return {"bett": bett, "wach": wach, "quelle": quelle, "sicher": True}
    # Ohne Lade-/Schlafabschnitt: feste Zeiten (oder erste Mahlzeit nach 4:30 Uhr)
    bett = _um(datum - dt.timedelta(days=1), k.get("schlafenszeit"), STANDARD["schlafenszeit"], tz)
    if bett.hour < 12:  # Schlafenszeit nach Mitternacht
        bett += dt.timedelta(days=1)
    if signal_da and jetzt < fenster_b:
        return None  # das Schlaf-Signal könnte noch angehen – feste Zeiten erst ab 5 Uhr
    if jetzt < bett + dt.timedelta(minutes=30):
        return None
    fruehstueck = [m["_t"] for m in d.liste("mahlzeit") if morgens_ab <= m["_t"] < feste_wach]
    wach = fruehstueck[0] if fruehstueck else feste_wach
    quelle = "erste Mahlzeiteneingabe" if fruehstueck else "feste Zeiten"
    if jetzt < wach:
        wach = None
    return {"bett": bett, "wach": wach, "quelle": quelle, "sicher": False}


# --------------------------------------------------------------------------------------------- Phasen


def tagesphasen(
    d: Daten,
    wach: dt.datetime,
    bett: dt.datetime | None,
    jetzt: dt.datetime,
    tz: ZoneInfo,
    k: dict[str, Any],
) -> list[dict[str, Any]]:
    """Phasen eines Wachtags: Morgen, Mahlzeiten (mit der Zeit danach), Zeiten dazwischen, Abend.

    Jede Phase hat ``beginn``/``ende`` (``ende`` None = läuft noch) und ``fertig_ab``: ab dann gilt sie als
    abgeschlossen (Daten liegen vor, eine Mahlzeit gleich danach wäre erkannt).
    """
    ende_tag = bett or jetzt
    eingeg = eingegebene_mahlzeiten(d, wach - 30 * MIN, ende_tag)
    alle = sorted(eingeg + nicht_eingegebene_mahlzeiten(d, wach, ende_tag, eingeg, k), key=lambda m: m["beginn"])
    max_h = dt.timedelta(hours=float(k.get("mahlzeit_max_h") or 5))
    phasen: list[dict[str, Any]] = []

    def phase(art: str, name: str, a: dt.datetime, b: dt.datetime | None, fertig_ab: dt.datetime | None, **x: Any) -> None:
        phasen.append({"art": art, "name": name, "beginn": a, "ende": b, "fertig_ab": fertig_ab, **x})

    if not alle:
        phase("tag", "Tag ohne Mahlzeit", wach, bett, bett)
        return phasen
    if alle[0]["beginn"] - wach >= 30 * MIN:
        phase("morgen", "Morgen", wach, alle[0]["beginn"], alle[0]["beginn"] if alle[0]["eingegeben"] else alle[0]["anstieg"] + 50 * MIN)
    schon: set[str] = set()
    for i, m in enumerate(alle):
        name = mahlzeit_name(m["beginn"], wach, schon, tz)
        schon.add(name)
        m["name"] = name
        naechste = alle[i + 1] if i + 1 < len(alle) else None
        grenze = m["beginn"] + max_h
        kandidaten = [(grenze, "zeit")]
        if naechste:
            kandidaten.append((naechste["beginn"], "naechste"))
        if bett:
            kandidaten.append((bett, "bett"))
        ende, grund = min(kandidaten, key=lambda x: x[0])
        if grund == "zeit" and naechste and naechste["beginn"] - ende < 45 * MIN:
            ende, grund = naechste["beginn"], "naechste"
        if grund == "zeit" and bett and not naechste and bett - ende < 45 * MIN:
            ende, grund = bett, "bett"
        if grund == "naechste":
            fertig = naechste["beginn"] if naechste["eingegeben"] else naechste["anstieg"] + 50 * MIN
        elif grund == "bett":
            fertig = bett
        else:
            fertig = ende + 30 * MIN  # eine Mahlzeit kurz vor dem Ende ist dann meist erkannt
        phase("mahlzeit", name, m["beginn"], ende if ende <= jetzt else None, fertig,
              mahlzeit=m, plan_ende=ende, endgrund=grund)
        rest_a = ende
        rest_b = naechste["beginn"] if naechste else bett
        if naechste and rest_b - rest_a >= 45 * MIN:
            zname = zeitraum_name(rest_a, rest_b, tz)
            fertig = naechste["beginn"] if naechste["eingegeben"] else naechste["anstieg"] + 50 * MIN
            phase("zwischen", zname, rest_a, rest_b, fertig)
        elif not naechste:
            if bett and bett - rest_a >= 45 * MIN:
                la = rest_a.astimezone(tz)
                phase("abend", "Abend" if la.hour >= 16 or la.hour < 4 else "Nachmittag und Abend", rest_a, bett, bett)
            elif not bett and jetzt > rest_a:
                la = rest_a.astimezone(tz)
                phase("abend", "Abend" if la.hour >= 16 or la.hour < 4 else "Nachmittag", rest_a, None, None)
    return phasen


# --------------------------------------------------------------------------------------------- Ursachen & Tipps

TIPPS: dict[str, str] = {
    "spaet_eingegeben": "Mahlzeit beim Hinsetzen oder kurz davor im DBLG1 eingeben – dann wirkt das Insulin rechtzeitig.",
    "nicht_eingegeben": "Auch Snacks und kleine Mahlzeiten eingeben. Ohne Eingabe kann der Loop erst nachträglich korrigieren.",
    "bolus_reduziert": "Den Mahlzeitenbolus des DBLG1 übernehmen. Ist danach Bewegung geplant, lieber Sport ankündigen.",
    "starker_anstieg": "KH-Menge prüfen (eher mehr als gedacht?) und fett- oder eiweißreiche Mahlzeiten als „fettreich“ eingeben.",
    "nachschlag": "Isst du in mehreren Portionen, alles möglichst gleich zu Beginn als eine Mahlzeit eingeben.",
    "hoch_gestartet": "Ist der Wert vor dem Essen schon hoch, die Mahlzeit eingeben und mit dem Essen etwas warten (Spritz-Ess-Abstand) – den passenden Abstand mit dem Team klären.",
    "korrektur_hypo": "Der Unterzucker folgte auf die Korrektur eines Hochs – am meisten hilft, das Hoch zu vermeiden. Fordert das DBLG1 KH an, sie gleich nehmen.",
    "hypo_nach_mahlzeit": "KH-Angabe prüfen (weniger gegessen als eingegeben?) und Bewegung nach dem Essen als Sport ankündigen.",
    "hand_bolus": "Ein Bolus von Hand kommt zu dem Insulin dazu, das das DBLG1 schon automatisch gibt. Vorher aufs aktive Insulin schauen – wann eine Korrektur von Hand sinnvoll ist, mit dem Diabetesteam klären.",
    "rebound": "Unterzucker dosiert behandeln: schnelle KH (Faustregel 15 g), 15 Minuten warten, erst dann nachlegen. Die genaue Menge mit dem Team festlegen.",
    "sensor": "Sensor in einer ruhigen Phase wechseln (z. B. vor dem Frühstück), nicht direkt nach einer Mahlzeit.",
    "loop_aus": "Prüfen, warum der Loop pausiert war (Verbindung zu Pumpe oder Sensor, Handset geladen?).",
    "lange_hoch": "Bei lange hohen Werten trotz Korrekturen Katheter und Insulin prüfen (Knick, Luft, alt?) und Ketone messen.",
    "spaet_gegessen": "Spätes Essen erschwert die Nacht. Wenn möglich früher essen – und immer eingeben.",
    "viel_iob_bett": "Mit viel aktivem Insulin ins Bett: vor dem Schlafen Wert und Trend kurz prüfen.",
    "kompression": "Den Sensor an einer Stelle tragen, auf der du nachts nicht liegst.",
    "sport": "Bewegung im DBLG1 als Sport ankündigen, am besten schon vorher.",
    "dawn": "Steigt der Wert regelmäßig in den frühen Morgenstunden ohne Essen, das Muster beim Team ansprechen.",
    "hypo_ohne_grund": "Bei Unterzuckern ohne erkennbaren Grund an Bewegung, Alkohol oder weniger Essen als eingegeben denken.",
    "sensor_neu": "Auffällige Werte bei einem frischen Sensor mit einer Blutzuckermessung gegenprüfen.",
}

TEAM_JE_MAHLZEIT = {"starker_anstieg", "hypo_nach_mahlzeit"}  # Wiederholung zählt je Mahlzeit, sonst insgesamt
TEAM: dict[str, str] = {
    "starker_anstieg": "Wiederholt starke Anstiege nach dem {name} trotz rechtzeitiger Eingabe: Mahlzeitfaktor fürs {name} ansprechen.",
    "korrektur_hypo": "Häufig Unterzucker nach automatischen Korrekturen eines Hochs: Aggressivität bei Hyperglykämie ansprechen.",
    "hypo_nach_mahlzeit": "Wiederholt Unterzucker nach dem {name}: Mahlzeitfaktor fürs {name} ansprechen.",
    "dawn": "Anstieg in den frühen Morgenstunden: ob das DBLG1 das abfangen kann.",
    "hand_bolus": "Wiederholt Unterzucker nach einem Bolus von Hand: besprechen, wann eine Korrektur von Hand sinnvoll ist.",
}


def _ursache(code: str, text: str, gewicht: int = 2, **x: Any) -> dict[str, Any]:
    return {"code": code, "text": text, "gewicht": gewicht, **x}


def _korrekturen(d: Daten, a: dt.datetime, b: dt.datetime, hand: bool = False) -> float:
    """Korrekturboli ohne Mahlzeit: automatisch vom DBLG1 oder (hand=True) von Hand am Handheld."""
    return round(
        sum(_zahl(x.get("ie")) or 0 for x in d.zwischen("bolus", a, b)
            if not x.get("kh") and (str(x.get("art")) == "manual") == hand), 2
    )


def _hypo_ursachen(d: Daten, hypo: dict[str, Any], tz: ZoneInfo, k: dict[str, Any]) -> list[dict[str, Any]]:
    """Warum kam es zu diesem Unterzucker? Schaut auf die 3 Stunden davor."""
    erg = []
    t = hypo["beginn"]
    vorher = d.kurve.zwischen(t - dt.timedelta(hours=3), t)
    hoch = max(vorher, key=lambda p: p[1]) if vorher else None
    hand = hand_boli(d, t - dt.timedelta(hours=6), t)
    if hand:
        h = hand[-1]
        vorher_text = f" bei {h['wert']}" if h.get("wert") is not None else ""
        if h.get("aktiv"):
            vorher_text += f", als laut DBLG1 schon {z(h['aktiv'])} IE aktiv waren"
        mehr = f" (insgesamt {len(hand)} Boli von Hand mit {z(sum(x['ie'] for x in hand))} IE)" if len(hand) > 1 else ""
        erg.append(_ursache("hand_bolus", f"Bolus von Hand: {z(h['ie'])} IE um {uhr(zeit(h['zeit']), tz)}{vorher_text}{mehr} – "
                                          f"danach Unterzucker um {uhr(t, tz)} (tiefster Wert {hypo['min']}).", 3))
    korr = _korrekturen(d, t - dt.timedelta(hours=3), t)
    iob = iob_bei(d, t)
    if hoch and hoch[1] > 200 and _korrekturen(d, hoch[0] - dt.timedelta(hours=1), t) >= 3:
        korr = _korrekturen(d, hoch[0] - dt.timedelta(hours=1), t)
        erg.append(_ursache("korrektur_hypo", f"Nach dem Hoch von {hoch[1]} um {uhr(hoch[0], tz)} korrigierte das DBLG1 "
                                              f"{z(korr)} IE, danach Unterzucker bis {hypo['min']}.", 3))
    elif korr >= 3 and (iob or 0) >= 5 and not hand:
        erg.append(_ursache("korrektur_hypo", f"In den 3 Stunden davor korrigierte das DBLG1 {z(korr)} IE (Werte bis "
                                              f"{hoch[1] if hoch else '?'}); beim Unterzucker waren noch {z(iob)} IE aktiv.", 2))
    neu = [u for u in sensor_unterbrechungen(d, t - dt.timedelta(hours=12), t)
           if u["art"] == "sensorwechsel" or (u["ende"] - u["beginn"]) >= dt.timedelta(minutes=60)]
    if neu:
        erg.append(_ursache("sensor_neu", f"Sensor seit {uhr(neu[-1]['ende'], tz)} neu oder unterbrochen – in den ersten "
                                          "Stunden sind Werte oft ungenau.", 1))
    sport = [x for x in d.liste("aktivitaet") if x["_t"] - dt.timedelta(hours=1) <= t <= (x.get("_ende") or x["_t"]) + dt.timedelta(hours=6)]
    if sport:
        erg.append(_ursache("sport", f"Sport um {uhr(sport[-1]['_t'], tz)} angekündigt – Bewegung senkt den Wert noch Stunden danach.", 1))
    # Kompressionstief: steiler Abfall und schnelle Erholung ohne Hypo-KH
    nachher = d.kurve.zwischen(t, t + dt.timedelta(minutes=45))
    s = d.kurve.steigung(t, 15)
    kh = [x for x in d.liste("kh_extra") if t - 10 * MIN <= x["_t"] <= t + 45 * MIN]
    if s is not None and s <= -2.0 and nachher and max(v for _, v in nachher) >= 90 and not kh and hypo["minuten"] <= 30:
        lt = t.astimezone(tz)
        if lt.hour < 7 or lt.hour >= 22:
            erg.append(_ursache("kompression", f"Steiler Abfall um {uhr(t, tz)} und schnelle Erholung ohne KH – "
                                               "typisch für Liegen auf dem Sensor (Kompressionstief), kein echter Unterzucker.", 2))
    return erg


def _hoch_ursachen(
    d: Daten, a: dt.datetime, b: dt.datetime, tz: ZoneInfo, k: dict[str, Any], kz: dict[str, Any], nicht_mahlzeit: bool
) -> list[dict[str, Any]]:
    """Ursachen für hohe Werte in einem Abschnitt ohne eigene Mahlzeit (oder zusätzlich zur Mahlzeit)."""
    erg = []
    for kh in d.zwischen("kh_extra", a - dt.timedelta(hours=1), b):
        danach = d.kurve.zwischen(kh["_t"], kh["_t"] + dt.timedelta(hours=3))
        if danach and max(v for _, v in danach) > 200:
            gesamt = sum(_zahl(x.get("kh")) or 0 for x in d.zwischen("kh_extra", kh["_t"] - 30 * MIN, kh["_t"] + 60 * MIN))
            spitze = max(danach, key=lambda p: p[1])
            erg.append(_ursache("rebound", f"Nach {z(gesamt, 0)} g Hypo-KH um {uhr(kh['_t'], tz)} stieg der Wert auf "
                                           f"{spitze[1]} ({uhr(spitze[0], tz)}).", 3 if spitze[1] > 250 else 2))
            break
    for u in sensor_unterbrechungen(d, a, b):
        minuten = (u["ende"] - u["beginn"]).total_seconds() / 60
        if u["art"] == "sensorwechsel":
            erg.append(_ursache("sensor", f"Sensorwechsel um {uhr(u['beginn'], tz)} – während des Aufwärmens "
                                          f"(rund {dauer(minuten)}) lief nur die Sicherheitsbasalrate.", 2))
        else:
            erg.append(_ursache("sensor", f"{dauer(minuten)} ohne Sensorwerte ab {uhr(u['beginn'], tz)} "
                                          "(Sensorwechsel oder Verbindung) – der Loop lief so lange auf Sicherheitsbasal.", 2))
    ins = insulin(d, a, b)
    if ins["sicherheitsbasal_min"] >= 30 and not any(x["code"] == "sensor" for x in erg):
        erg.append(_ursache("loop_aus", f"Loop lief {dauer(ins['sicherheitsbasal_min'])} nicht automatisch (Sicherheitsbasal).", 2))
    if kz.get("hoch_250_min", 0) >= 120:
        korr = _korrekturen(d, a, b) + _korrekturen(d, a, b, hand=True)
        erg.append(_ursache("lange_hoch", f"{dauer(kz['hoch_250_min'])} am Stück über 250 trotz {z(korr)} IE Korrektur.", 3))
    if nicht_mahlzeit:
        for m in nicht_eingegebene_mahlzeiten(d, a, b, eingegebene_mahlzeiten(d, a - dt.timedelta(hours=1), b + 60 * MIN), k):
            danach = d.kurve.zwischen(m["anstieg"], m["anstieg"] + dt.timedelta(hours=3))
            if danach:
                spitze = max(danach, key=lambda p: p[1])
                erg.append(_ursache("nicht_eingegeben", f"Anstieg ab {uhr(m['anstieg'], tz)} auf {spitze[1]} ohne "
                                                        "Mahlzeiteneingabe – vermutlich Essen ohne Eingabe.", 2))
    return erg


# --------------------------------------------------------------------------------------------- Bewertung


def _note_allgemein(kz: dict[str, Any], k: dict[str, Any], gut_ab: float = 85, ok_ab: float = 65) -> int:
    if not kz.get("werte"):
        return 0
    if kz["hypos_schwer"] or kz.get("hoch_300_min", 0) >= 60 or kz.get("hoch_250_min", 0) >= 120:
        return 4
    if kz["hypos"] or kz.get("hoch_250_min", 0) >= 30 or kz["im_ziel"] < ok_ab:
        return 3
    if kz["im_ziel"] < gut_ab or kz["min_unter"] > 0 or kz["max"] > k["ober_schwer"]:
        return 2
    return 1


def _mahlzeit_kennzahlen(d: Daten, m: dict[str, Any], ende: dt.datetime, k: dict[str, Any]) -> dict[str, Any]:
    t0 = m["beginn"]
    fenster = min(ende, t0 + dt.timedelta(hours=float(k.get("bewertung_h") or 4)))
    g0 = d.kurve.wert_bei(t0, 10)
    trend = d.kurve.steigung(t0, 20)
    pk = d.kurve.zwischen(t0, fenster)
    x: dict[str, Any] = {"start": g0, "trend": round(trend, 2) if trend is not None else None}
    if not pk:
        return x
    spitze = max(pk, key=lambda p: p[1])
    x.update({"spitze": spitze[1], "spitze_zeit": spitze[0], "spitze_nach_min": int((spitze[0] - t0).total_seconds() / 60)})
    if g0 is not None:
        x["anstieg"] = spitze[1] - g0
    grenze = k["zurueck"]
    zurueck = None
    if spitze[1] < grenze:
        zurueck = 0
    else:
        for t, v in d.kurve.zwischen(spitze[0], ende + MIN):
            if v < grenze:
                zurueck = int((t - t0).total_seconds() / 60)
                break
    x["zurueck_min"] = zurueck
    x["fenster_min"] = int((fenster - t0).total_seconds() / 60)
    x["wert_nach_fenster"] = d.kurve.wert_bei(fenster, 10)
    return x


def auswerten_phase(
    p: dict[str, Any], d: Daten, tz: ZoneInfo, k: dict[str, Any], historie: list[dict[str, Any]] | None = None
) -> dict[str, Any]:
    a, b = p["beginn"], p["ende"]
    kz = kennzahlen(d, a, b, k)
    ins = insulin(d, a, b)
    kh_extra = d.zwischen("kh_extra", a, b)
    ursachen: list[dict[str, Any]] = []
    mz: dict[str, Any] = {}
    note = _note_allgemein(kz, k)
    if p["art"] == "mahlzeit":
        m = p["mahlzeit"]
        mz = _mahlzeit_kennzahlen(d, m, b, k)
        spitze = mz.get("spitze")
        zurueck = mz.get("zurueck_min")
        fenster_voll = mz.get("fenster_min", 0) >= 0.95 * 60 * float(k.get("bewertung_h") or 4)
        if spitze is not None:
            if kz["hypos_schwer"] or kz.get("hoch_300_min", 0) >= 60:
                note = 4
            elif kz["hypos"] or spitze > k["ober_schwer"] or (zurueck is None and fenster_voll):
                note = 3
            elif spitze > k["ober"] or kz["min_unter"] > 0 or (zurueck is not None and zurueck > 180):
                note = 2
            else:
                note = 1
        if m["eingegeben"]:
            g0, trend = mz.get("start"), mz.get("trend")
            davor_gegessen = any(a - 90 * MIN <= x["_t"] < a - MIN for x in d.liste("mahlzeit") if x not in m["teile"])
            vorher = [] if davor_gegessen else d.kurve.zwischen(a - 45 * MIN, a + MIN)
            tief = min(vorher, key=lambda p_: p_[1]) if vorher else None
            schon_seit = None
            if tief and g0 is not None and g0 - tief[1] >= 25 and (a - tief[0]) >= 10 * MIN:
                if (g0 - tief[1]) / max(1.0, (a - tief[0]).total_seconds() / 60) >= 0.8:
                    schon_seit = tief[0]
            if schon_seit is not None:
                ursachen.append(_ursache("spaet_eingegeben", f"Der Wert stieg schon ab {uhr(schon_seit, tz)} von {tief[1]} auf {g0} – "
                                                             f"die Mahlzeit wurde erst {dauer((a - schon_seit).total_seconds() / 60)} "
                                                             "später eingegeben.", 3 if (spitze or 0) > k["ober"] else 1))
            elif not davor_gegessen and ((trend is not None and trend >= 1.5)
                                         or (g0 is not None and g0 > k["ober"] and trend is not None and trend > 0.5)):
                teile = []
                if g0 is not None:
                    teile.append(f"Wert {g0}")
                if trend is not None:
                    teile.append(f"+{z(trend)} mg/dL pro Minute")
                ursachen.append(_ursache("spaet_eingegeben", "Die Mahlzeit wurde erst eingegeben, als der Wert schon "
                                                             f"stieg ({', '.join(teile)}).", 3 if (spitze or 0) > k["ober"] else 1))
            if m.get("reduziert"):
                ab, empf = m["reduziert"]
                ursachen.append(_ursache("bolus_reduziert", f"Mahlzeitenbolus von Hand gekürzt: {z(ab)} statt {z(empf)} IE.",
                                         3 if (spitze or 0) > k["ober"] else 1))
            spaet = any(u["code"] == "spaet_eingegeben" for u in ursachen)
            if davor_gegessen and spitze is not None and spitze > k["ober"]:
                ursachen.append(_ursache("nachschlag", f"Die Mahlzeit kam kurz nach einer anderen – beide Anstiege addierten "
                                                       f"sich bis {spitze}.", 1))
            elif spitze is not None and spitze > k["ober"] and g0 is not None and g0 > k["ober"] and not spaet:
                ursachen.append(_ursache("hoch_gestartet", f"Die Mahlzeit begann schon bei {g0} – von dort aus reichte ein "
                                                           f"kleiner Anstieg bis {spitze}.", 2))
            elif (spitze is not None and spitze > k["ober_schwer"] and (mz.get("anstieg") or 0) >= 100 and not spaet):
                text = (f"Trotz rechtzeitiger Eingabe stieg der Wert um {mz.get('anstieg', '?')} auf {spitze} – "
                        f"mehr, als zu {z(m['kh'], 0)} g KH passt.")
                if m.get("fett"):
                    text += " Die Mahlzeit war als fettreich eingegeben."
                ursachen.append(_ursache("starker_anstieg", text, 2))
        else:
            ursachen.append(_ursache("nicht_eingegeben", f"Anstieg ab {uhr(m['anstieg'], tz)} von {mz.get('start', '?')} auf "
                                                         f"{spitze or '?'} ohne Mahlzeiteneingabe – vermutlich Essen ohne Eingabe.", 3))
        for h in kz.get("hypos", []):
            gruende = _hypo_ursachen(d, h, tz, k)
            nach = (h["beginn"] - a).total_seconds() / 60
            if gruende:
                ursachen.extend(gruende)
            elif nach < 45:
                ursachen.append(_ursache("hypo_ohne_grund", f"Schon zu Beginn der Mahlzeit unter {k['unter']} "
                                                            f"(tiefster Wert {h['min']}).", 2))
            else:
                ursachen.append(_ursache("hypo_nach_mahlzeit", f"Unterzucker {dauer(nach)} nach dem Essen "
                                                               f"(tiefster Wert {h['min']}).", 3))
        ursachen.extend(u for u in _hoch_ursachen(d, a, b, tz, k, kz, False) if u["code"] != "nicht_eingegeben")
    else:
        for h in kz.get("hypos", []):
            gruende = _hypo_ursachen(d, h, tz, k)
            ursachen.extend(gruende or [_ursache("hypo_ohne_grund", f"Unterzucker um {uhr(h['beginn'], tz)} "
                                                                     f"(tiefster Wert {h['min']}) ohne erkennbaren Grund.", 2)])
        ursachen.extend(_hoch_ursachen(d, a, b, tz, k, kz, True))
        if p["art"] == "abend":
            iob = iob_bei(d, b)
            g = d.kurve.wert_bei(b, 15)
            if iob is not None and iob >= 8:
                ursachen.append(_ursache("viel_iob_bett", f"Mit {z(iob)} IE aktivem Insulin ins Bett (Wert {g or '?'}).", 1))
    ursachen = _ohne_doppelte(ursachen)
    if note == 0:
        note = 2
    return _ergebnis(p, d, tz, k, kz, ins, note, ursachen, historie, mahlzeit=mz, kh_extra=kh_extra)


def auswerten_nacht(
    nacht: dict[str, Any], d: Daten, tz: ZoneInfo, k: dict[str, Any], historie: list[dict[str, Any]] | None = None
) -> dict[str, Any]:
    a, b = nacht["bett"], nacht["wach"]
    kz = kennzahlen(d, a, b, k)
    ins = insulin(d, a, b)
    vor_a = a - dt.timedelta(hours=4)
    vor = kennzahlen(d, vor_a, a, k)
    ursachen: list[dict[str, Any]] = []
    note = _note_allgemein(kz, k, gut_ab=90, ok_ab=70)
    # Der Abend davor
    letzte = eingegebene_mahlzeiten(d, a - dt.timedelta(hours=6), a + dt.timedelta(hours=1))
    spaet = [m for m in letzte if m["beginn"] >= a - dt.timedelta(hours=3)]
    if spaet and (kz.get("min_ueber_schwer", 0) >= 30 or kz.get("hypos")):
        m = spaet[-1]
        ursachen.append(_ursache("spaet_gegessen", f"Letzte Mahlzeit um {uhr(m['beginn'], tz)} ({z(m['kh'], 0)} g), "
                                                   f"{dauer((a - m['beginn']).total_seconds() / 60)} vor dem Schlafen.", 2))
    iob = iob_bei(d, a)
    g_bett = d.kurve.wert_bei(a, 15)
    if iob is not None and iob >= 8 and kz.get("hypos"):
        ursachen.append(_ursache("viel_iob_bett", f"Mit {z(iob)} IE aktivem Insulin ins Bett gegangen (Wert {g_bett or '?'}).", 2))
    for h in kz.get("hypos", []):
        ursachen.extend(_hypo_ursachen(d, h, tz, k) or [_ursache("hypo_ohne_grund", f"Unterzucker um {uhr(h['beginn'], tz)} "
                                                                                    f"(tiefster Wert {h['min']}).", 2)])
    ursachen.extend(_hoch_ursachen(d, vor_a, b, tz, k, kz, True))
    # Morgendlicher Anstieg ohne Essen
    morgen = d.kurve.zwischen(b - dt.timedelta(hours=3), b)
    if len(morgen) >= 24:
        tief = min(morgen[: len(morgen) // 2], key=lambda p: p[1])
        nachher = [v for t, v in morgen if t > tief[0]]
        if nachher and nachher[-1] - tief[1] >= 40 and not d.zwischen("kh_extra", b - dt.timedelta(hours=3), b) \
                and not d.zwischen("mahlzeit", b - dt.timedelta(hours=3), b):
            ursachen.append(_ursache("dawn", f"Anstieg von {tief[1]} auf {nachher[-1]} in den Stunden vor dem Aufstehen, ohne Essen.", 1))
    ursachen = _ohne_doppelte(ursachen)
    if note == 0:
        note = 2
    p = {"art": "nacht", "name": "Nacht", "beginn": a, "ende": b}
    extra = {
        "vorlauf": {"beginn": vor_a, "mittel": vor.get("mittel"), "max": vor.get("max"), "min": vor.get("min"),
                    "mahlzeiten": [{"zeit": iso(m["beginn"]), "kh": m["kh"]} for m in letzte],
                    "korrekturen": _korrekturen(d, vor_a, a), "hand": _korrekturen(d, vor_a, a, hand=True)},
        "bett_wert": g_bett,
        "iob_bett": iob,
        "wach_wert": d.kurve.wert_bei(b, 15),
        "quelle": nacht.get("quelle"),
        "schlaf_min": int((b - a).total_seconds() / 60),
    }
    return _ergebnis(p, d, tz, k, kz, ins, note, ursachen, historie, nacht=extra, kh_extra=d.zwischen("kh_extra", a, b))


def _ohne_doppelte(ursachen: list[dict[str, Any]]) -> list[dict[str, Any]]:
    gesehen = set()
    erg = []
    for u in sorted(ursachen, key=lambda x: -x["gewicht"]):
        schluessel = (u["code"], u["text"])
        if schluessel in gesehen:
            continue
        gesehen.add(schluessel)
        erg.append(u)
    return erg


def _wiederholt(historie: list[dict[str, Any]] | None, code: str, name: str) -> int:
    return sum(
        1 for h in (historie or [])
        if code in (h.get("codes") or []) and (code not in TEAM_JE_MAHLZEIT or h.get("name") == name)
    )


def _ergebnis(
    p: dict[str, Any],
    d: Daten,
    tz: ZoneInfo,
    k: dict[str, Any],
    kz: dict[str, Any],
    ins: dict[str, Any],
    note: int,
    ursachen: list[dict[str, Any]],
    historie: list[dict[str, Any]] | None,
    **extra: Any,
) -> dict[str, Any]:
    a, b = p["beginn"], p["ende"]
    tipps = []
    team = []
    for u in ursachen:
        t = TIPPS.get(u["code"])
        if t and t not in tipps:
            tipps.append(t)
        if u["code"] in TEAM and _wiederholt(historie, u["code"], p["name"]) >= 2:
            frage = TEAM[u["code"]].format(name=p["name"])
            if frage not in team:
                team.append(frage)
    hinweise = []
    if note == 1 and ursachen:
        hinweise = [u["text"] for u in ursachen]
        ursachen = []
    if note == 1 and not ursachen:
        lob = "Gut gelaufen"
        if p["art"] == "mahlzeit" and extra.get("mahlzeit", {}).get("spitze") is not None:
            mz = extra["mahlzeit"]
            lob += f" – Spitze {mz['spitze']}, " + ("im engen Bereich geblieben." if mz.get("zurueck_min") == 0
                                                   else f"nach {dauer(mz.get('zurueck_min'))} wieder unter {k['zurueck']}.")
        else:
            lob += f" – {z(kz.get('im_ziel'), 0)} % im Zielbereich."
        ursachen = [_ursache("gut", lob, 0)]
    kh_extra = extra.pop("kh_extra", [])
    erg = {
        "schluessel": f"{p['art']}-{iso(a)}",
        "art": p["art"],
        "name": p["name"],
        "beginn": iso(a),
        "ende": iso(b),
        "datum": a.astimezone(tz).date().isoformat(),
        "note": note,
        "bewertung": BEWERTUNGEN[note],
        "kennzahlen": _kz_kurz(kz),
        "insulin": {x: y for x, y in ins.items() if x != "hand"},
        "hand_boli": hand_boli(d, a, b),
        "hypo_kh": round(sum(_zahl(x.get("kh")) or 0 for x in kh_extra), 1),
        "hypo_kh_anzahl": len(kh_extra),
        "ursachen": [{"code": u["code"], "text": u["text"], "gewicht": u["gewicht"]} for u in ursachen],
        "codes": sorted({u["code"] for u in ursachen if u["code"] != "gut"}),
        "tipps": tipps[:3],
        "team": team,
        "hinweise": hinweise,
        "kurve": _kurve(d, a, b),
    }
    for schl, wert in extra.items():
        erg[schl] = _serialisierbar(wert)
    if p["art"] == "mahlzeit":
        m = p["mahlzeit"]
        erg["mahlzeit_info"] = {
            "eingegeben": m["eingegeben"],
            "kh": m.get("kh"),
            "bolus": m.get("bolus"),
            "empfohlen": m.get("empfohlen"),
            "fett": m.get("fett"),
            "zweigeteilt": m.get("zweigeteilt"),
            "endgrund": p.get("endgrund"),
        }
    erg["titel"] = titel(erg, tz, k)
    erg["kurz"] = kurztext(erg, tz, k)
    erg["markdown"] = markdown(erg, tz, k)
    return erg


def _serialisierbar(wert: Any) -> Any:
    if isinstance(wert, dt.datetime):
        return iso(wert)
    if isinstance(wert, dict):
        return {k: _serialisierbar(v) for k, v in wert.items() if not str(k).startswith("_")}
    if isinstance(wert, (list, tuple)):
        return [_serialisierbar(v) for v in wert]
    return wert


def _kz_kurz(kz: dict[str, Any]) -> dict[str, Any]:
    x = {k: v for k, v in kz.items() if k not in ("hypos", "hypos_schwer", "hypers")}
    x["hypos"] = [{"beginn": iso(h["beginn"]), "minuten": h["minuten"], "min": h["min"]} for h in kz.get("hypos", [])]
    x["hypers"] = [{"beginn": iso(h["beginn"]), "minuten": h["minuten"], "max": h["max"]} for h in kz.get("hypers", [])]
    x["schwere_hypos"] = len(kz.get("hypos_schwer", []))
    return _serialisierbar(x)


def _kurve(d: Daten, a: dt.datetime, b: dt.datetime, schritt_min: int = 15) -> list[list[Any]]:
    """Kurve in 15-Minuten-Schritten für kleine Diagramme: [Minuten ab Beginn, Wert]."""
    erg = []
    for t, v in d.kurve.zwischen(a, b):
        minuten = int((t - a).total_seconds() / 60)
        if not erg or minuten - erg[-1][0] >= schritt_min:
            erg.append([minuten, v])
    return erg


# --------------------------------------------------------------------------------------------- Texte


def titel(e: dict[str, Any], tz: ZoneInfo, k: dict[str, Any]) -> str:
    a = zeit(e["beginn"])
    kz = e["kennzahlen"]
    if e["art"] == "mahlzeit":
        mz = e.get("mahlzeit", {})
        info = e.get("mahlzeit_info", {})
        teile = [f"{e['name']} {uhr(a, tz)}"]
        teile.append(f"{z(info.get('kh'), 0)} g" if info.get("eingegeben") else "ohne Eingabe")
        if mz.get("spitze") is not None:
            teile.append(f"Spitze {mz['spitze']}")
        if mz.get("zurueck_min") == 0:
            teile.append(f"blieb unter {k['zurueck']}")
        elif mz.get("zurueck_min") is not None:
            teile.append(f"nach {dauer(mz['zurueck_min'])} unter {k['zurueck']}")
        elif mz.get("fenster_min"):
            teile.append(f"nach {dauer(mz['fenster_min'])} noch {mz.get('wert_nach_fenster') or '?'}")
        return " · ".join(teile)
    if e["art"] == "nacht":
        n = e.get("nacht", {})
        teile = [f"Nacht {uhr(a, tz)}–{uhr(zeit(e['ende']), tz)}", f"{z(kz.get('im_ziel'), 0)} % im Ziel"]
        if kz.get("hypos"):
            teile.append(f"{len(kz['hypos'])}× unter {k['unter']}")
        if n.get("wach_wert") is not None:
            teile.append(f"morgens {n['wach_wert']}")
        return " · ".join(teile)
    teile = [f"{e['name']} {uhr(a, tz)}–{uhr(zeit(e['ende']), tz)}", f"{z(kz.get('im_ziel'), 0)} % im Ziel"]
    if kz.get("hypos"):
        teile.append(f"{len(kz['hypos'])}× unter {k['unter']}")
    if kz.get("max") and kz["max"] > k["ober"]:
        teile.append(f"bis {kz['max']}")
    return " · ".join(teile)


def ok_grund(e: dict[str, Any], k: dict[str, Any]) -> str:
    """Warum eine Phase ohne besondere Ursache nicht „gut“ ist – in einem Satz."""
    kz = e.get("kennzahlen") or {}
    mz = e.get("mahlzeit") or {}
    if (kz.get("min_unter") or 0) > 0:
        return f"Kurz unter {k['unter']} (tiefster Wert {kz.get('min')})."
    if mz.get("spitze") is not None and mz["spitze"] > k["ober"]:
        return f"Spitze {mz['spitze']} – über {k['ober']}."
    if mz.get("zurueck_min") is not None and mz["zurueck_min"] > 180:
        return f"Erst nach {dauer(mz['zurueck_min'])} wieder unter {k['zurueck']}."
    if (kz.get("max") or 0) > k["ober_schwer"]:
        return f"Kurz über {k['ober_schwer']} (bis {kz.get('max')})."
    if kz.get("im_ziel") is not None and kz["im_ziel"] < 85:
        return f"{z(kz['im_ziel'], 0)} % im Zielbereich."
    return "Im Rahmen."


def kurztext(e: dict[str, Any], tz: ZoneInfo, k: dict[str, Any]) -> str:
    haupt = next((u for u in e["ursachen"] if u["code"] != "gut"), None)
    if haupt is None:
        return e["ursachen"][0]["text"] if e["ursachen"] else ok_grund(e, k)
    tipp = e["tipps"][0] if e["tipps"] else ""
    return (haupt["text"] + (" " + tipp if tipp else "")).strip()


def markdown(e: dict[str, Any], tz: ZoneInfo, k: dict[str, Any]) -> str:
    a, b = zeit(e["beginn"]), zeit(e["ende"])
    kz = e["kennzahlen"]
    ins = e.get("insulin", {})
    zeilen = [f"### <ha-icon icon=\"{SYMBOL[e['note']]}\"></ha-icon> {e['name']} · {uhr(a, tz)}–{uhr(b, tz)} · {e['bewertung']}"]
    if e["art"] == "mahlzeit":
        mz, info = e.get("mahlzeit", {}), e.get("mahlzeit_info", {})
        if info.get("eingegeben"):
            kopf = f"**{z(info.get('kh'), 0)} g KH eingegeben um {uhr(a, tz)}**, Mahlzeitenbolus {z(info.get('bolus'))} IE"
            if info.get("zweigeteilt"):
                kopf += " (zweigeteilt)"
        else:
            kopf = "**Mahlzeit ohne Eingabe erkannt** (schneller Anstieg)"
        zeilen.append(kopf)
        verlauf = []
        if mz.get("start") is not None:
            verlauf.append(f"Start {mz['start']}")
        if mz.get("spitze") is not None:
            verlauf.append(f"Spitze {mz['spitze']} nach {dauer(mz.get('spitze_nach_min'))}")
        if mz.get("zurueck_min") == 0:
            verlauf.append(f"immer unter {k['zurueck']}")
        elif mz.get("zurueck_min") is not None:
            verlauf.append(f"nach {dauer(mz['zurueck_min'])} wieder unter {k['zurueck']}")
        else:
            verlauf.append(f"nach {dauer(mz.get('fenster_min'))} noch {mz.get('wert_nach_fenster') or '?'}")
        zeilen.append(" → ".join(verlauf))
    elif e["art"] == "nacht":
        n = e.get("nacht", {})
        vor = n.get("vorlauf", {})
        zeilen.append(f"**Geschlafen {uhr(a, tz)}–{uhr(b, tz)}** ({dauer(n.get('schlaf_min'))}, erkannt über: {n.get('quelle')}) · "
                      f"ins Bett mit {n.get('bett_wert') or '?'}, aufgewacht mit {n.get('wach_wert') or '?'}")
        teile = []
        if vor.get("mahlzeiten"):
            m = vor["mahlzeiten"][-1]
            teile.append(f"letzte Mahlzeit {uhr(zeit(m['zeit']), tz)} ({z(m['kh'], 0)} g)")
        if vor.get("max") is not None:
            teile.append(f"Werte {vor.get('min')}–{vor.get('max')}")
        if vor.get("korrekturen"):
            teile.append(f"{z(vor['korrekturen'])} IE automatische Korrektur")
        if vor.get("hand"):
            teile.append(f"{z(vor['hand'])} IE Bolus von Hand")
        if n.get("iob_bett") is not None:
            teile.append(f"{z(n['iob_bett'])} IE aktiv beim Schlafengehen")
        if teile:
            zeilen.append("Die 4 Stunden davor: " + ", ".join(teile) + ".")
    hand = e.get("hand_boli") or []
    if len(hand) == 1:
        zeilen.append(f"**Bolus von Hand:** {hand_text(hand[0], tz)}")
    elif hand:
        zeilen.append(f"**Boli von Hand** ({len(hand)}×, zusammen {z(sum(h['ie'] for h in hand))} IE):")
        zeilen += [f"- {hand_text(h, tz)}" for h in hand]
    zeilen.append("")
    zeilen.append("| Im Ziel | Unter 70 | Über 180 | Spitze | Tiefster | Insulin |")
    zeilen.append("|:-:|:-:|:-:|:-:|:-:|:-:|")
    zeilen.append(f"| {z(kz.get('im_ziel'), 0)} % | {dauer(kz.get('min_unter'))} | {dauer(kz.get('min_ueber'))} | "
                  f"{kz.get('max', '–')} | {kz.get('min', '–')} | {z(ins.get('gesamt'))} IE |")
    if e.get("hypo_kh_anzahl"):
        zeilen.append(f"\nHypo-KH: {e['hypo_kh_anzahl']}× zusammen {z(e['hypo_kh'], 0)} g")
    gruende = [u for u in e["ursachen"] if u["code"] != "gut"]
    if gruende:
        zeilen.append("\n**Warum:**")
        zeilen += [f"- {u['text']}" for u in gruende]
    elif e["ursachen"]:
        zeilen.append("\n" + e["ursachen"][0]["text"])
    else:
        zeilen.append("\n" + ok_grund(e, k))
    if e.get("hinweise"):
        zeilen.append("\n**Hinweis:**")
        zeilen += [f"- {t}" for t in e["hinweise"]]
    if e["tipps"]:
        zeilen.append("\n**Besser machen:**" if gruende else "\n**Tipp:**")
        zeilen += [f"- {t}" for t in e["tipps"]]
    if e.get("team"):
        zeilen.append("\n**Fürs Diabetesteam:**")
        zeilen += [f"- {t}" for t in e["team"]]
    return "\n".join(zeilen)


# --------------------------------------------------------------------------------------------- Tagesbericht


def tagesbericht(
    datum: dt.date,
    d: Daten,
    tz: ZoneInfo,
    k: dict[str, Any],
    phasen: list[dict[str, Any]],
    gmi: float | None = None,
    gmi_vorher: float | None = None,
    tage_vorher: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    a = _mitternacht(datum, tz)
    b = _mitternacht(datum + dt.timedelta(days=1), tz)
    kz = kennzahlen(d, a, b, k)
    ins = insulin(d, a, b)
    mahl = eingegebene_mahlzeiten(d, a, b)
    kh_extra = d.zwischen("kh_extra", a, b)
    ziele = {
        "im_ziel": (kz.get("im_ziel", 0) > 70, f"{z(kz.get('im_ziel'), 0)} % im Zielbereich (Ziel über 70 %)"),
        "unter": (kz.get("unter", 0) < 4, f"{z(kz.get('unter'))} % unter 70 (Ziel unter 4 %)"),
        "unter_schwer": (kz.get("unter_schwer", 0) < 1, f"{z(kz.get('unter_schwer'))} % unter 54 (Ziel unter 1 %)"),
        "ueber_schwer": (kz.get("ueber_schwer", 0) < 5, f"{z(kz.get('ueber_schwer'))} % über 250 (Ziel unter 5 %)"),
        "cv": ((kz.get("cv") or 99) <= 36, f"Schwankung (CV) {z(kz.get('cv'))} % (Ziel höchstens 36 %)"),
    }
    erreicht = sum(1 for ok, _ in ziele.values() if ok)
    if not kz.get("werte"):
        note = 2
    elif kz.get("im_ziel", 0) < 50 or kz.get("unter", 0) >= 10 or kz.get("unter_schwer", 0) >= 3:
        note = 4
    elif (kz.get("im_ziel", 0) <= 70 or kz.get("unter", 0) >= 4 or kz.get("unter_schwer", 0) >= 1
          or kz.get("ueber_schwer", 0) >= 10):
        note = 3
    elif erreicht >= 5:
        note = 1
    else:
        note = 2
    # Ursachen des Tages: aus den Phasen, gewichtet mit der Zeit außerhalb des Ziels
    gewicht: dict[str, float] = {}
    beispiel: dict[str, str] = {}
    for p in phasen:
        kzp = p.get("kennzahlen") or {}
        ausserhalb = (kzp.get("min_ueber") or 0) + 3 * (kzp.get("min_unter") or 0)
        for c in p.get("codes") or []:
            gewicht[c] = gewicht.get(c, 0) + max(ausserhalb, 15)
            beispiel.setdefault(c, f"{p['name']}: " + next((u["text"] for u in p.get("ursachen", []) if u["code"] == c), ""))
    rangfolge = sorted(gewicht, key=lambda c: -gewicht[c])
    vergleich = None
    if tage_vorher:
        werte = [t["kennzahlen"].get("im_ziel") for t in tage_vorher if t.get("kennzahlen", {}).get("im_ziel") is not None]
        if werte:
            vergleich = round(mean(werte), 1)
    erg = {
        "schluessel": f"tag-{datum.isoformat()}",
        "art": "tag",
        "name": "Tagesbericht",
        "datum": datum.isoformat(),
        "beginn": iso(a),
        "ende": iso(b),
        "note": note,
        "bewertung": BEWERTUNGEN[note],
        "kennzahlen": _kz_kurz(kz),
        "insulin": {x: y for x, y in ins.items() if x != "hand"},
        "hand_boli": hand_boli(d, a, b),
        "kh": round(sum(m["kh"] for m in mahl), 1),
        "mahlzeiten": len(mahl),
        "hypo_kh": round(sum(_zahl(x.get("kh")) or 0 for x in kh_extra), 1),
        "hypo_kh_anzahl": len(kh_extra),
        "ziele": {c: {"ok": ok, "text": t} for c, (ok, t) in ziele.items()},
        "ziele_erreicht": erreicht,
        "phasen": [{"name": p["name"], "art": p["art"], "beginn": p["beginn"], "bewertung": p["bewertung"],
                    "note": p["note"], "titel": p.get("titel")} for p in phasen],
        "codes": rangfolge,
        "hebel": [{"code": c, "text": beispiel.get(c, ""), "tipp": TIPPS.get(c, "")} for c in rangfolge[:3]],
        "gmi": gmi,
        "gmi_vorher": gmi_vorher,
        "im_ziel_7_tage": vergleich,
        "kurve": _kurve(d, a, b, 30),
    }
    erg["ursachen"] = [{"code": h["code"], "text": h["text"], "gewicht": 2} for h in erg["hebel"]] or [
        {"code": "gut", "text": "Keine besonderen Auffälligkeiten.", "gewicht": 0}]
    erg["tipps"] = [h["tipp"] for h in erg["hebel"] if h["tipp"]][:3]
    erg["team"] = []
    erg["titel"] = (f"{a.strftime('%d.%m.')}: {z(kz.get('im_ziel'), 0)} % im Ziel · {z(kz.get('unter'))} % unter 70 · "
                    f"Ø {kz.get('mittel', '–')} · {erreicht} von 5 Zielen")
    erg["kurz"] = _tag_kurz(erg, k)
    erg["markdown"] = _tag_markdown(erg, tz, k)
    return erg


def _tag_kurz(e: dict[str, Any], k: dict[str, Any]) -> str:
    teile = [f"{e['ziele_erreicht']} von 5 Zielen erreicht."]
    if e["hebel"]:
        teile.append("Größter Hebel: " + e["hebel"][0]["tipp"])
    return " ".join(teile)


def _tag_markdown(e: dict[str, Any], tz: ZoneInfo, k: dict[str, Any]) -> str:
    kz = e["kennzahlen"]
    ins = e["insulin"]
    datum = dt.date.fromisoformat(e["datum"])
    zeilen = [f"### <ha-icon icon=\"{SYMBOL[e['note']]}\"></ha-icon> Tagesbericht {datum.strftime('%d.%m.%Y')} · {e['bewertung']}"]
    zeilen.append(f"**{z(kz.get('im_ziel'), 0)} % im Zielbereich**, Ø {kz.get('mittel', '–')} mg/dL, "
                  f"{e['ziele_erreicht']} von 5 Zielen erreicht" +
                  (f" (Schnitt der Tage davor: {z(e['im_ziel_7_tage'], 0)} % im Ziel)" if e.get("im_ziel_7_tage") is not None else "") + ".")
    zeilen.append("")
    zeilen += [f"- {'✓' if v['ok'] else '✗'} {v['text']}" for v in e["ziele"].values()]
    zeilen.append("")
    hand = e.get("hand_boli") or []
    zeilen.append(f"Insulin {z(ins.get('gesamt'))} IE: Basal {z(ins.get('basal'))} · Mahlzeiten {z(ins.get('bolus_mahlzeit'))} · "
                  f"automatische Korrekturen {z(ins.get('bolus_auto'))}" +
                  (f" · von Hand {z(ins.get('bolus_hand'))}" if ins.get("bolus_hand") else ""))
    zeilen.append(f"{e['mahlzeiten']} Mahlzeiten mit {z(e['kh'], 0)} g KH · " +
                  (f"Hypo-KH {e['hypo_kh_anzahl']}× ({z(e['hypo_kh'], 0)} g)" if e["hypo_kh_anzahl"] else "keine Hypo-KH"))
    if len(hand) == 1:
        zeilen.append(f"\n**Bolus von Hand:** {hand_text(hand[0], tz)}")
    elif hand:
        zeilen.append(f"\n**Boli von Hand** ({len(hand)}×, zusammen {z(sum(h['ie'] for h in hand))} IE):")
        zeilen += [f"- {hand_text(h, tz)}" for h in hand]
    if e.get("gmi") is not None:
        text = f"\n**GMI (geschätzter HbA1c aus 14 Tagen): {z1(e['gmi'])} %**"
        if e.get("gmi_vorher") is not None:
            diff = round(e["gmi"] - e["gmi_vorher"], 2)
            text += f" ({'+' if diff > 0 else ''}{z(diff, 2) if diff else '±0'} gegenüber dem Vortag)"
        zeilen.append(text + ". Der echte HbA1c ändert sich innerhalb eines Tages nicht messbar.")
    if e["phasen"]:
        zeilen.append("\n**Phasen:** " + " · ".join(f"{p['name']} {p['bewertung']}" for p in e["phasen"]))
    if e["hebel"]:
        zeilen.append("\n**Größte Hebel:**")
        for h in e["hebel"]:
            zeilen.append(f"- {h['text']}" + (f" → {h['tipp']}" if h["tipp"] else ""))
    return "\n".join(zeilen)


# --------------------------------------------------------------------------------------------- Live und Lauf


def live(
    d: Daten, phasen: list[dict[str, Any]], nacht: dict[str, Any] | None, jetzt: dt.datetime, tz: ZoneInfo, k: dict[str, Any]
) -> dict[str, Any]:
    letzte = d.kurve.letzte()
    wert = d.kurve.wert_bei(letzte, 1) if letzte else None
    trend = d.kurve.steigung(letzte, 15) if letzte else None
    erg: dict[str, Any] = {"glukose": wert, "glukose_zeit": iso(letzte), "trend": round(trend, 2) if trend is not None else None}
    if nacht and nacht.get("bett") and not nacht.get("wach") and nacht["bett"] <= jetzt:
        a = nacht["bett"]
        kz = kennzahlen(d, a, jetzt + MIN, k)
        erg.update({"phase": "Nacht", "art": "nacht", "seit": iso(a), "kennzahlen": _kz_kurz(kz)})
        erg["text"] = f"Schläft seit {uhr(a, tz)} · bisher {z(kz.get('im_ziel'), 0)} % im Ziel"
        return erg
    akt = next((p for p in reversed(phasen) if p["beginn"] <= jetzt and (p["ende"] is None or p["ende"] > jetzt)), None)
    if akt is None and phasen:
        akt = phasen[-1]
    if akt is None:
        erg.update({"phase": "Unbekannt", "art": None, "text": "Noch keine Phase erkannt."})
        return erg
    a = akt["beginn"]
    kz = kennzahlen(d, a, jetzt + MIN, k)
    erg.update({"phase": akt["name"], "art": akt["art"], "seit": iso(a), "kennzahlen": _kz_kurz(kz)})
    if akt["art"] == "mahlzeit":
        m = akt["mahlzeit"]
        mz = _mahlzeit_kennzahlen(d, m, jetzt, k)
        seit = (jetzt - a).total_seconds() / 60
        ziel_bis = a + dt.timedelta(hours=float(k.get("bewertung_h") or 4))
        teile = [f"{akt['name']} seit {dauer(seit)}" + ("" if m["eingegeben"] else " (ohne Eingabe erkannt)")]
        if mz.get("spitze") is not None:
            teile.append(f"Spitze bisher {mz['spitze']}")
        if wert is not None:
            if wert < k["zurueck"]:
                teile.append(f"jetzt {wert} – im engen Bereich")
            else:
                teile.append(f"jetzt {wert}, Ziel: bis {uhr(ziel_bis, tz)} unter {k['zurueck']}")
        erg["text"] = " · ".join(teile)
        erg["mahlzeit"] = _serialisierbar(mz)
    else:
        erg["text"] = f"{akt['name']} seit {uhr(a, tz)} · {z(kz.get('im_ziel'), 0)} % im Ziel" + (
            f" · jetzt {wert}" if wert is not None else "")
    return erg


def lauf(
    eintraege: list[dict[str, Any]],
    signal: list[tuple[dt.datetime, Any]] | None,
    jetzt: dt.datetime,
    zone: str,
    konfig: dict[str, Any] | None = None,
    gemeldet: set[str] | None = None,
    historie: list[dict[str, Any]] | None = None,
    gespeicherte_phasen: dict[str, list[dict[str, Any]]] | None = None,
    gmi: float | None = None,
    gmi_vorher: float | None = None,
    tage_vorher: list[dict[str, Any]] | None = None,
    feste_naechte: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Ein Durchlauf: laufende Phase und neue, fertige Auswertungen (noch nicht in ``gemeldet``).

    ``gespeicherte_phasen`` (Datum → Auswertungen) braucht der Tagesbericht für die Phasen von gestern.
    ``feste_naechte`` (Datum des Aufstehens → bett/wach/quelle) sind die schon ausgewerteten Nächte; sie werden
    nicht neu bestimmt. Nächte, die in diesem Lauf fertig wurden, stehen in ``naechte_neu`` zum Speichern.
    """
    k = {**STANDARD, **{x: y for x, y in (konfig or {}).items() if y not in (None, "")}}
    tz = ZoneInfo(zone)
    if gemeldet is None:
        gemeldet = set()
    fest = feste_naechte or {}
    d = Daten(eintraege)
    intervalle = schlaf_intervalle(signal or [], jetzt)
    signal_da = bool(signal)
    heute = jetzt.astimezone(tz).date()
    gestern = heute - dt.timedelta(days=1)
    morgen_datum = heute + dt.timedelta(days=1)
    nacht_heute = nacht_finden(heute, intervalle, d, tz, k, jetzt, signal_da, fest.get(heute.isoformat()))
    nacht_gestern = nacht_finden(gestern, intervalle, d, tz, k, jetzt, signal_da, fest.get(gestern.isoformat()))
    nacht_morgen = nacht_finden(morgen_datum, intervalle, d, tz, k, jetzt, signal_da, fest.get(morgen_datum.isoformat()))
    naechte_neu = {
        datum.isoformat(): {"bett": iso(n["bett"]), "wach": iso(n["wach"]), "quelle": n.get("quelle"),
                            "sicher": bool(n.get("sicher"))}
        for datum, n in ((gestern, nacht_gestern), (heute, nacht_heute))
        if n and n.get("wach") and n["wach"] <= jetzt and datum.isoformat() not in fest
    }
    neu: list[dict[str, Any]] = []
    alle_phasen: list[dict[str, Any]] = []

    def melden(e: dict[str, Any]) -> None:
        if e["schluessel"] not in gemeldet:
            neu.append(e)
            gemeldet.add(e["schluessel"])

    # Wachtag gestern (bis zum Schlafen heute Nacht) und heute (seit dem Aufstehen)
    tage = []
    if nacht_gestern and nacht_gestern.get("wach"):
        tage.append((nacht_gestern["wach"], nacht_heute["bett"] if nacht_heute else None))
    if nacht_heute and nacht_heute.get("wach"):
        tage.append((nacht_heute["wach"], nacht_morgen["bett"] if nacht_morgen and nacht_morgen.get("bett") and nacht_morgen["bett"] <= jetzt else None))
    for wach, bett in tage:
        if bett is not None and bett <= wach:
            continue
        phasen = tagesphasen(d, wach, bett, jetzt, tz, k)
        alle_phasen = phasen  # die jüngsten zählen für live
        for p in phasen:
            if p["ende"] is None or p["fertig_ab"] is None or jetzt < p["fertig_ab"]:
                continue
            if f"{p['art']}-{iso(p['beginn'])}" in gemeldet:
                continue
            if (p["ende"] - p["beginn"]) < dt.timedelta(minutes=30):
                continue
            letzte = d.kurve.letzte()
            if letzte is None or (letzte < p["ende"] - 10 * MIN and jetzt < p["ende"] + 60 * MIN):
                continue
            melden(auswerten_phase(p, d, tz, k, historie))
    # Morgenbericht: Nacht und gestern
    morgen: list[dict[str, Any]] = []
    if nacht_heute and nacht_heute.get("wach") and nacht_heute["wach"] <= jetzt:
        if f"nacht-{iso(nacht_heute['bett'])}" not in gemeldet:
            e = auswerten_nacht(nacht_heute, d, tz, k, historie)
            melden(e)
            morgen.append(e)
        if f"tag-{gestern.isoformat()}" not in gemeldet:
            phasen_gestern = [p for p in (gespeicherte_phasen or {}).get(gestern.isoformat(), []) if p.get("art") not in ("tag", "nacht")]
            phasen_gestern += [e for e in neu if e.get("datum") == gestern.isoformat() and e["art"] not in ("tag", "nacht")
                               and e["schluessel"] not in {p.get("schluessel") for p in phasen_gestern}]
            phasen_gestern.sort(key=lambda p: p.get("beginn") or "")
            e = tagesbericht(gestern, d, tz, k, phasen_gestern, gmi, gmi_vorher, tage_vorher)
            melden(e)
            morgen.append(e)
    schlaeft = next(
        (n for n in (nacht_morgen, nacht_heute) if n and n.get("bett") and n["bett"] <= jetzt and not n.get("wach")), None
    )
    jetzt_live = live(d, alle_phasen, schlaeft, jetzt, tz, k)
    schlaf = {
        "letzte_nacht": _serialisierbar(nacht_heute) if nacht_heute else None,
        "heute_nacht": _serialisierbar(nacht_morgen) if nacht_morgen else None,
    }
    return {"live": jetzt_live, "neu": neu, "morgenbericht": morgen, "schlaf": schlaf, "gemeldet": gemeldet,
            "naechte_neu": naechte_neu}
