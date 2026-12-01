// Prüft die Hilfsfunktionen der Karte ohne Browser: node tests/karte_test.js
"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");

require(path.join(__dirname, "..", "custom_components", "diabetes_live_auswertung", "frontend", "diabetes-live-liste.js"));
const { ordnen, titel, tagUeberschrift, tagVerschieben } = globalThis.diabetesLiveListe;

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

console.log("Karte: alle Prüfungen bestanden");
