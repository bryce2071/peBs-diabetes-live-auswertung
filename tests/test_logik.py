"""Rechenkern mit einem nachgebauten Tag: Phasen, Ursachen, Nacht, Tagesbericht, keine doppelten Meldungen."""

from __future__ import annotations

import datetime as dt
import importlib.util
from pathlib import Path
from zoneinfo import ZoneInfo

_PFAD = Path(__file__).resolve().parents[1] / "custom_components" / "diabetes_live_auswertung" / "logik.py"
_SPEC = importlib.util.spec_from_file_location("logik", _PFAD)
logik = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(logik)

TZ = ZoneInfo("Europe/Berlin")
UTC = dt.UTC


def _iso(t: dt.datetime) -> str:
    return t.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _kurve(t: dt.datetime) -> float:
    """Glukose eines erfundenen Tages (Ortszeit)."""
    lt = t.astimezone(TZ)
    h = lt.hour + lt.minute / 60
    wert = 120.0
    if 7.5 <= h < 10.5:  # Frühstück 7:30, rechtzeitig eingegeben: Spitze 175 nach 1 h
        x = h - 7.5
        wert = 120 + 55 * max(0.0, 1 - abs(x - 1) / 1.5)
    elif 12.5 <= h < 16:  # Mittagessen ohne Eingabe: Anstieg bis 265
        x = h - 12.5
        wert = 120 + 145 * max(0.0, 1 - abs(x - 1.3) / 1.8)
    elif 16 <= h < 17:  # Unterzucker nach der Korrektur
        wert = 62 if 16.1 <= h < 16.6 else 95
    elif 18.83 <= h < 21:  # Abendessen 19:20 eingegeben, Wert stieg schon ab 18:50 (gut 2 mg/dL pro Minute)
        x = h - 18.83
        wert = 120 + 120 * max(0.0, 1 - abs(x - 0.9) / 0.9)
    return wert


def _tag(start: dt.datetime, tage: int = 2) -> list[dict]:
    e = []
    t = start
    ende = start + dt.timedelta(days=tage)
    while t < ende:
        e.append({"k": "cbg", "t": _iso(t), "v": int(round(_kurve(t)))})
        e.append({"k": "basal", "t": _iso(t), "rate": 1.0, "ms": 300000, "art": "automated", "id": f"basal-{t.timestamp()}"})
        lt = t.astimezone(TZ)
        h = lt.hour + lt.minute / 60
        if 13.5 <= h <= 15.5 and lt.minute % 15 == 0:  # Korrekturen nach dem Hoch
            e.append({"k": "bolus", "t": _iso(t), "ie": 1.2, "art": "auto", "iob": 6.5, "id": f"bolus-k{t.timestamp()}"})
        t += dt.timedelta(minutes=5)
    for tag in range(tage):
        d0 = (start + dt.timedelta(days=tag)).astimezone(TZ).date()
        for (hh, mm, kh, empf, bid) in ((7, 30, 30, 6.0, "f"), (19, 20, 40, 9.0, "a")):
            t = dt.datetime(d0.year, d0.month, d0.day, hh, mm, tzinfo=TZ)
            bid = f"{bid}{tag}"
            e.append({"k": "mahlzeit", "t": _iso(t), "kh": kh, "empf": empf, "ids": [bid], "id": f"mahlzeit-{bid}"})
            e.append({"k": "bolus", "t": _iso(t + dt.timedelta(seconds=30)), "ie": empf, "art": "auto", "kh": kh,
                      "iob": 2.0, "id": f"bolus-{bid}"})
    e.sort(key=lambda x: x["t"])
    return e


def _signal(start: dt.datetime, tage: int = 3) -> list[tuple[dt.datetime, str]]:
    """Handy jede Nacht 23:30–6:30 am Ladegerät."""
    s = []
    for tag in range(-1, tage):
        d0 = (start + dt.timedelta(days=tag)).astimezone(TZ).date()
        an = dt.datetime(d0.year, d0.month, d0.day, 23, 30, tzinfo=TZ)
        ab = an + dt.timedelta(hours=7)
        s += [(an, "charging"), (an + dt.timedelta(hours=2), "full"), (ab, "discharging")]
    return s


def _laeufe(eintraege, signal, von, bis, schritt_min=15):
    gemeldet: set[str] = set()
    gespeichert: dict[str, list] = {}
    alle = []
    jetzt = von
    while jetzt <= bis:
        sichtbar = [x for x in eintraege if logik.zeit(x["t"]) <= jetzt]
        sig = [x for x in signal if x[0] <= jetzt]
        r = logik.lauf(sichtbar, sig, jetzt, "Europe/Berlin", {}, gemeldet, [], gespeichert, 6.9, 7.0, [])
        for e in r["neu"]:
            e["_um"] = jetzt
            alle.append(e)
            gespeichert.setdefault(e["datum"], []).append(e)
        jetzt += dt.timedelta(minutes=schritt_min)
    return alle, r


START = dt.datetime(2026, 11, 2, 0, 0, tzinfo=TZ)  # Montag


def test_phasen_ursachen_und_morgenbericht() -> None:
    eintraege = _tag(START - dt.timedelta(days=1), 3)
    alle, letzter = _laeufe(eintraege, _signal(START), START + dt.timedelta(hours=5), START + dt.timedelta(days=1, hours=8))
    schluessel = [e["schluessel"] for e in alle]
    assert len(schluessel) == len(set(schluessel)), "keine Auswertung doppelt"
    namen = [(e["art"], e["name"]) for e in alle]
    assert ("mahlzeit", "Frühstück") in namen
    assert ("mahlzeit", "Abendessen") in namen
    assert ("nacht", "Nacht") in namen
    assert ("tag", "Tagesbericht") in namen

    fruehstueck = next(e for e in alle if e["name"] == "Frühstück" and e["datum"] == "2026-11-02")
    assert fruehstueck["bewertung"] in ("gut", "ok")
    assert fruehstueck["mahlzeit"]["spitze"] <= 180
    assert fruehstueck["mahlzeit"]["zurueck_min"] is not None

    mittag = next(e for e in alle if e["art"] == "mahlzeit" and e["datum"] == "2026-11-02"
                  and "nicht_eingegeben" in e["codes"])
    assert mittag["mahlzeit_info"]["eingegeben"] is False
    assert mittag["note"] >= 3  # Spitze über 250

    unterzucker = [e for e in alle if e["datum"] == "2026-11-02" and e["kennzahlen"].get("hypos")]
    assert unterzucker and any("korrektur_hypo" in e["codes"] for e in unterzucker)

    abend = next(e for e in alle if e["name"] == "Abendessen" and e["datum"] == "2026-11-02")
    assert "spaet_eingegeben" in abend["codes"]
    assert any("eingeben" in t for t in abend["tipps"])

    nacht = next(e for e in alle if e["art"] == "nacht" and e["datum"] == "2026-11-02")
    assert nacht["nacht"]["quelle"] == "Handy am Ladegerät"
    assert nacht["nacht"]["schlaf_min"] == 7 * 60
    # Morgenbericht kommt nach dem Aufstehen (6:30 + 10 Minuten bestätigt)
    assert nacht["_um"].astimezone(TZ).strftime("%H:%M") in ("06:45", "07:00")

    tag = next(e for e in alle if e["art"] == "tag" and e["datum"] == "2026-11-02")
    assert tag["kennzahlen"]["werte"] >= 280
    assert set(tag["ziele"]) == {"im_ziel", "unter", "unter_schwer", "ueber_schwer", "cv"}
    assert tag["gmi"] == 6.9 and "GMI" in tag["markdown"]
    assert tag["phasen"], "Tagesbericht listet die Phasen von gestern"
    anzeige = logik.anzeige(tag, mit_markdown=False)  # so holt die Karte die Liste der Tage
    assert anzeige["im_ziel"] == tag["kennzahlen"]["im_ziel"] and anzeige["ziele_erreicht"] == tag["ziele_erreicht"]
    assert "markdown" not in anzeige and anzeige["inhalt"].startswith("**") and anzeige["datum"] == "2026-11-02"

    bild = anzeige["bild"]  # Werte für die Bildansicht der Karte
    assert bild["kurve"] and bild["ziele"] and len(bild["phasen"]) == len(tag["phasen"])
    grund = next(g for g in logik.anzeige(mittag)["bild"]["gruende"] if g["code"] == "nicht_eingegeben")
    assert grund["text"] and grund["tipp"] == logik.TIPPS["nicht_eingegeben"]
    assert logik.anzeige(nacht)["bild"]["nacht"]["schlaf_min"] == 7 * 60

    for e in alle:
        assert e["titel"] and e["markdown"].startswith("### ")
        assert e["bewertung"] in ("gut", "ok", "auffällig", "kritisch")
    assert letzter["live"]["phase"]


def test_nachts_live_schlaf_und_keine_doppelten_bei_wiederholung() -> None:
    eintraege = _tag(START - dt.timedelta(days=1), 3)
    signal = _signal(START)
    nachts = START + dt.timedelta(hours=27)  # Dienstag 3:00 – schläft
    gemeldet: set[str] = set()
    r1 = logik.lauf([x for x in eintraege if logik.zeit(x["t"]) <= nachts], [s for s in signal if s[0] <= nachts],
                    nachts, "Europe/Berlin", {}, gemeldet, [], {}, None, None, [])
    assert r1["live"]["art"] == "nacht"
    assert r1["live"]["text"].startswith("Schläft seit 23:30")
    r2 = logik.lauf([x for x in eintraege if logik.zeit(x["t"]) <= nachts], [s for s in signal if s[0] <= nachts],
                    nachts, "Europe/Berlin", {}, gemeldet, [], {}, None, None, [])
    assert r2["neu"] == []  # beim zweiten Lauf nichts Neues


def test_ohne_schlaf_signal_feste_zeiten() -> None:
    eintraege = _tag(START - dt.timedelta(days=1), 3)
    alle, _ = _laeufe(eintraege, [], START + dt.timedelta(hours=5), START + dt.timedelta(days=1, hours=9))
    nacht = next(e for e in alle if e["art"] == "nacht" and e["datum"] == "2026-11-02")
    assert nacht["nacht"]["quelle"] in ("feste Zeiten", "erste Mahlzeiteneingabe")
    assert logik.zeit(nacht["beginn"]).astimezone(TZ).strftime("%H:%M") == "23:30"


def test_schlaf_signal_zustaende() -> None:
    assert logik.schlaf_zustand("charging") is True
    assert logik.schlaf_zustand("not_charging") is True
    assert logik.schlaf_zustand("discharging") is False
    assert logik.schlaf_zustand("unavailable") is None
    assert logik.schlaf_zustand("90") is True and logik.schlaf_zustand("10") is False
    t = dt.datetime(2026, 11, 2, 0, 0, tzinfo=TZ)
    iv = logik.schlaf_intervalle(
        [(t, "charging"), (t + dt.timedelta(hours=4), "discharging"), (t + dt.timedelta(hours=4, minutes=5), "charging"),
         (t + dt.timedelta(hours=6), "discharging")],
        t + dt.timedelta(hours=8),
    )
    assert len(iv) == 1 and iv[0]["ende"] == t + dt.timedelta(hours=6)  # kurze Unterbrechung überbrückt


def test_bolus_von_hand_und_einheiten() -> None:
    """Ein Bolus von Hand am Handheld (DBLG1-Verlauf: Benutzer, Korrektur) steht in Phase und Tagesbericht."""
    import re

    eintraege = _tag(START - dt.timedelta(days=1), 3)
    um = dt.datetime(2026, 11, 2, 14, 15, tzinfo=TZ)
    eintraege.append({"k": "bolus", "t": _iso(um), "ie": 3.0, "art": "manual", "id": "bolus-hand"})
    eintraege.sort(key=lambda x: x["t"])
    alle, _ = _laeufe(eintraege, _signal(START), START + dt.timedelta(hours=5), START + dt.timedelta(days=1, hours=8))

    mit_hand = [e for e in alle if e.get("hand_boli")]
    assert len(mit_hand) == 2  # die Phase mit dem Bolus und der Tagesbericht
    phase = next(e for e in mit_hand if e["art"] != "tag")
    h = phase["hand_boli"][0]
    assert h["ie"] == 3.0 and logik.zeit(h["zeit"]) == um
    assert h["wert"] is not None and h["tiefster"] is not None
    assert "**Bolus von Hand:** 3 IE um 14:15 bei " in phase["markdown"]
    assert phase["insulin"]["bolus_hand"] == 3.0

    # der Unterzucker danach wird dem Bolus von Hand zugeordnet
    unterzucker = [e for e in alle if e["datum"] == "2026-11-02" and e["kennzahlen"].get("hypos")]
    assert any("hand_bolus" in e["codes"] for e in unterzucker)

    tag = next(e for e in alle if e["art"] == "tag" and e["datum"] == "2026-11-02")
    assert "· von Hand 3" in tag["markdown"] and "**Bolus von Hand:** 3 IE um 14:15" in tag["markdown"]

    # Insulin immer als IE, nie als E
    for e in alle:
        assert not re.search(r"\d E\b", e["markdown"]), e["markdown"]


def test_ausgewertete_nacht_bleibt_bei_signalwechsel() -> None:
    """Nach dem Morgenbericht ein anderes Schlaf-Signal ohne Verlauf: keine zweite Nacht, kein zweiter Morgen."""
    eintraege = _tag(START - dt.timedelta(days=1), 3)
    an = dt.datetime(2026, 11, 2, 0, 40, tzinfo=TZ)
    ab = dt.datetime(2026, 11, 2, 6, 10, tzinfo=TZ)
    lade = [(an, "charging"), (ab, "discharging")]
    wechsel = dt.datetime(2026, 11, 2, 9, 0, tzinfo=TZ)

    def laeufe(mit_festen: bool) -> list[dict]:
        gemeldet: set[str] = set()
        gespeichert: dict[str, list] = {}
        naechte: dict[str, dict] = {}
        alle = []
        jetzt = dt.datetime(2026, 11, 2, 5, 0, tzinfo=TZ)
        while jetzt <= dt.datetime(2026, 11, 2, 12, 0, tzinfo=TZ):
            sichtbar = [x for x in eintraege if logik.zeit(x["t"]) <= jetzt]
            # bis 9 Uhr der Ladezustand, danach ein neuer Schalter ohne Verlauf (aus)
            sig = [s for s in lade if s[0] <= jetzt] if jetzt < wechsel else [(wechsel, "off")]
            r = logik.lauf(sichtbar, sig, jetzt, "Europe/Berlin", {}, gemeldet, [], gespeichert, None, None, [],
                           naechte if mit_festen else None)
            if mit_festen:
                naechte.update(r["naechte_neu"])
            for e in r["neu"]:
                alle.append(e)
                gespeichert.setdefault(e["datum"], []).append(e)
            jetzt += dt.timedelta(minutes=15)
        return alle

    ohne = laeufe(False)
    assert len([e for e in ohne if e["art"] == "morgen"]) == 2, "ohne feste Nächte entsteht der Morgen doppelt"

    alle = laeufe(True)
    naechte = [e for e in alle if e["art"] == "nacht"]
    morgen = [e for e in alle if e["art"] == "morgen"]
    assert len(naechte) == 1 and len(morgen) == 1
    assert logik.zeit(naechte[0]["beginn"]) == an and logik.zeit(naechte[0]["ende"]) == ab
    assert logik.zeit(morgen[0]["beginn"]) == ab


def test_schlaf_quelle_im_text() -> None:
    """Mit einem Schalter als Schlaf-Signal (z. B. Sleep as Android) steht dessen Name bei „erkannt über“."""
    eintraege = _tag(START - dt.timedelta(days=1), 3)
    schalter = [(t, "on" if s in ("charging", "full") else "off") for t, s in _signal(START)]
    konfig = {"schlaf_quelle": "Schlaf-Signal Sleep as Android"}
    jetzt = START + dt.timedelta(hours=8)  # Montag 8:00, aufgestanden um 6:30
    r = logik.lauf([x for x in eintraege if logik.zeit(x["t"]) <= jetzt], [s for s in schalter if s[0] <= jetzt], jetzt,
                   "Europe/Berlin", konfig, set(), [], {}, None, None, [])
    nacht = next(e for e in r["neu"] if e["art"] == "nacht")
    assert nacht["nacht"]["quelle"] == "Schlaf-Signal Sleep as Android"
    assert "erkannt über: Schlaf-Signal Sleep as Android" in nacht["markdown"]
    assert r["naechte_neu"]["2026-11-02"]["quelle"] == "Schlaf-Signal Sleep as Android"

    # Tracking morgens nicht gestoppt und kein Frühstück eingegeben: spätestens-Zeit, ohne „Handy lädt“
    ohne_fruehstueck = [x for x in eintraege if not (x["k"] == "mahlzeit" and x["t"].startswith("2026-11-02T06:30"))]
    immer_an = [(dt.datetime(2026, 11, 1, 23, 30, tzinfo=TZ), "on")]
    jetzt = dt.datetime(2026, 11, 2, 13, 5, tzinfo=TZ)
    r = logik.lauf([x for x in ohne_fruehstueck if logik.zeit(x["t"]) <= jetzt], immer_an, jetzt, "Europe/Berlin",
                   konfig, set(), [], {}, None, None, [])
    nacht = next(e for e in r["neu"] if e["art"] == "nacht")
    assert nacht["nacht"]["quelle"] == "spätestens-Zeit (Schlaf-Signal noch an)"
