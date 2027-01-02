"""Konstanten der Diabetes-Live-Auswertung."""

from __future__ import annotations

DOMAIN = "diabetes_live_auswertung"
NAME = "peBs Diabetes-Live-Auswertung"
GERAET = "Diabetes-Live-Auswertung"
VERSION = "1.12.1"
REPO = "https://github.com/bryce2071/peBs-ha-diabetes-live-auswertung"

# Karte „diabetes-live-liste“ (wird von der Integration ausgeliefert und auf allen Dashboards geladen)
STATIC_URL = "/diabetes_live_auswertung_dateien"
KARTE_DATEI = "diabetes-live-liste.js"
KARTE_URL = f"{STATIC_URL}/{KARTE_DATEI}"  # beim Laden kommt ?v=<Prüfsumme der Datei> dazu

ORDNER = "diabetes_live_auswertung"  # <config>/diabetes_live_auswertung/
DATEN_STUNDEN = 48  # so viele Stunden holt jeder Lauf aus yourloops.daten
INTERVALL_MIN = 5
START_VERZOEGERUNG_S = 75  # erster Lauf nach dem Start (YourLoops ruft nach 30 s ab)
NACHHOLEN_STUNDEN = 3  # Auswertungen, deren Phase länger vorbei ist, kommen ohne Push (z. B. nach einem Neustart)
VERLAUF_ANZAHL = 40  # so viele Auswertungen stehen im Verlauf-Sensor
HISTORIE_TAGE = 30

# Optionen
OPT_MELDEN = "benachrichtigen"  # notify-Dienste (z. B. mobile_app_mein_handy)
OPT_PUSH = "push"  # alle | auffaellig | morgen | aus
OPT_DASHBOARD = "dashboard"  # Seite, die beim Antippen einer Push-Nachricht aufgeht
OPT_SCHLAF = "schlaf_signal"  # Entität: Ladezustand des Handys, Schlaf-Konfidenz oder binary_sensor
OPT_AUFSTEHEN_WERKTAGS = "aufstehen_werktags"
OPT_AUFSTEHEN_WOCHENENDE = "aufstehen_wochenende"
OPT_SCHLAFENSZEIT = "schlafenszeit"
OPT_SPAETESTENS = "spaetestens"
OPT_GMI = "gmi_sensor"

PUSH_ARTEN = ("alle", "auffaellig", "morgen", "aus")
STANDARD = {
    OPT_MELDEN: [],
    OPT_PUSH: "alle",
    OPT_DASHBOARD: "/dashboard-diabetes-live/live",
    OPT_SCHLAF: "",
    OPT_AUFSTEHEN_WERKTAGS: "06:30",
    OPT_AUFSTEHEN_WOCHENENDE: "08:00",
    OPT_SCHLAFENSZEIT: "23:30",
    OPT_SPAETESTENS: "13:00",
    OPT_GMI: "sensor.yourloops_gmi_14_tage",
}

YOURLOOPS = "yourloops"
YOURLOOPS_TAKT = "sensor.yourloops_letzte_daten"  # ändert sich nach jedem Abruf mit neuen Daten

SIGNAL_NEU = f"{DOMAIN}_neu"
EREIGNIS = f"{DOMAIN}_auswertung"  # Ereignis je neuer Auswertung (für eigene Automationen)
DIENSTE = ("auswerten", "auswertungen", "tagesberichte", "entfernen")
