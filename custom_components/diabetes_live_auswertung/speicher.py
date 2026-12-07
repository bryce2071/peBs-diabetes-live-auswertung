"""Dateien unter <config>/diabetes_live_auswertung/ – blockierend, läuft im Executor.

- ``zustand.json``: gemeldete Auswertungen, kurze Historie (für wiederkehrende Muster), GMI je Tag.
- ``auswertungen/JJJJ-MM-TT.json``: alle Auswertungen eines Tages, vollständig (Kennzahlen, Texte, Kurve).

Dateien werden atomar geschrieben (erst .tmp, dann umbenannt) und sind nur für Home Assistant lesbar.
"""

from __future__ import annotations

import json
import os
from typing import Any


def lesen(ordner: str, name: str, standard: Any) -> Any:
    try:
        with open(os.path.join(ordner, name), encoding="utf-8") as datei:
            return json.load(datei)
    except Exception:  # noqa: BLE001 – fehlt oder kaputt: Standard
        return standard


def schreiben(ordner: str, name: str, daten: Any) -> None:
    pfad = os.path.join(ordner, name)
    os.makedirs(os.path.dirname(pfad), exist_ok=True)
    tmp = pfad + ".tmp"
    with open(tmp, "w", encoding="utf-8") as datei:
        json.dump(daten, datei, ensure_ascii=False, separators=(",", ":"))
    os.chmod(tmp, 0o600)
    os.replace(tmp, pfad)


def tag_pfad(ordner: str, datum: str) -> str:
    return os.path.join(ordner, "auswertungen", datum + ".json")


def tag_lesen(ordner: str, datum: str) -> list[dict[str, Any]]:
    daten = lesen(ordner, os.path.join("auswertungen", datum + ".json"), [])
    return daten if isinstance(daten, list) else []


def tag_ergaenzen(ordner: str, datum: str, neu: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Auswertungen eines Tages ergänzen (gleicher Schlüssel = ersetzen), nach Beginn sortiert."""
    alle = {e.get("schluessel"): e for e in tag_lesen(ordner, datum)}
    for e in neu:
        alle[e.get("schluessel")] = e
    liste = sorted(alle.values(), key=lambda e: (e.get("beginn") or "", e.get("art") == "tag"))
    schreiben(ordner, os.path.join("auswertungen", datum + ".json"), liste)
    return liste


def tag_entfernen(ordner: str, datum: str, schluessel: set[str]) -> int:
    """Auswertungen mit diesen Schlüsseln aus einem Tag löschen; liefert, wie viele es waren."""
    vorher = tag_lesen(ordner, datum)
    liste = [e for e in vorher if e.get("schluessel") not in schluessel]
    if len(liste) != len(vorher):
        schreiben(ordner, os.path.join("auswertungen", datum + ".json"), liste)
    return len(vorher) - len(liste)


def tag_leeren(ordner: str, datum: str) -> None:
    try:
        os.remove(os.path.join(ordner, "auswertungen", datum + ".json"))
    except FileNotFoundError:
        pass


def tage_auflisten(ordner: str) -> list[str]:
    try:
        return sorted(n[:-5] for n in os.listdir(os.path.join(ordner, "auswertungen")) if n.endswith(".json"))
    except FileNotFoundError:
        return []
