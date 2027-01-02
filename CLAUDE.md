# Hinweise für Claude

**Erster Schritt bei jeder Änderung** (Regel des Nutzers vom 2.1.2027): die Prüfliste durchgehen – `docs/pruefliste.md` im Repo
peBs-ha-assistent. Sind alle festen Regeln in dieser Karte enthalten und richtig umgesetzt, und stimmen die Hilfetexte hinter dem
Fragezeichen noch? Was fehlt oder falsch ist, gleich mit ändern und ihm danach sagen. Schnellprüfung (zeigt nur Abweichungen):
`python werkzeuge/karten_pruefen.py <Repo-Ordner>` im Repo peBs-ha-assistent.

## Überblick

Domain `diabetes_live_auswertung`, Karte `custom:diabetes-live-liste`, Daten in
`<config>/diabetes_live_auswertung/`. Nur Auswertung, keine Medizinprodukt-Software.

- Holt alle 5 Minuten Daten über `yourloops.daten` (peBs YourLoops) und bewertet jede Phase des Tages: Morgen, Mahlzeiten,
  Zeiten dazwischen, Abend, Nacht, dazu morgens der Tagesbericht.
- Schlaf über ein Signal (seit 08.12.2026 der Schalter von Sleep as Android, vorher Ladezustand des Handys) oder
  Ersatzzeiten; ausgewertete Nächte bleiben fest; Push auf Wunsch.

## Thema → Datei

Zuerst hier nachsehen und nur die genannten Dateien öffnen. Pfade unter `custom_components/diabetes_live_auswertung/`; „Karte“ =
`frontend/diabetes-live-liste.js`. „Einstieg“ sind Klassen und Funktionen
zum Suchen mit `grep`. Kommt eine Funktion dazu oder zieht sie um, Überblick und Tabelle mitpflegen.

| Thema | Dateien | Einstieg |
| --- | --- | --- |
| Ablauf, Speichern, Push | `auswerter.py` | `Auswerter`, `async_lauf`, `_push`, `_push_morgen` |
| Rechenkern | `logik.py` | `lauf`, `live` |
| Phasen des Tages, Schlaf und Nacht erkennen | `logik.py` | `tagesphasen`, `schlaf_intervalle`, `nacht_finden` |
| Schlaf-Signal: Name, feste Nächte, Lauf auslassen | `auswerter.py`, `logik.py` | `schlaf_quelle_text`, `_signal_verlauf`, `naechte_neu` |
| Auswertung löschen (Dienst `entfernen`) | `__init__.py`, `auswerter.py`, `speicher.py` | `_entfernen`, `async_entfernen`, `tag_entfernen` |
| Mahlzeiten, auch nicht eingegebene | `logik.py` | `eingegebene_mahlzeiten`, `nicht_eingegebene_mahlzeiten` |
| Bewertung, Ursachen, Tipps | `logik.py` | `auswerten_phase`, `auswerten_nacht`, `_ursache` |
| Kennzahlen, Insulin | `logik.py` | `kennzahlen`, `insulin`, `iob_bei` |
| Tagesbericht | `logik.py`, `auswerter.py` | `tagesbericht`, `async_tagesberichte` |
| Sensoren | `sensor.py` | `PhaseSensor`, `MorgenSensor`, `VerlaufSensor` |
| Dateien je Tag | `speicher.py` | `tag_lesen`, `tag_ergaenzen` |
| Einrichtung: Push, Schlaf-Signal | `config_flow.py` | `_schema` |
| Karte: Bildansicht einer Auswertung | Karte | `phasenBild`, `tagBild`, `kurveHtml` |
| Karte: Tage, Monate, Hilfe | Karte | `_auswertungenHtml`, `_tageHtml`, `monatsGruppen` |
| ✕ zum Leeren im Textfeld von „Claude fragen“ (gemeinsamer Baustein) | Karte | `PebsLeeren`, `PebsLeeren.anbinden` |

Zeiten aus `yourloops.daten` sind UTC. Ändert sich der Dienst, im Repo peBs-ha-yourloops-live-importer mitziehen.

Tests: `python -m pytest -q tests`.

## Schlaf-Signal und feste Nächte (ab 1.4.1)

- **Wunsch des Nutzers (07.12.2026):** Schlaf über Sleep as Android erkennen, die Erkennung übers Aufladen des Handys
  vorübergehend aus. Seit 08.12.2026 steht in der Option `schlaf_signal` der Schalter
  `input_boolean.schlaf_signal_sleep_as_android`. Ihn setzt in Home Assistant die Automation „Schlaf-Signal aus Sleep as
  Android“: an bei Tracking gestartet/fortgesetzt, aus bei gestoppt oder Wecker-Ende, Sicherheits-Aus um 13 Uhr
  (= „Morgenbericht spätestens“; die App wiederholt verlorene Webhooks nicht). Vorher: der Ladezustand seines Handys (Sensor `…_battery_state`)
  (lädt = schläft). Ist die Option leer, nimmt `schlaf_signal_vorschlag` den Ladezustand des ersten Push-Handys – zum
  Abschalten der Ladeerkennung also immer ein Signal eintragen.
- „Erkannt über“: `schlaf_quelle_text` gibt `logik` den Namen des Signals als `schlaf_quelle` mit (Ladezustand bzw.
  `_is_charging` → „Handy am Ladegerät“, sonst der Anzeigename); bei der spätestens-Zeit heißt es „Schlaf-Signal noch an“.
- Feste Nächte: Eine Nacht mit `wach` ≤ jetzt kommt aus `logik.lauf` als `naechte_neu` und landet in `zustand.json` unter
  `naechte` (Datum des Aufstehens → bett, wach, quelle, sicher); danach bestimmt sie `nacht_finden(…, fest)` nicht neu.
  Grund: Die Schlüssel hängen am Beginn (`morgen-<wach>`, `nacht-<bett>`); las sich das Signal später anders
  (Signalwechsel, Lücke, Lauf beim Neustart), entstanden Nacht und Morgen doppelt. „Neu berechnen“ verwirft auch die
  festen Nächte von gestern und heute.
- Kein Lauf, solange Home Assistant herunterfährt (`hass.is_stopping`) oder der Recorder den Verlauf des Signals nicht
  liefert (`_signal_verlauf` gibt `None`, Status „wartet“). So waren die falschen Einträge vom 02.12. (14:37) und 07.12.
  (11:56) entstanden: Läufe beim Neustart rechneten mit den Ersatzzeiten. Ohne Recorder zählt nur der aktuelle Zustand.
- Dienst `entfernen` (Datum + Schlüssel aus `auswertungen`) löscht einzelne gespeicherte Auswertungen; der Schlüssel
  bleibt in `gemeldet`, damit sie nicht wieder entsteht, und fällt aus `historie`. Am 08.12.2026 so die sechs falschen
  Einträge vom 01., 02., 06. und 07.12. gelöscht.
- Karte (1.4.2): `_signalName` liest `schlaf_signal` am Status-Sensor `sensor.diabetes_live_status` und nennt das Signal
  in den zugeklappten Erklärungen („Wichtig zu wissen“, Nacht, Heute; „Auswertung löschen“ im Verlauf). Ändert sich am
  Schlaf-Signal etwas, dort und in der zugeklappten Erklärung im Dashboard „Gesundheit“ (Tab „Verlauf“ → Status)
  mitpflegen.
- Tests: `test_ausgewertete_nacht_bleibt_bei_signalwechsel`, `test_schlaf_quelle_im_text`.

## Bildansicht (seit 1.9.0)

- **Wunsch des Nutzers (25.12.2026):** kein Fließtext, sondern Bilder, Farben, Icons, Überschriften und Absätze, das Wichtigste
  hervorgehoben – sonst liest er es nicht. Die linke Spalte „Jetzt“ in „Diabetes Live“ gefällt ihm und bleibt, wie sie ist.
- `logik.anzeige` legt die Werte hinter dem Text als `bild` bei (`_bild`), erzeugt beim Anzeigen aus der gespeicherten
  Auswertung – so haben auch ältere Tage die Ansicht. Die Karte zeichnet daraus `bildHtml` (`tagBild`, `phasenBild`): Kopfbild
  je Tageszeit (`szene`) mit Ring, Glukosekurve, Gründe mit Icon und Schlagwort (`GRUND`), Kacheln und Balken.
- Neue Ursache in `logik.py` → auch in `GRUND` (Icon, Schlagwort) eintragen, sonst steht dort nur „Auffällig“.
- `inhalt`/`markdown` bleiben: Kopieren, Teilen, Fragen und `ansicht: text` nutzen sie, ebenso Einträge ohne `bild`.

## Versionsnummern und Releases

- Umbenannt am 28.12.2026: Das Repo hieß bis dahin `peBs-diabetes-live-auswertung`. GitHub leitet alte Adressen weiter; der Marketplace
  behält in Home Assistant Ordner, Domain und Karten-Adresse unverändert – dort heißt also nichts neu.
- Jede Änderung an `custom_components/` bekommt eine neue Versionsnummer `x.y.z`: Fehlerbehebung → z, neue Funktion → y, große Umstellung → x.
- Die Nummer steht an diesen Stellen und muss überall gleich sein:
  - `custom_components/diabetes_live_auswertung/manifest.json` („version“)
  - `custom_components/diabetes_live_auswertung/const.py` (`VERSION`)
  - `custom_components/diabetes_live_auswertung/frontend/diabetes-live-liste.js` (`VERSION`)
- Nach dem Push auf `main` legt die Action „Release“ (`.github/workflows/release.yml`) Tag und GitHub-Release mit dieser Nummer an (ohne „v“, z. B. `1.4.0`). Die Commit-Texte seit dem letzten Release werden zu den Release-Notes, die Home Assistant im Update-Dialog zeigt – deshalb als Betreff „x.y.z: Was ist neu“ und darunter kurz auf Deutsch, was sich ändert.
- Ohne neue Nummer gibt es kein Release, und der Marketplace in Home Assistant bietet kein Update an; die Action schlägt dann fehl. Tags und Releases nicht von Hand anlegen oder verschieben.
- In Home Assistant installieren: warten, bis GitHub das Release in der Liste zeigt (`gh api repos/bryce2071/peBs-ha-diabetes-live-auswertung/releases --jq '.[0].tag_name'` ergibt `x.y.z`; das dauert manchmal einige Minuten, vorher sieht es der Marketplace nicht), dann im Marketplace `update_information` und `download` für dieses Repo. Den Neustart nie selbst auslösen, sondern in die Neustart-Zentrale eintragen (`pebs_logs_auswertung.neustart`: vor der Installation `aktion: arbeite`, danach `aktion: wunsch`; Regel seit 29.12.2026).

## Erklärungen in der Karte

- Jede neue oder geänderte Funktion auch in den zugeklappten Erklärungen der Karte beschreiben – „Wichtig zu wissen“ und je Quelle „So funktioniert's“ (heute, Nacht/Morgenbericht, Tagesberichte, Verlauf – alles in `_hilfen`) –, damit man sie später nachlesen kann.
- Kartenoption `hilfe: false` blendet die Erklärungen aus; `hilfe: true` zeigt „Wichtig zu wissen“ auch bei Nacht- und Tagesberichten (sonst nur bei „heute“).
- Auf jeder beteiligten Seite: Nutzt eine Funktion eine andere peBs-Integration (z. B. Daten von peBs YourLoops über `yourloops.daten`), auch dort in deren Karte erklären.
- Baustein `_hilfe(key, titel, punkte, nachsatz)`: `<details class="pebs-hilfe" data-hilfe="…">`, leere Punkte fallen weg; Aufgeklapptes bleibt beim Neuzeichnen offen (`_hilfeOffen`). Eingebaut am 7.12.2026 (1.4.0).

## Position halten (gemeinsamer Baustein)

- `PebsPosition` steht vor den übrigen gemeinsamen Bausteinen und ist in allen peBs-Karten gleich (zuletzt aus peBs
  Einkäufe, Stand 28.12.2026) – Änderungen in allen Karten mitziehen. Eingebunden mit `PebsPosition.anbinden(this.shadowRoot)`
  direkt nach `attachShadow`: Was angetippt wurde, bleibt beim Neuzeichnen an seiner Stelle (verschwindet es, rückt das
  Nächste nach); ohne Tippen bleibt stehen, was oben im Bild ist. Eigenes Rollen, Mausrad, Tasten und eine Größenänderung
  des Bildes (Handy-Tastatur) beenden den Halt.
- Von selbst rollt die Karte nur über `PebsPosition.zeigen(el)`: nur so weit, dass der Anfang zu sehen ist
  (`{ ganz: true }`: das ganze Element, wenn es passt) – kein `scrollIntoView` mit `block: "start"`/`"center"`, nie von
  selbst ganz nach oben. `{ oben: true }` nur für Sprünge aus einer anderen Karte (Link mit Parameter).
- `PebsPosition` ab 1.8.1: fängt `wurzel.innerHTML = …` ab und hält die Höhe der Karte, bis die neue `ha-card` ihren
  Inhalt zeigt (Lit zeichnet erst im nächsten Microtask – vorher rollte die Seite beim Tippen ganz nach oben); beim
  Tippen gelten zuerst Elemente mit `data-…`/`id`, dann erst Klassen. Gleich in allen peBs-Karten (seit 24.12.2026).
- `PebsPosition` ab 1.11.1 (28.12.2026) wieder gleich wie in allen peBs-Karten (aus peBs Einkäufe): kennt „Weitere zeigen“-Knöpfe: Mit dem Attribut `data-pebs-weiter` am Knopf (bei Umschaltern nur zugeklappt) hält er fest, was über dem Knopf steht, und neue Zeilen wachsen nach unten.

## ✕ zum Leeren (ab 1.11.0, gemeinsamer Baustein)

- Wunsch des Nutzers (8.12.2026): in jedem Eingabe- und Suchfeld ein ✕ zum Löschen des Eingetippten; hier
  nachgerüstet am 28.12.2026 (sein „Ja“ vom 27.12.2026) – einziges Eingabefeld der Karte ist das Textfeld von
  „Claude fragen“ bzw. „Antworten“ (Baustein „Weitergeben“). `PebsLeeren` in
  `custom_components/diabetes_live_auswertung/frontend/diabetes-live-liste.js` steht vor „Markieren und kopieren“ und ist in allen peBs-Karten mit Eingabefeldern gleich (am
  8.12.2026 in 14 Repos eingebaut, am 28.12.2026 in Portainer-Updates, Warmwasser, Leasingrechner, Diabetes-Live
  und Diabetes-Auswertung) – Änderungen in allen Karten mitziehen; für neue Karten unverändert aus einer
  bestehenden nehmen.
  Eingebunden mit `PebsLeeren.anbinden(this.shadowRoot)` direkt nach `new PebsMarkieren(…)`. Neue Felder brauchen nichts: Der Baustein kennzeichnet sie selbst (MutationObserver, Attribut `data-pebs-x`).
- Verhalten: Steht etwas im Feld, zeigt es rechts ein ✕ – in Suchfeldern immer (`type="search"` oder „such“, „search“,
  „filter“ in Name, Klasse, Platzhalter bzw. `data-*` → `data-pebs-x="suche"`), in anderen Feldern nur mit Fokus, am
  Rechner auch beim Darüberfahren. Schmale Felder (unter 110 px, `data-pebs-x-eng`) bekommen ein kleineres ✕,
  mehrzeilige eins oben rechts (links vom Rollbalken). Tipp aufs ✕: Feld leer, `input` sofort, `change` beim Verlassen
  des Felds wie beim Tippen – oder sofort, wenn es nicht ausgewählt war; ein nicht ausgewähltes Suchfeld bekommt dabei
  keinen Fokus (am Handy geht keine Tastatur auf). Strg+Z gleich danach holt den Text zurück.
- Technik: Das ✕ ist ein Hintergrundbild im Feld (kein zusätzliches Element, das Layout bleibt); der Tipp in seinen
  Bereich wird in der Capture-Phase der Wurzel abgefangen (`pointerdown`, `mousedown`, `click`). Felder ohne Platzhalter
  bekommen `placeholder=" "`, damit `:placeholder-shown` „leer“ erkennt.
- Neu im Baustein (28.12.2026): Kommt kein `pointerdown` an, prüft `mousedown` den Tipp.
  Grund: Am Handy schluckt der Griff zum Vergrößern eines Textfelds (unten rechts, für Finger rund 30 px groß)
  die Berührung; bei niedrigen Textfeldern (etwa 2 Zeilen ohne `min-height`) liegt das ✕ darin, nur
  `mousedown` und `click` kommen an. Das Textfeld von „Claude fragen“ (`min-height:54px`) war nicht betroffen.
  Seit 28.12.2026 in allen peBs-Karten mit dem Baustein.
- Ohne ✕ bleiben Datum und Uhrzeit, Haken, Schieber und Dateiauswahl, schreibgeschützte Felder und Felder mit
  `data-pebs-x="aus"` – für Felder mit eigenem Knopf zum Leeren (hier keins).
- Erklärt zugeklappt unter „Wichtig zu wissen“ (Punkt „✕ zum Leeren“).

## Zeitgeber erst nach dem Start (ab 1.9.1, gemeinsamer Baustein)

- `nach_start.py` ist in allen Integrationen mit diesem Baustein gleich (Änderungen überall mitziehen): `async_call_later`
  und `async_track_time_interval` von dort statt aus `homeassistant.helpers.event` nehmen – `tests/test_nach_start.py`
  prüft das. Die Zeit läuft erst ab dem fertigen Start. Grund: Home Assistant wartet am Ende des Starts auf alle
  angemeldeten Aufgaben, höchstens 5 Minuten; das Einlesen hielt den Start so lange auf. Auch der erste Lauf beim Start
  gehört dahin – kein `hass.async_create_task` in `async_start`.
  Eingebaut in (Stand 27.12.2026): Assistent, Kostenaufstellung, Versicherungen, Strom & Wasser, Gehaltsabrechnungen,
  Kontoauszüge, Krankenkassenleistungen, Diabetes-Live, Hausanalyse, Garantieablaufliste, Google Play, Laborwerte,
  Einkäufe, Update-Überwachung, Grundlast, YouTube-Serien, FRITZ!Box-Infos, BVB-Infos, Geräteverwaltung. Bewusst nicht:
  YourLoops und Medikamente (Alarme und Erinnerungen sollen nach einem Neustart nicht später kommen), Warmwasser und
  Aquarium (Steuerung), Logs-Auswertung (misst den Start selbst); Fahrtenbuch und Dawarich warten schon selbst mit
  `async_at_started`; die übrigen haben beim Start keine solche Aufgabe.

## Dubletten (Regel für alle peBs-Integrationen, festgelegt am 27.12.2026)

- Wunsch des Nutzers: Vor jedem automatischen Anlegen oder Übernehmen prüfen, ob es das schon gibt.
  - Sicher doppelt: das neue Exemplar von selbst weg, das ältere bleibt mit allem, was daran hängt. Nur eine Meldung
    „… war eine Dublette“ – keine Aufgabe, zählt nirgends mit –, mit „Zurückholen“, wo es geht.
  - Unsicher: eine Frage „Ist das doppelt?“ mit Ja und Nein und beiden Dokumenten bzw. Einträgen direkt darunter
    (nebeneinander, am Handy untereinander). Nur dann eine Aufgabe.
  - Anderes Datum, anderer Betrag, andere Nummer oder eine andere Person im Haushalt: kein Doppel, keine Frage.
- Dokumente (Paperless, Synology Drive) prüft und löscht nur peBs Assistent; hier geht es um die eigenen Einträge.
  Vorbild: Repo peBs-ha-assistent, `dubletten_logik.py`, `dubletten.py`, in der Karte `_dublettenHtml` und
  `_dubletteFrageHtml` (dort in der CLAUDE.md: „Dubletten ab“).
- Diese Regel ist hier nur festgehalten. Was es in dieser Integration schon gegen Doppeltes gibt, steht oben; bei der
  nächsten passenden Änderung angleichen. Verlangt eine Regel oben ausdrücklich ein OK vor dem Löschen, vorher fragen.

## „Antworten“ im Baustein „Weitergeben“ (gemeinsamer Baustein, ab 1.8.0)

- Wunsch des Nutzers (20.12.2026): direkt unter Claudes Antwort antworten können, ohne woandershin zu springen.
- Unter der letzten beantworteten Rückfrage aus „Claude fragen“ steht „Antworten“ – das Feld öffnet sich genau dort
  (`fragenFormular(karte, k, auf)`), gesendet über `pebs_assistent.frage` mit `antwort_auf`; Claude sieht dabei Frage
  und Antwort davor. Erklärung zugeklappt in der Hilfe („Claude antworten (neu in 1.8)“). Abhaken durch Claude
  (`erledigen` → `<domain>.eintrag_erledigt`, peBs Assistent ab 1.68.0) gibt diese Karte nicht mit – ohne ändert sich
  nichts. Den Baustein in allen peBs-Karten gleich halten (Vorlage: eine aktuelle Karte, z. B. peBs Kontoauszüge).

## Fragen an Claude als orange Zahl (ab 1.10.0, Regel für alle peBs-Karten mit „Claude fragen“)

- Wunsch des Nutzers (27.12.2026): Alles, was er in Home Assistant in ein Claude-Feld eingibt, bekommt eine orange Zahl
  und zählt in jedem Bereich mit, wo das geht – vom Absenden, bis die Antwort gesehen ist.
- Der Baustein „Weitergeben“ (gleich in allen peBs-Karten, Stand peBs Assistent 1.97.0) schickt beim Fragen den Reiter
  mit (`pebsReiter()` der Karte) und hat die Helfer `claudeAnzahl` (je Eintrag, Schlüssel wie bei
  `PebsWeitergeben.knoepfe`), `claudeJeReiter` (Fragen ohne oder mit unbekanntem Reiter zählen beim angegebenen Reiter,
  so ergeben die Reiter zusammen alle Fragen der Karte), `claudeZahl` (orange mit Sprechblase, `.pebs-claude-zahl`) und
  `claudeNeu` (in `set hass`: neu zeichnen, wenn sich die Zahlen ändern). Daten: `sensor.pebs_assistent_in_arbeit`,
  Attribute `claude_schluessel` und `claude_reiter`. peBs Menü-Zahlen färbt die Zahl grau, wenn „Fragen an Claude“ der
  Karte nicht mitzählt.
- Hier: keine Reiter – Zahl am Kopf jeder Auswertung (`auswertung:<schluessel>`, auch zugeklappt), als Summe an der Tagesüberschrift und am Monat; `_zeichnen` zeichnet neu, wenn sich `claude_schluessel` am Sensor des Assistenten ändert (Teil von `v` und der Signatur). Gesundheitsdaten gehen dabei nicht weiter – die Zahl kommt allein aus Kennungen. Hilfe: Punkt in „Wichtig zu wissen“.
- Neue Einträge mit „Claude fragen“ bekommen die Zahl ebenso, neue Bereiche die Summe ihrer Einträge.

## Veröffentlichung: Lizenz, Haftungsausschluss, keine echten Daten

Das Repo ist öffentlich. Seit 6.12.2026 gilt (so für alle peBs-Repos festgelegt):

- Lizenz MIT (Datei `LICENSE`). Die README endet mit dem Abschnitt „Haftungsausschluss“ (privates Hobbyprojekt,
  kostenlos und ohne Gewähr, Nutzung auf eigene Gefahr, darunter eine englische Zeile) – beim Überarbeiten der
  README stehen lassen.
- Tests, Beispiele und Kommentare nur mit erfundenen Namen und Orten (z. B. „Musterstadt“): keine echten Namen,
  Adressen, Koordinaten, Kennzeichen, Vertrags- oder Versichertennummern, Zugangsdaten oder Messwerte.

## Fragezeichen und Zahnrad (ab 1.12.0, gemeinsamer Baustein `PebsLeiste`)

- Regel des Nutzers für alle peBs-Karten (30.12.2026): Erklärungen nur hinter einem Fragezeichen, Einstellungen nur hinter
  einem Zahnrad, beide rechts über der Karte; Erklärungen einzelner Abschnitte hinter einem kleinen grünen Fragezeichen
  am Abschnitt (31.12.2026).
- Bausteine `PebsKlappen` und `PebsLeiste` (unverändert aus peBs Familienaufgaben 1.25.0) stehen nach „✕ zum Leeren“;
  `PebsKlappen.anbinden(shadowRoot)` im Konstruktor. Die eigenen Pfeile (`summary > .pfeil`, Pfeil in `.b-mehr`) sind
  ausgeblendet.
- Die Liste steht mehrfach im selben Tab („Diabetes Live“: heute, Nacht, Tagesberichte). Deshalb `_hilfen()` (früher
  `_hilfenHtml`) → `{ key, titelK, punkte, allgemein }`:
  - mit `allgemein` (Liste „heute“ oder Kartenoption `hilfe: true`): Zeile über der Karte, `PebsLeiste.zeichnen` mit
    „Zu dieser Liste“ und „Allgemein“; `pebsEinstellungenPlatz()` nur dann.
  - sonst: kleines Fragezeichen (`_hilfeK`) rechts in der Kopfzeile (`.kopf.hk-kopf`; ohne Kopftext eine Zeile nur mit
    dem Fragezeichen), Text direkt darunter.
- Im Dashboard hat die Liste im Tab „Verlauf“ `hilfe: true` (einzige Liste dort, seit 1.1.2027) – sonst hätte der Tab
  kein „Wichtig zu wissen“.
- Geprüft am 1.1.2027: Tests und Test-Browser (echtes Chrome, erfundene Daten, 420 px): alle vier Varianten, Öffnen,
  Neuzeichnen. Nicht geprüft: aufgeklappte Auswertung mit Bildansicht, echtes Home Assistant.

## Volle Breite

Regel des Nutzers (30.12.2026) für alle peBs-Karten: Die Karte nutzt immer die ganze Breite, passend zum Gerät. Keine feste
Höchstbreite (`max-width` in Pixeln) und kein `margin: 0 auto` am äußeren Rahmen (`:host`, `ha-card`, äußerster Behälter); begrenzt
werden dürfen nur Teile im Inneren. Steht eine Karte allein auf einer Ansicht, gehört sie in eine Ansicht vom Typ `panel`.
