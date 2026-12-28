# peBs Diabetes-Live-Auswertung für Home Assistant

Wertet die Daten eines **DBLG1-Systems (Diabeloop)** laufend aus, die
[peBs YourLoops (DBLG1)](https://github.com/bryce2071/peBs-ha-yourloops-live-importer) alle 5 Minuten nach Home Assistant
holt. Der Tag wird in Phasen zerlegt, und jede Phase bekommt eine Auswertung mit **Verlauf, Bewertung, erkannten
Ursachen und Tipps**. Die Auswertungen werden in Home Assistant gespeichert, in Sensoren angezeigt und auf Wunsch
als Push gemeldet.

> **Nur zur Auswertung.** Das ist keine Medizinprodukt-Software und gibt keine Therapieempfehlungen. Die Tipps
> betreffen das Verhalten (Eingabe, Timing, Hypo-Behandlung, Sensorwechsel …). Änderungen an Insulin oder
> DBLG1-Einstellungen werden nie vorgeschlagen; wiederkehrende Muster erscheinen als Frage fürs Diabetesteam.

> **Start von Home Assistant (ab 1.9.1):** Neu eingelesen wird erst, wenn Home Assistant fertig gestartet ist – so hält das
> Einlesen den Start nicht auf. Ein paar Minuten danach ist alles aktuell.

## Phasen

| Phase | Wann sie ausgewertet wird | Worauf geschaut wird |
|---|---|---|
| **Nacht** | nach dem Aufstehen | Zeit im Ziel, Unterzucker, Hochs – mit den 4 Stunden vor dem Schlafen als möglicher Ursache (letzte Mahlzeit, Korrekturen, aktives Insulin, Sensorwechsel) |
| **Tagesbericht** (gestern 0–24 Uhr) | nach dem Aufstehen, zusammen mit der Nacht | Ziele des internationalen Konsens (über 70 % im Ziel, unter 4 % unter 70, unter 1 % unter 54, unter 5 % über 250, CV höchstens 36 %), Insulin, KH, Phasen, größte Hebel, GMI (14 Tage) |
| **Morgen** | bei der ersten Mahlzeit | Zeit vom Aufstehen bis zum Frühstück |
| **Mahlzeiten** (Frühstück, Mittagessen, Abendessen, Zwischen- und Spätmahlzeiten) | nach 4 Stunden oder bei der nächsten Mahlzeit | Wert beim Essen und Trend, Spitze, Zeit bis wieder unter 140, Unterzucker danach, Bolus |
| **Zeiten dazwischen** | bei der nächsten Mahlzeit | Zeit im Ziel, Unterzucker, Hochs |
| **Abend** | beim Schlafengehen | wie oben, dazu aktives Insulin vor dem Schlafen |

Mahlzeiten ohne Eingabe erkennt die Auswertung am schnellen Anstieg (mindestens 60 mg/dL in 45 Minuten, nicht nach
einem Unterzucker oder Hypo-KH).

**Bolus von Hand:** Korrekturen, die du selbst am Handheld gibst (im DBLG1-Verlauf „Benutzer“, Korrektur), stehen
in der Phase und im Tagesbericht jeweils mit Uhrzeit, Menge, Wert dabei, aktivem Insulin laut DBLG1 und dem
Verlauf danach (nach 2 Stunden, tiefster Wert in den 4 Stunden danach). Folgt ein Unterzucker, wird er dem Bolus
zugeordnet. Im Tagesbericht ist das Insulin aufgeteilt in Basal, Mahlzeiten, automatische Korrekturen und von Hand.

**Erkannte Ursachen** (Auswahl): Mahlzeit nicht oder erst bei steigendem Wert eingegeben · Bolus von Hand gekürzt ·
stärkerer Anstieg als zur KH-Menge passt · Unterzucker nach automatischer oder manueller Korrektur eines Hochs ·
Anstieg nach Hypo-KH · Sensorwechsel/Datenlücke · Loop pausiert · lange über 250 · spätes Essen vor der Nacht ·
viel aktives Insulin beim Schlafengehen · Kompressionstief (Liegen auf dem Sensor) · Anstieg in den frühen
Morgenstunden · frischer Sensor.

## Schlaf erkennen

Am besten mit dem **Ladezustand des Handys** (Companion-App, `sensor.<handy>_battery_state`): Handy lädt = schläft.
Schlafbeginn ist das Anstecken zwischen 18 und 5 Uhr (mindestens 30 Minuten, für die Nacht mindestens 3 Stunden),
Aufstehen das Abstecken (10 Minuten bestätigt) oder eine Mahlzeiteneingabe am Morgen. Kurze Unterbrechungen bis
15 Minuten zählen nicht. Auch die Schlaf-Konfidenz der Companion-App oder ein Schalter (`on` = schläft) gehen – z. B.
ein `input_boolean`, den eine Automation mit Sleep as Android setzt (Schlaf-Tracking gestartet = an, gestoppt = aus).
Ohne Signal gelten die Ersatzzeiten aus den Optionen.

Eine ausgewertete Nacht bleibt, wie sie ist: Ein anderes Schlaf-Signal, eine Lücke im Verlauf oder später eintreffende
Daten bestimmen sie nicht neu (sonst entstünden Nacht und Morgen doppelt). Ist der Verlauf des Signals gerade nicht
lesbar, z. B. beim Neustart von Home Assistant, wird der Lauf ausgelassen. Einzelne Auswertungen lassen sich mit
`diabetes_live_auswertung.entfernen` löschen.

## Voraussetzungen

- Home Assistant 2025.10 oder neuer.
- [peBs YourLoops (DBLG1)](https://github.com/bryce2071/peBs-ha-yourloops-live-importer) ab Version **3.1.0** (Dienst
  `yourloops.daten`).
- Für Push-Nachrichten die Companion-App.

## Installation

1. **Einstellungen → Marketplace → ⋮ → Benutzerdefinierte Repositories** und
   `https://github.com/bryce2071/peBs-ha-diabetes-live-auswertung` als **Integration** hinzufügen.
2. „peBs Diabetes-Live-Auswertung“ installieren und Home Assistant neu starten.
3. **Einstellungen → Geräte & Dienste → Integration hinzufügen → peBs Diabetes-Live-Auswertung**. Push-Ziele und
   Schlaf-Signal werden vorgeschlagen (wie bei peBs YourLoops bzw. Ladezustand des ersten Handys).

Der erste Lauf kommt gut eine Minute nach dem Start und wertet die letzten 48 Stunden aus; was länger als 3 Stunden
vorbei ist, wird gespeichert, aber nicht gemeldet.

## Optionen

| Option | Bedeutung |
|---|---|
| Push-Ziele | `mobile_app_…` – wer eine Push-Nachricht bekommt |
| Wann melden | **Jede Auswertung** (Morgenbericht, jede Mahlzeit, der Abend; Zeiten dazwischen nur, wenn auffällig) · **Nur wenn auffällig** (Morgenbericht immer) · **Nur Morgenbericht** · **Nie**. Nachts wird nichts geschickt – das kommt mit dem Morgenbericht. |
| Seite beim Antippen | z. B. `/dashboard-diabetes-live/live` |
| Schlaf-Signal | Ladezustand des Handys, Schlaf-Konfidenz oder Schalter |
| Ersatzzeiten | Aufstehen werktags/Wochenende, Schlafenszeit, Morgenbericht spätestens |
| GMI-Sensor | Standard `sensor.yourloops_gmi_14_tage` |

## Entitäten

| Entität | Inhalt |
|---|---|
| `sensor.diabetes_live_phase` | laufende Phase (live, alle 5 Minuten), Attribut `text` mit einem kurzen Satz, Spitze und Zeit im Ziel bisher |
| `sensor.diabetes_live_letzte_auswertung` | Titel der neuesten Auswertung; Attribute `markdown`, `bewertung`, `ursachen`, `tipps`, `team`, `kurve` |
| `sensor.diabetes_live_morgenbericht` | „Nacht … · Tag …“; Attribute `nacht` und `tag` mit `markdown` |
| `sensor.diabetes_live_heute` | Anzahl der Auswertungen seit dem Aufstehen; Attribute `zusammenfassung` und `auswertungen` (Liste mit `titel`, `bewertung`, `symbol` und `inhalt`) |
| `sensor.diabetes_live_verlauf` | die letzten 40 Auswertungen, neueste zuerst, mit `titel`, `bewertung`, `symbol` und `inhalt` (Markdown ohne Überschrift) |
| `sensor.diabetes_live_status` | Diagnose: letzter Lauf, erkannter Schlaf, Fehler |

Große Attribute werden nicht in die Datenbank geschrieben. Jede neue Auswertung löst außerdem das Ereignis
`diabetes_live_auswertung_auswertung` aus (mit `art`, `name`, `bewertung`, `note`, `titel`, `kurz`).

## Karte

Seit 1.9 zeigt jeder aufgeklappte Eintrag eine **Bildansicht** statt Fließtext: ein Kopfbild mit der Zeit im Ziel als
Ring, die Glukosekurve mit grünem Zielbereich, die Gründe als Karten mit Icon und Schlagwort (der Tipp dazu grün
hinterlegt) sowie Kacheln für Ziele, Phasen, Insulin und GMI. Mit `ansicht: text` bleibt es beim Text wie früher.
Kopieren, Teilen und Fragen geben weiterhin den vollständigen Text weiter.

Die Integration liefert die Karte `custom:diabetes-live-liste` mit und lädt sie auf allen Dashboards (keine
Ressource nötig). Sie zeigt Auswertungen als Liste zum Aufklappen: Antippen öffnet die Details, aufgeklappte
Einträge bleiben offen, auch wenn neue Auswertungen dazukommen.

```yaml
# Seit dem Aufstehen, neueste offen
type: custom:diabetes-live-liste
entity: sensor.diabetes_live_heute
kopf: "Seit dem Aufstehen: {zusammenfassung}"

# Die letzte Nacht – offen, solange es heute noch keine Auswertung gibt
type: custom:diabetes-live-liste
entity: sensor.diabetes_live_morgenbericht
attribut: nacht
offen_nur_ohne: sensor.diabetes_live_heute

# Verlauf nach Tagen (Tagesbericht oben, Nacht unten)
type: custom:diabetes-live-liste
entity: sensor.diabetes_live_verlauf
nach_tagen: true

# Alle gespeicherten Tagesberichte: die letzten 7 Tage einzeln, ältere je Monat zum Aufklappen
type: custom:diabetes-live-liste
quelle: tagesberichte
nach_monaten: true
```

Mit `quelle: tagesberichte` holt die Karte die Tagesberichte über den Dienst `diabetes_live_auswertung.tagesberichte`
aus dem Speicher – erst beim Anzeigen und wieder, sobald ein neuer Tagesbericht da ist. Jeder Tag zeigt Datum,
Bewertung und die wichtigsten Zahlen; antippen öffnet den ganzen Bericht. Monate zeigen die Zahl der Tage und den
Schnitt der Zeit im Ziel.

| Option | Standard | Bedeutung |
|---|---|---|
| `entity` | – | Sensor der Integration (nicht bei `quelle: tagesberichte`) |
| `quelle` | `sensor` | `sensor` oder `tagesberichte` (alle gespeicherten Tagesberichte) |
| `tage` | alle | nur bei `tagesberichte`: höchstens so viele Tage |
| `nach_monaten` | `false` | nur bei `tagesberichte`: ältere Tage je Monat zum Aufklappen |
| `oben` | `7` | nur bei `nach_monaten`: so viele neueste Tage stehen einzeln oben |
| `ansicht` | `bild` | `bild` (Kurve, Kacheln, Farben, Icons) oder `text` (Fließtext wie früher) |
| `attribut` | `auswertungen` | Liste oder einzelne Auswertung (`nacht`, `tag` am Morgenbericht) |
| `kopf` | – | Zeile über der Liste; `{name}` wird durch das Attribut `name` der Entität ersetzt |
| `nach_tagen` | `false` | nach Tagen gruppieren |
| `offen` | `neueste` | `neueste` oder `keine` |
| `offen_nur_ohne` | – | die neueste nur öffnen, solange diese Entität keine Auswertungen hat |
| `leer` | „Noch keine Auswertungen.“ | Text, solange es nichts gibt |

## Dienste

| Dienst | Wozu |
|---|---|
| `diabetes_live_auswertung.auswerten` | Jetzt auswerten; `test_push: true` schickt die letzte Auswertung noch einmal als Push, `neu_berechnen: true` berechnet gestern und heute mit der aktuellen Logik neu (ohne Push). |
| `diabetes_live_auswertung.auswertungen` | Alle gespeicherten Auswertungen eines Tages als Antwort (`datum`, Standard heute). |
| `diabetes_live_auswertung.tagesberichte` | Die gespeicherten Tagesberichte als Antwort, neueste zuerst (`tage`: höchstens so viele, sonst alle). |
| `diabetes_live_auswertung.entfernen` | Einzelne gespeicherte Auswertungen eines Tages löschen, z. B. eine doppelte (`datum`, `schluessel` aus der Antwort von `auswertungen`). Sie entsteht danach nicht wieder. |

## Daten

Alles bleibt in Home Assistant: `<config>/diabetes_live_auswertung/auswertungen/JJJJ-MM-TT.json` (alle Auswertungen
eines Tages, vollständig; sie werden nicht gelöscht, die Tagesberichte bleiben also abrufbar) und `zustand.json` (gemeldete Auswertungen, kurze Historie für wiederkehrende Muster,
GMI je Tag). Die Integration spricht mit niemandem außerhalb von Home Assistant.

## Lizenz

MIT – siehe [LICENSE](LICENSE).

## Haftungsausschluss

Privates Hobbyprojekt – kostenlos und ohne Gewähr. Die Nutzung erfolgt auf eigene Gefahr; prüfe Ergebnisse und
Einstellungen selbst, bevor du dich darauf verlässt. Kein Medizinprodukt und nicht für Therapieentscheidungen
bestimmt.

*Private hobby project, provided free of charge and without any warranty – use at your own risk.*
