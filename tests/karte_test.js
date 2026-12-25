// Prüft die Hilfsfunktionen der Karte ohne Browser: node tests/karte_test.js
"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");

require(path.join(__dirname, "..", "custom_components", "diabetes_live_auswertung", "frontend", "diabetes-live-liste.js"));
const { ordnen, titel, tagUeberschrift, tagVerschieben, monatsGruppen, monatUnter, monatName, tagTitel, tagUnter } =
  globalThis.diabetesLiveListe;

const TZ = "Europe/Berlin";

const liste = [
  { art: "mahlzeit", name: "Zwischenmahlzeit", beginn: "2026-12-01T12:54:00+00:00", ende: "2026-12-01T14:45:00+00:00", bewertung: "ok", datum: "2026-12-01" },
  { art: "morgen", name: "Morgen", beginn: "2026-12-01T05:35:06+00:00", ende: "2026-12-01T12:09:00+00:00", bewertung: "ok", datum: "2026-12-01" },
  { art: "nacht", name: "Nacht", beginn: "2026-11-30T23:01:14+00:00", ende: "2026-12-01T05:35:06+00:00", bewertung: "ok", datum: "2026-12-01" },
  { art: "mahlzeit", name: "Abendessen", beginn: "2026-11-30T17:34:00+00:00", ende: "2026-11-30T20:36:05+00:00", bewertung: "ok", datum: "2026-11-30" },
  { art: "tag", name: "Tagesbericht", beginn: "2026-11-29T23:00:00+00:00", ende: "2026-11-30T23:00:00+00:00", bewertung: "gut", datum: "2026-11-30" },
  { art: "mahlzeit", name: "Mittagessen", beginn: "2026-12-01T12:09:00+00:00", ende: "2026-12-01T12:54:00+00:00", bewertung: "ok", datum: "2026-12-01" },
];

// ohne Tage: neueste zuerst
const flach = ordnen(liste, false);
assert.equal(flach.length, 1);
assert.deepEqual(flach[0].eintraege.map((e) => e.name), ["Zwischenmahlzeit", "Mittagessen", "Morgen", "Nacht", "Abendessen", "Tagesbericht"]);

// nach Tagen: neuester Tag zuerst, Tagesbericht oben, Nacht unten
const tage = ordnen(liste, true);
assert.deepEqual(tage.map((g) => g.tag), ["2026-12-01", "2026-11-30"]);
assert.deepEqual(tage[0].eintraege.map((e) => e.name), ["Zwischenmahlzeit", "Mittagessen", "Morgen", "Nacht"]);
assert.deepEqual(tage[1].eintraege.map((e) => e.name), ["Tagesbericht", "Abendessen"]);

// Zeilen zum Antippen in Ortszeit
assert.equal(titel(liste[0], TZ), "Zwischenmahlzeit · 13:54–15:45 · ok");
assert.equal(titel(liste[2], TZ), "Nacht · 00:01–06:35 · ok");
assert.equal(titel(liste[4], TZ), "Tagesbericht 30.11.2026 · gut");
assert.equal(titel({ art: "mahlzeit", name: "Frühstück" }, TZ), "Frühstück");

// Tagesüberschriften
assert.equal(tagVerschieben("2026-03-01", -1), "2026-02-28");
assert.equal(tagUeberschrift("2026-12-01", "2026-12-01"), "Heute, 01.12.2026");
assert.equal(tagUeberschrift("2026-11-30", "2026-12-01"), "Gestern, 30.11.2026");
assert.equal(tagUeberschrift("2026-11-29", "2026-12-01"), "Sonntag, 29.11.2026");

// Liste der Tagesberichte: neueste einzeln, ältere je Monat
const berichte = [
  { art: "tag", datum: "2026-11-30", bewertung: "gut", im_ziel: 73, titel: "30.11.: 73 % im Ziel · 0 % unter 70 · Ø 146 · 5 von 5 Zielen" },
  { art: "tag", datum: "2026-10-31", bewertung: "ok", im_ziel: 60, titel: "31.10.: 60 % im Ziel" },
  { art: "tag", datum: "2026-11-29", bewertung: "ok", im_ziel: 68, titel: "29.11.: 68 % im Ziel" },
  { art: "tag", datum: "2026-12-01", bewertung: "auffällig", im_ziel: 55, titel: "01.12.: 55 % im Ziel" },
  { art: "tag", datum: "2026-10-30", bewertung: "gut", im_ziel: 80, titel: "30.10.: 80 % im Ziel" },
];
const g = monatsGruppen(berichte, 2);
assert.deepEqual(g.einzeln.map((e) => e.datum), ["2026-12-01", "2026-11-30"]);
assert.deepEqual(g.monate.map((m) => m.monat), ["2026-11", "2026-10"]);
assert.deepEqual(g.monate[1].eintraege.map((e) => e.datum), ["2026-10-31", "2026-10-30"]);
assert.equal(monatUnter(g.monate[0]), "1 Tag · Ø 68 % im Ziel");
assert.equal(monatUnter(g.monate[1]), "2 Tage · Ø 70 % im Ziel");
assert.equal(monatsGruppen(berichte, 0).einzeln.length, 0);
assert.equal(monatName("2026-11"), "November 2026");
assert.equal(tagTitel(berichte[0]), "Montag, 30.11.2026 · gut");
assert.equal(tagUnter(berichte[0]), "73 % im Ziel · 0 % unter 70 · Ø 146 · 5 von 5 Zielen");

// Bildansicht: fehlende Werte stören nicht, Texte werden maskiert
const { bildHtml, dauer } = globalThis.diabetesLiveListe;
assert.equal(dauer(85), "1 h 25 min");
assert.equal(dauer(0), "0 min");
const leer = bildHtml({ art: "nacht", name: "Nacht", note: 2, bewertung: "ok", kurz: "Im Rahmen.", bild: { werte: {}, insulin: {}, nacht: {} } }, TZ);
assert.ok(leer.includes("Keine Werte") && !/undefined|NaN|null/.test(leer));
const mahlzeit = bildHtml({
  art: "mahlzeit", name: "Mittagessen", note: 3, bewertung: "auffällig", beginn: "2026-12-01T12:00:00+00:00", ende: "2026-12-01T16:00:00+00:00",
  bild: { werte: { im_ziel: 29, min: 70, max: 267, min_unter: 0, min_ueber: 170 }, insulin: { gesamt: 12.2 }, kurve: [[0, 104], [15, 180], [30, 267]],
    mahlzeit: { start: 104, spitze: 267, spitze_nach_min: 140, fenster_min: 240, wert_nach_fenster: 177 }, mahlzeit_info: { eingegeben: false },
    gruende: [{ code: "nicht_eingegeben", text: "<b>x</b>", tipp: "Eingeben." }] },
}, TZ);
assert.ok(mahlzeit.includes("Essen ohne Eingabe") && mahlzeit.includes("&lt;b&gt;x") && !/undefined|NaN/.test(mahlzeit));

console.log("Karte: alle Prüfungen bestanden");
