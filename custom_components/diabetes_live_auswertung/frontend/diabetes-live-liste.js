/*
 * peBs Diabetes-Live-Auswertung – Karte „diabetes-live-liste“
 *
 * Zeigt die Auswertungen der Integration als aufklappbare Liste: der Pfeil in der Akzentfarbe, der Inhalt
 * als Bildansicht (Kurve, Kacheln, Farben, Icons) oder als Text mit dem Markdown von Home Assistant. Aufgeklappte Einträge bleiben
 * offen, auch wenn neue Auswertungen dazukommen.
 *
 * Auswertungen aus einem Sensor der Integration:
 *   type: custom:diabetes-live-liste
 *   entity: sensor.diabetes_live_verlauf     # Pflicht
 *   attribut: auswertungen                   # Liste oder einzelne Auswertung (z. B. nacht am Morgenbericht)
 *   kopf: "Seit dem Aufstehen: {zusammenfassung}"   # optional, {name} = Attribut der Entität
 *   nach_tagen: true                         # nach Datum gruppieren (Tagesbericht oben, Nacht unten)
 *   offen: neueste                           # neueste | keine
 *   offen_nur_ohne: sensor.diabetes_live_heute     # neueste nur offen, solange diese Entität nichts hat
 *   leer: "Noch keine Auswertungen gespeichert."
 *   ansicht: text                            # wie früher als Text statt der Bildansicht
 *   hilfe: false                             # ohne zugeklappte Erklärung (true = auch „Wichtig zu wissen“)
 *
 * Alle gespeicherten Tagesberichte (Liste der Tage):
 *   type: custom:diabetes-live-liste
 *   quelle: tagesberichte
 *   tage: 366                                # optional: höchstens so viele (ohne Angabe: alle)
 *   nach_monaten: true                       # die ersten `oben` Tage einzeln, ältere je Monat zum Aufklappen
 *   oben: 7
 *
 * Wird von der Integration automatisch geladen.
 */

(() => {
  const VERSION = "1.12.1";
  const HERKUNFT = "peBs Diabetes-Live-Auswertung";
  const TYP = "diabetes-live-liste";
  const DOMAIN = "diabetes_live_auswertung";
  const MORGENBERICHT = "sensor.diabetes_live_morgenbericht"; // ändert sich, sobald ein neuer Tagesbericht da ist
  const STATUS = "sensor.diabetes_live_status"; // Attribut schlaf_signal: das eingestellte Schlaf-Signal
  const WOCHENTAGE = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
  const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober",
    "November", "Dezember"];

  // Markdown als lesbarer Text (zum Kopieren, Teilen und Fragen)
  const ohneMarkdown = (t) => String(t || "")
    .replace(/<[^>]+>/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|\s)[*_](\S[^*_]*?)[*_](?=\s|$|[.,;:!?)])/g, "$1$2")
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1 ($2)")
    .replace(/^\s*[*+]\s+/gm, "- ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  const gueltig = (d) => d instanceof Date && !Number.isNaN(d.getTime());
  const zwei = (n) => String(n).padStart(2, "0");

  const formate = new Map();
  const format = (art, tz) => {
    const k = `${art}|${tz || ""}`;
    if (!formate.has(k)) {
      const opt = {
        tag: ["en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }],
        zeit: ["de-DE", { timeZone: tz, hour: "2-digit", minute: "2-digit" }],
        datum: ["de-DE", { timeZone: tz, day: "2-digit", month: "2-digit", year: "numeric" }],
      }[art];
      formate.set(k, new Intl.DateTimeFormat(opt[0], opt[1]));
    }
    return formate.get(k);
  };

  /** YYYY-MM-DD in der Zeitzone tz */
  const isoTag = (datum, tz) => format("tag", tz).format(datum);

  const tagVerschieben = (iso, tage) => {
    const [j, m, t] = iso.split("-").map(Number);
    return new Date(Date.UTC(j, m - 1, t + tage, 12)).toISOString().slice(0, 10);
  };

  const teile = (iso) => String(iso).split("-").map(Number);
  const ddmmyyyy = (iso) => {
    const [j, m, t] = teile(iso);
    return j && m && t ? `${zwei(t)}.${zwei(m)}.${j}` : String(iso);
  };
  const wochentag = (iso) => {
    const [j, m, t] = teile(iso);
    return j && m && t ? WOCHENTAGE[new Date(Date.UTC(j, m - 1, t, 12)).getUTCDay()] : "";
  };

  /** „Heute, 01.12.2026“, „Gestern, …“ oder „Sonntag, 29.11.2026“ */
  const tagUeberschrift = (iso, heute) => {
    if (!wochentag(iso)) return String(iso);
    if (iso === heute) return `Heute, ${ddmmyyyy(iso)}`;
    if (iso === tagVerschieben(heute, -1)) return `Gestern, ${ddmmyyyy(iso)}`;
    return `${wochentag(iso)}, ${ddmmyyyy(iso)}`;
  };

  const monatName = (ym) => {
    const [j, m] = teile(ym);
    return j && m >= 1 && m <= 12 ? `${MONATE[m - 1]} ${j}` : String(ym);
  };

  const zeit = (iso, tz) => {
    const d = new Date(iso || "");
    return gueltig(d) ? format("zeit", tz).format(d) : "";
  };

  const datumText = (iso, tz) => {
    const d = new Date(iso || "");
    return gueltig(d) ? format("datum", tz).format(d) : "";
  };

  const tagVon = (e) => e.datum || String(e.beginn || "").slice(0, 10);

  /** Zeile zum Antippen: „Mittagessen · 13:09–13:54 · ok“ oder „Tagesbericht 30.11.2026 · gut“ */
  const titel = (e, tz) => {
    const bewertung = e.bewertung ? ` · ${e.bewertung}` : "";
    if (e.art === "tag") return `Tagesbericht ${datumText(e.beginn, tz)}${bewertung}`;
    const von = zeit(e.beginn, tz);
    const bis = zeit(e.ende, tz);
    const zeitraum = von ? ` · ${von}${bis ? `–${bis}` : ""}` : "";
    return `${e.name || "Auswertung"}${zeitraum}${bewertung}`;
  };

  /** In der Liste der Tage: „Montag, 30.11.2026 · gut“ */
  const tagTitel = (e) => {
    const iso = tagVon(e);
    const wt = wochentag(iso);
    return `${wt ? `${wt}, ` : ""}${ddmmyyyy(iso)}${e.bewertung ? ` · ${e.bewertung}` : ""}`;
  };

  /** Zweite Zeile: „73 % im Ziel · 0 % unter 70 · Ø 146 · 5 von 5 Zielen“ */
  const tagUnter = (e) => String(e.titel || "").replace(/^\s*\d{1,2}\.\d{1,2}\.?\s*:\s*/, "");

  const schluessel = (e) => `${e.art || "?"}|${e.beginn || e.titel || ""}`;

  /** Gruppen in Anzeigereihenfolge: neueste zuerst; je Tag Tagesbericht oben, Nacht unten */
  const ordnen = (liste, nachTagen) => {
    const nachBeginn = (a, b) => String(b.beginn || "").localeCompare(String(a.beginn || ""));
    if (!nachTagen) return [{ tag: null, eintraege: [...liste].sort(nachBeginn) }];
    const rang = (e) => (e.art === "tag" ? 0 : e.art === "nacht" ? 2 : 1);
    const tage = [...new Set(liste.map(tagVon))].sort().reverse();
    return tage.map((tag) => ({
      tag,
      eintraege: liste.filter((e) => tagVon(e) === tag).sort((a, b) => rang(a) - rang(b) || nachBeginn(a, b)),
    }));
  };

  /** Liste der Tage: die neuesten ``oben`` einzeln, ältere je Monat */
  const monatsGruppen = (liste, oben) => {
    const sortiert = [...liste].sort((a, b) => tagVon(b).localeCompare(tagVon(a)));
    const monate = [];
    for (const e of sortiert.slice(oben)) {
      const ym = tagVon(e).slice(0, 7);
      if (!monate.length || monate[monate.length - 1].monat !== ym) monate.push({ monat: ym, eintraege: [] });
      monate[monate.length - 1].eintraege.push(e);
    }
    return { einzeln: sortiert.slice(0, oben), monate };
  };

  /** „23 Tage · Ø 74 % im Ziel“ */
  const monatUnter = (g) => {
    const n = g.eintraege.length;
    const werte = g.eintraege.map((e) => Number(e.im_ziel)).filter((x) => Number.isFinite(x));
    const text = [`${n} ${n === 1 ? "Tag" : "Tage"}`];
    if (werte.length) text.push(`Ø ${Math.round(werte.reduce((s, x) => s + x, 0) / werte.length)} % im Ziel`);
    return text.join(" · ");
  };

  // Das Markdown von Home Assistant (ha-markdown) wird mit der Markdown-Karte geladen.
  let markdownLaden = null;
  const markdownBereit = () => {
    if (typeof customElements === "undefined") return Promise.resolve(false);
    if (customElements.get("ha-markdown")) return Promise.resolve(true);
    if (!markdownLaden) {
      markdownLaden = (async () => {
        try {
          if (window.loadCardHelpers) {
            const helfer = await window.loadCardHelpers();
            helfer.createCardElement({ type: "markdown", content: " " });
          }
        } catch (err) {
          /* dann eben ohne */
        }
        return Promise.race([
          customElements.whenDefined("ha-markdown").then(() => true),
          new Promise((r) => setTimeout(() => r(false), 5000)),
        ]);
      })();
    }
    return markdownLaden;
  };

  const STIL = `
    :host { display: block; }
    ha-card { padding: 12px 16px; font-size: var(--ha-font-size-m, 14px); color: var(--primary-text-color); }
    .kopf, .hinweis { color: var(--secondary-text-color); line-height: 20px; padding: 4px 0; }
    .fehler { color: var(--error-color, #db4437); }
    .tag { font-weight: 600; line-height: 20px; margin: 20px 0 2px; }
    .tag.erste { margin-top: 6px; }
    summary {
      display: flex; align-items: center; gap: 6px;
      list-style: none; cursor: pointer; user-select: none; -webkit-user-select: none;
      -webkit-tap-highlight-color: transparent;
      padding: 4px 0; line-height: 20px; font-weight: 500;
    }
    summary::-webkit-details-marker { display: none; }
    summary::marker { content: ""; }
    summary:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; border-radius: 6px; }
    .pfeil {
      --mdc-icon-size: 24px; flex: none; margin-left: -5px; color: var(--primary-color);
      transition: transform 150ms ease;
    }
    details[open] > summary .pfeil { transform: rotate(90deg); }
    details > summary > .pfeil, .b-mehr > summary > ha-icon { display: none; } /* ab 1.12.0: der Doppelpfeil kommt vom Baustein PebsKlappen */
    .kopf.hk-kopf > span:first-child { flex: 1; min-width: 0; }
    .symbol { --mdc-icon-size: 20px; flex: none; }
    .titel { min-width: 0; display: flex; flex-direction: column; }
    .unter { font-weight: 400; font-size: 12px; line-height: 16px; color: var(--secondary-text-color); }
    details.monat > summary { font-weight: 600; }
    .monat-inhalt { padding: 0 0 6px 14px; }
    .inhalt { padding: 4px 0 18px; }
    .roh { white-space: pre-wrap; }
    /* Kleines Fragezeichen am Abschnitt (gleich in allen peBs-Karten mit Abschnitts-Erklärungen) */
    .hk-knopf { flex: none; align-self: center; width: 40px; height: 40px; margin: -9px -8px -9px auto; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--success-color, #43a047); cursor: pointer; display: inline-grid; place-items: center; font: inherit; vertical-align: middle; }
    .hk-knopf ha-icon, h2 .hk-knopf ha-icon, h3 .hk-knopf ha-icon, h4 .hk-knopf ha-icon { --mdc-icon-size: 22px; color: var(--success-color, #43a047); }
    .hk-knopf:hover, .hk-knopf:focus-visible { background: color-mix(in srgb, var(--success-color, #43a047) 18%, transparent); outline: none; }
    .hk-kopf { display: flex; align-items: center; gap: 6px; }
    .hk-text { margin: 6px 0 8px; border: 2px solid var(--success-color, #43a047); border-radius: 10px; overflow: hidden; background: color-mix(in srgb, var(--success-color, #43a047) 9%, var(--card-background-color, #fff)); font-weight: 400; text-align: left; }
    .hk-text[hidden] { display: none; }
    .hk-inhalt { padding: 8px 12px; font-size: 13px; line-height: 1.45; color: var(--primary-text-color); }
    .hk-inhalt ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; } .hk-inhalt p { margin: 6px 0 0; } .hk-inhalt b { font-weight: 600; }
    .hk-zu { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 26px; margin: 0; padding: 2px 12px; border: 0; border-radius: 0; background: var(--success-color, #43a047); color: #fff; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; text-align: left; --mdc-icon-size: 16px; }
    .hk-zu ha-icon { color: #fff; --mdc-icon-size: 16px; }
    details.pebs-hilfe { border: 1px dashed var(--divider-color); border-radius: 10px; padding: 2px 10px 6px; margin: 0 0 8px; }
    details.pebs-hilfe > summary { color: var(--primary-color); font-size: .92em; gap: 6px; }
    details.pebs-hilfe > summary ha-icon { --mdc-icon-size: 18px; flex: none; }
    .pebs-hilfe-text { font-size: .9em; line-height: 1.45; padding-top: 4px; }
    .pebs-hilfe-text ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; }
    .pebs-hilfe-text p { margin: 6px 0 0; }
    .pebs-hilfe-text b { font-weight: 600; }
  `;

  // ------------------------------------------------------------------ Bildansicht einer Auswertung

  const BILD_HILFE = "<b>Bildansicht (neu in 1.9):</b> Der Ring zeigt die Zeit im Ziel (70–180). In der Kurve ist der Zielbereich grün hinterlegt; blau = im Ziel, orange = über 180, rot = unter 70. Jeder Grund hat ein Icon und ein Schlagwort, der Tipp dazu steht grün darunter. Farben der Bewertung: grün = gut und ok, orange = auffällig, rot = kritisch. Kopieren, Teilen und Fragen geben weiterhin den ganzen Text weiter. Lieber wieder Text? In der Karte <b>ansicht: text</b> eintragen.";

  // Ursache → Icon und Schlagwort
  const GRUND = {
    spaet_eingegeben: ["mdi:clock-alert-outline", "Zu spät eingegeben"],
    nicht_eingegeben: ["mdi:food-off-outline", "Essen ohne Eingabe"],
    bolus_reduziert: ["mdi:needle", "Bolus gekürzt"],
    starker_anstieg: ["mdi:trending-up", "Starker Anstieg"],
    nachschlag: ["mdi:silverware-fork-knife", "Zwei Mahlzeiten kurz hintereinander"],
    hoch_gestartet: ["mdi:stairs-up", "Schon hoch gestartet"],
    korrektur_hypo: ["mdi:trending-down", "Unterzucker nach Korrektur"],
    hypo_nach_mahlzeit: ["mdi:trending-down", "Unterzucker nach dem Essen"],
    hand_bolus: ["mdi:hand-back-right-outline", "Bolus von Hand"],
    rebound: ["mdi:chart-bell-curve", "Hoch nach Hypo-KH"],
    sensor: ["mdi:access-point-off", "Sensor unterbrochen"],
    loop_aus: ["mdi:sync-off", "Loop war pausiert"],
    lange_hoch: ["mdi:timer-alert-outline", "Lange über 250"],
    spaet_gegessen: ["mdi:food", "Spät gegessen"],
    viel_iob_bett: ["mdi:bed-clock", "Viel aktives Insulin im Bett"],
    kompression: ["mdi:bed", "Auf dem Sensor gelegen"],
    sport: ["mdi:run", "Sport"],
    dawn: ["mdi:weather-sunset-up", "Anstieg am frühen Morgen"],
    hypo_ohne_grund: ["mdi:help-circle-outline", "Unterzucker ohne klaren Grund"],
    sensor_neu: ["mdi:new-box", "Frischer Sensor"],
  };

  const zahl = (x, stellen = 1) => {
    const n = x === null || x === undefined || x === "" ? NaN : Number(x);
    return Number.isFinite(n) ? n.toLocaleString("de-DE", { maximumFractionDigits: stellen }) : "–";
  };
  const da = (x) => x !== null && x !== undefined && Number.isFinite(Number(x));

  /** 85 → „1 h 25 min“ */
  const dauer = (minuten) => {
    if (!da(minuten)) return "–";
    const m = Math.round(Number(minuten));
    const h = Math.floor(m / 60);
    return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
  };

  const farbe = (f) => (/^#[0-9a-f]{3,8}$/i.test(String(f)) ? f : "#757575");
  const NOTE_FARBE = { 1: "#2e7d32", 2: "#558b2f", 3: "#ef6c00", 4: "#c62828" };
  const wertKlasse = (v) => (!da(v) ? "" : v < 70 ? "w-tief" : v > 250 ? "w-sehrhoch" : v > 180 ? "w-hoch" : "w-ziel");
  const icon = (i) => `<ha-icon icon="${esc(i)}"></ha-icon>`;

  const phasenIcon = (e) => {
    if (e.art === "tag") return "mdi:calendar-check";
    if (e.art === "nacht") return "mdi:weather-night";
    if (e.art === "morgen") return "mdi:weather-sunset-up";
    const n = String(e.name || "").toLowerCase();
    if (n.includes("frühstück")) return "mdi:coffee";
    if (n.includes("mittagessen")) return "mdi:silverware-fork-knife";
    if (n.includes("abendessen")) return "mdi:pasta";
    if (e.art === "mahlzeit") return "mdi:food-apple";
    return n.includes("abend") ? "mdi:weather-sunset-down" : "mdi:clock-outline";
  };

  /** Kopfbild je Tageszeit: Farbverlauf und eine kleine Landschaft */
  const szene = (e) => {
    const huegel = (a, b) => `<path d="M0 96 Q90 58 190 88 T400 70 V130 H0Z" fill="${a}"/><path d="M0 112 Q120 84 240 108 T400 96 V130 H0Z" fill="${b}"/>`;
    const sonne = (x, y) => `<circle cx="${x}" cy="${y}" r="34" fill="#fff" opacity=".12"/><circle cx="${x}" cy="${y}" r="22" fill="#ffd54f"/>`;
    const sterne = [[205, 18], [250, 40], [292, 16], [318, 52], [378, 60], [228, 62], [384, 14]]
      .map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i % 2 ? 1.4 : 2.2}" fill="#fff" opacity=".85"/>`).join("");
    if (e.art === "nacht") {
      return ["nacht", `${sterne}<path d="M352 18a22 22 0 1 0 18 34a18 18 0 1 1 -18 -34z" fill="#ffe082"/>${huegel("#1c2458", "#141a42")}`];
    }
    if (e.art === "mahlzeit") {
      return ["essen", `<circle cx="338" cy="66" r="42" fill="#fff" opacity=".92"/><circle cx="338" cy="66" r="29" fill="#e0f2f1"/>`
        + `<path d="M322 72q4-20 24-20q-2 20-24 20z" fill="#66bb6a"/><circle cx="350" cy="74" r="8" fill="#ef5350"/><circle cx="335" cy="80" r="6" fill="#ffb74d"/>`
        + `<path d="M280 36v16m5-16v16m5-16v16m-10 0q5 8 10 0m-5 4v40M390 36q-8 10-6 28h6zm0 28v32" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round" opacity=".9"/>`];
    }
    const abends = String(e.name || "").toLowerCase().includes("abend");
    if (abends) return ["abend", sonne(330, 78) + huegel("#5b2a63", "#42204f")];
    if (e.art === "morgen") return ["morgen", sonne(330, 70) + huegel("#8d3f1f", "#6f3018")];
    return ["tag", `${sonne(340, 38)}<g fill="#fff" opacity=".55"><circle cx="258" cy="42" r="11"/><circle cx="273" cy="36" r="14"/><circle cx="289" cy="43" r="10"/><rect x="250" y="41" width="48" height="12" rx="6"/></g>${huegel("#0f5a63", "#0b454d")}`];
  };

  const ring = (prozent) => {
    const p = da(prozent) ? Math.max(0, Math.min(100, Number(prozent))) : 0;
    const u = 2 * Math.PI * 34;
    return `<div class="b-ring"><svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="34" class="b-spur"/>`
      + (p > 0 ? `<circle cx="40" cy="40" r="34" class="b-bogen" stroke-dasharray="${((u * p) / 100).toFixed(1)} ${u.toFixed(1)}" transform="rotate(-90 40 40)"/>` : "")
      + `</svg><div><b>${da(prozent) ? `${zahl(prozent, 0)} %` : "–"}</b><span>im Ziel</span></div></div>`;
  };

  let kurvenNr = 0;
  /** Glukosekurve; Beschriftung als HTML darüber, damit sie auf dem Handy gleich groß bleibt */
  const kurveHtml = (e, tz) => {
    const b = e.bild;
    const p = (b.kurve || []).filter((x) => Array.isArray(x) && da(x[0]) && da(x[1])).map((x) => [Number(x[0]), Number(x[1])]);
    if (p.length < 3) return "";
    const lang = (new Date(e.ende) - new Date(e.beginn)) / 60000;
    const ende = Math.max(p[p.length - 1][0], Number.isFinite(lang) ? lang : 0) || 1;
    // Die gespeicherte Kurve ist ausgedünnt: Spitze und Tiefstwert der Phase an der nächsten Stelle genau einsetzen
    const iMax = p.reduce((s, x, i) => (x[1] > p[s][1] ? i : s), 0);
    const iMin = p.reduce((s, x, i) => (x[1] < p[s][1] ? i : s), 0);
    if (da(b.werte.max)) p[iMax][1] = Math.max(p[iMax][1], b.werte.max);
    if (da(b.werte.min)) p[iMin][1] = Math.min(p[iMin][1], b.werte.min);
    const oben = Math.max(210, p[iMax][1] + 25);
    const unten = Math.min(50, p[iMin][1] - 15);
    const X = (m) => (m / ende) * 1000;
    const Y = (v) => ((oben - v) / (oben - unten)) * 100;
    const luecke = e.art === "tag" ? 75 : 45;
    const d = p.map((x, i) => `${i && x[0] - p[i - 1][0] <= luecke ? "L" : "M"}${X(x[0]).toFixed(1)} ${Y(x[1]).toFixed(2)}`).join("");
    const nr = ++kurvenNr;
    const [y180, y70] = [Y(180), Y(70)];
    const teil = (name, y, h) => `<clipPath id="b${nr}${name}"><rect x="-10" y="${y.toFixed(2)}" width="1020" height="${Math.max(0, h).toFixed(2)}"/></clipPath>`
      + `<path d="${d}" class="b-linie b-${name}" clip-path="url(#b${nr}${name})"/>`;
    const marke = (i, art) => {
      const x = X(p[i][0]) / 10;
      return `<i class="b-punkt ${wertKlasse(p[i][1])}" style="left:${x.toFixed(1)}%;top:${Y(p[i][1]).toFixed(1)}%"></i>`
        + `<span class="b-marke ${art} ${wertKlasse(p[i][1])}" style="left:${Math.max(5, Math.min(95, x)).toFixed(1)}%;top:${Y(p[i][1]).toFixed(1)}%">${zahl(p[i][1], 0)}</span>`;
    };
    const um = (m) => zeit(new Date(new Date(e.beginn).getTime() + m * 60000).toISOString(), tz);
    const zeiten = Number.isFinite(lang) ? `<div class="b-zeiten">${[0, 0.25, 0.5, 0.75, 1].map((x) => `<span>${esc(um(ende * x))}</span>`).join("")}</div>` : "";
    return `<div class="b-kurve"><div class="b-flaeche"><div class="b-band" style="top:${y180.toFixed(1)}%;height:${(y70 - y180).toFixed(1)}%"></div>`
      + `<svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label="Glukosekurve">`
      + teil("hoch", -10, y180 + 10) + teil("ziel", y180, y70 - y180) + teil("tief", y70, 120 - y70) + "</svg>"
      + `<em style="top:${y180.toFixed(1)}%">180</em><em style="top:${y70.toFixed(1)}%">70</em>${marke(iMax, "auf")}${marke(iMin, "ab")}</div>${zeiten}</div>`;
  };

  /** Verteilung der Zeit: unter 54 bis über 250 */
  const verteilungHtml = (w) => {
    if (!da(w.im_ziel) || !da(w.unter) || !da(w.ueber)) return "";
    const us = w.unter_schwer || 0;
    const os = w.ueber_schwer || 0;
    const t = [["v1", "unter 54", us], ["v2", "54–69", w.unter - us], ["v3", "im Ziel", w.im_ziel], ["v4", "181–250", w.ueber - os], ["v5", "über 250", os]]
      .filter((x) => x[2] > 0.04);
    return `<div class="b-balken">${t.map(([k, , v]) => `<i class="${k}" style="flex:${v.toFixed(1)} 0 0"></i>`).join("")}</div>`
      + `<div class="b-legende">${t.map(([k, n, v]) => `<span><i class="${k}"></i>${n} <b>${zahl(v)} %</b></span>`).join("")}</div>`;
  };

  const abschnitt = (i, titelText, inhalt, klasse = "") =>
    inhalt ? `<section class="b-teil ${klasse}"><h4>${icon(i)}<span>${esc(titelText)}</span></h4>${inhalt}</section>` : "";

  const kachel = (i, wert, name, klasse = "") =>
    `<div class="b-kachel ${klasse}">${icon(i)}<b>${esc(wert)}</b><span>${esc(name)}</span></div>`;

  const grundHtml = (g) => {
    const [i, wort] = GRUND[g.code] || ["mdi:information-outline", "Auffällig"];
    return `<div class="b-grund"><div class="b-gicon">${icon(i)}</div><div class="b-gtext"><b>${esc(wort)}</b><p>${esc(g.text)}</p>`
      + (g.tipp ? `<div class="b-tipp">${icon("mdi:lightbulb-on-outline")}<span>${esc(g.tipp)}</span></div>` : "") + "</div></div>";
  };

  const gruendeHtml = (liste, id, offen) => {
    // Gründe mit Tipp zuerst, höchstens drei – der Rest zugeklappt
    const sortiert = [...liste.filter((g) => g.tipp), ...liste.filter((g) => !g.tipp)];
    const rest = sortiert.slice(3);
    const k = `mehr|${id}`;
    return sortiert.slice(0, 3).map(grundHtml).join("")
      + (rest.length ? `<details class="b-mehr" data-hilfe="${esc(k)}"${offen?.has?.(k) ? " open" : ""}><summary>${icon("mdi:chevron-down")}<span>${rest.length} ${rest.length === 1 ? "weiterer Grund" : "weitere Gründe"}</span></summary>${rest.map(grundHtml).join("")}</details>` : "");
  };

  const wegHtml = (stationen) => `<div class="b-weg">${stationen.filter((s) => da(s[2])).map(([i, name, wert, unter]) =>
    `<div class="b-station">${icon(i)}<span>${esc(name)}</span><b class="${wertKlasse(wert)}">${zahl(wert, 0)}</b>${unter ? `<small>${esc(unter)}</small>` : ""}</div>`)
    .join(`<ha-icon class="b-pfeil" icon="mdi:arrow-right"></ha-icon>`)}</div>`;

  const handHtml = (liste, tz) => (liste || []).map((h) => `<div class="b-zeile">${icon("mdi:needle")}<span><b>${zahl(h.ie, 2)} IE um ${esc(zeit(h.zeit, tz))}</b>`
    + `${da(h.wert) ? ` bei ${zahl(h.wert, 0)}` : ""}${h.aktiv ? ` · schon ${zahl(h.aktiv)} IE aktiv` : ""}`
    + `${da(h.nach_2h) ? ` · nach 2 h ${zahl(h.nach_2h, 0)}` : ""}${da(h.tiefster) ? ` · danach tiefster Wert <b class="${wertKlasse(h.tiefster)}">${zahl(h.tiefster, 0)}</b>` : ""}</span></div>`).join("");

  const listeHtml = (i, texte) => (texte || []).map((t) => `<div class="b-zeile">${icon(i)}<span>${esc(t)}</span></div>`).join("");

  const kopfHtml = (e, zeile, gross, unter) => {
    const [art, bild] = szene(e);
    return `<div class="b-kopf b-${art}"><svg class="b-szene" viewBox="0 0 400 130" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">${bild}</svg>`
      + `${ring(e.bild.werte.im_ziel)}<div class="b-ktext"><span>${esc(zeile)}</span><b>${esc(gross)}</b>${unter ? `<small>${unter}</small>` : ""}</div></div>`;
  };

  const ZIELE = {
    im_ziel: ["mdi:target", "Im Zielbereich", "über 70 %", "im_ziel"],
    unter: ["mdi:arrow-down-bold", "Unter 70", "unter 4 %", "unter"],
    unter_schwer: ["mdi:alert-octagon-outline", "Unter 54", "unter 1 %", "unter_schwer"],
    ueber_schwer: ["mdi:arrow-up-bold", "Über 250", "unter 5 %", "ueber_schwer"],
    cv: ["mdi:sine-wave", "Schwankung", "höchstens 36 %", "cv"],
  };

  const tagBild = (e, tz) => {
    const b = e.bild;
    const w = b.werte;
    const erreicht = b.ziele_erreicht || 0;
    const diff = da(b.im_ziel_7_tage) && da(w.im_ziel) ? Math.round(w.im_ziel - b.im_ziel_7_tage) : null;
    const vergleich = diff === null ? "" : diff === 0 ? "Im Ziel wie an den Tagen davor"
      : `${Math.abs(diff)} Punkte ${diff > 0 ? "besser" : "weniger"} als an den Tagen davor (${zahl(b.im_ziel_7_tage, 0)} %)`;
    const punkte = `<span class="b-punkte">${[0, 1, 2, 3, 4].map((i) => icon(i < erreicht ? "mdi:star" : "mdi:star-outline")).join("")}</span>`;
    const ins = b.insulin;
    const anteile = [["i1", "Basal", ins.basal], ["i2", "Mahlzeiten", ins.bolus_mahlzeit], ["i3", "Automatische Korrekturen", ins.bolus_auto], ["i4", "Von Hand", ins.bolus_hand]]
      .filter((x) => x[2] > 0);
    const gmiDiff = da(b.gmi) && da(b.gmi_vorher) ? Math.round((b.gmi - b.gmi_vorher) * 100) / 100 : null;
    return kopfHtml(e, "Ziele des Tages", da(w.im_ziel) ? `${erreicht} von 5 erreicht` : "Keine Werte", punkte + (vergleich ? `<br>${esc(vergleich)}` : ""))
      + abschnitt("mdi:chart-line", "So lief der Tag", kurveHtml(e, tz) + verteilungHtml(w))
      + abschnitt("mdi:rocket-launch-outline", "Das bringt am meisten", (b.hebel || []).map(grundHtml).join(""), "b-wichtig")
      + abschnitt("mdi:timeline-clock-outline", "Phasen", (b.phasen || []).length
        ? `<div class="b-phasen">${b.phasen.map((p) => `<div style="--note:${NOTE_FARBE[p.note] || "#757575"}">${icon(phasenIcon(p))}<b>${esc(p.name)}</b><span>${esc(zeit(p.beginn, tz))}</span><em>${esc(p.bewertung)}</em></div>`).join("")}</div>` : "")
      + abschnitt("mdi:flag-checkered", "Die 5 Ziele", b.ziele && da(w.im_ziel) ? `<div class="b-ziele">${Object.entries(ZIELE).filter(([k]) => b.ziele[k]).map(([k, [i, name, ziel, feld]]) =>
        `<div class="${b.ziele[k].ok ? "ja" : "nein"}">${icon(i)}<span>${name}<small>Ziel ${ziel}</small></span><b>${zahl(w[feld])} %</b>${icon(b.ziele[k].ok ? "mdi:check-circle" : "mdi:close-circle")}</div>`).join("")}</div>` : "")
      + abschnitt("mdi:needle", `Insulin: ${zahl(ins.gesamt)} IE`, anteile.length
        ? `<div class="b-balken">${anteile.map(([k, , v]) => `<i class="${k}" style="flex:${v} 0 0"></i>`).join("")}</div>`
          + `<div class="b-legende">${anteile.map(([k, n, v]) => `<span><i class="${k}"></i>${n} <b>${zahl(v)} IE</b></span>`).join("")}</div>` + handHtml(b.hand_boli, tz) : "")
      + abschnitt("mdi:clipboard-pulse-outline", "Auf einen Blick", `<div class="b-kacheln">`
        + kachel("mdi:water", zahl(w.mittel, 0), "Ø mg/dL")
        + kachel("mdi:silverware-fork-knife", `${zahl(b.kh || 0, 0)} g`, `KH in ${b.mahlzeiten || 0} ${b.mahlzeiten === 1 ? "Mahlzeit" : "Mahlzeiten"}`)
        + kachel("mdi:cube-outline", b.hypo_kh_anzahl ? `${zahl(b.hypo_kh, 0)} g` : "keine", b.hypo_kh_anzahl ? `Hypo-KH (${b.hypo_kh_anzahl}×)` : "Hypo-KH")
        + (da(b.gmi) ? kachel("mdi:test-tube", `${zahl(b.gmi)} %`, `GMI, 14 Tage${gmiDiff === null ? "" : gmiDiff ? ` (${gmiDiff > 0 ? "+" : "−"}${zahl(Math.abs(gmiDiff), 2)})` : " (±0)"}`) : "")
        + `</div>${da(b.gmi) ? `<div class="b-klein">GMI = geschätzter HbA1c aus 14 Tagen. Der echte HbA1c ändert sich an einem Tag nicht messbar.</div>` : ""}`);
  };

  const phasenBild = (e, tz, offen) => {
    const b = e.bild;
    const w = b.werte;
    const mz = b.mahlzeit || {};
    const info = b.mahlzeit_info || {};
    const n = b.nacht || {};
    const vor = n.vorlauf || {};
    const gruende = b.gruende || [];
    const zeitraum = `${e.name || "Auswertung"} · ${zeit(e.beginn, tz)}–${zeit(e.ende, tz)}`;
    const gross = !da(w.im_ziel) ? "Keine Werte" : gruende.length ? (GRUND[gruende[0].code] || [0, "Auffällig"])[1]
      : e.note === 1 ? "Gut gelaufen" : String(e.kurz || "Im Rahmen").replace(/\.$/, "");
    let unter = "";
    let weg = "";
    let davor = "";
    if (e.art === "mahlzeit") {
      unter = info.eingegeben ? `${zahl(info.kh, 0)} g KH eingegeben · Bolus ${zahl(info.bolus)} IE${info.zweigeteilt ? " (zweigeteilt)" : ""}` : "Ohne Eingabe erkannt (schneller Anstieg)";
      weg = wegHtml([
        ["mdi:silverware-fork-knife", "Start", mz.start],
        ["mdi:summit", "Spitze", mz.spitze, da(mz.spitze_nach_min) ? `nach ${dauer(mz.spitze_nach_min)}` : ""],
        ...(da(mz.zurueck_min) ? [] : [["mdi:flag-outline", "Danach", mz.wert_nach_fenster, `nach ${dauer(mz.fenster_min)}`]]),
      ]);
      if (mz.zurueck_min === 0) weg += `<div class="b-gutzeile">${icon("mdi:check-circle")}<span>Immer unter 140 geblieben</span></div>`;
      else if (da(mz.zurueck_min)) weg += `<div class="b-gutzeile">${icon("mdi:flag-checkered")}<span>Nach ${dauer(mz.zurueck_min)} wieder unter 140</span></div>`;
    } else if (e.art === "nacht") {
      unter = da(n.schlaf_min) ? `${dauer(n.schlaf_min)} geschlafen · erkannt über: ${n.quelle || "–"}` : "";
      weg = wegHtml([["mdi:bed", "Ins Bett", n.bett_wert], ["mdi:arrow-collapse-down", "Tiefster", w.min], ["mdi:weather-sunset-up", "Aufgewacht", n.wach_wert]]);
      const m = (vor.mahlzeiten || []).slice(-1)[0];
      davor = (m ? kachel("mdi:food", zeit(m.zeit, tz), `Letzte Mahlzeit (${zahl(m.kh, 0)} g)`) : "")
        + (da(vor.max) ? kachel("mdi:chart-line", `${zahl(vor.min, 0)}–${zahl(vor.max, 0)}`, "Werte") : "")
        + (vor.korrekturen ? kachel("mdi:autorenew", `${zahl(vor.korrekturen)} IE`, "Automatische Korrektur") : "")
        + (vor.hand ? kachel("mdi:needle", `${zahl(vor.hand)} IE`, "Von Hand") : "")
        + (da(n.iob_bett) ? kachel("mdi:bed-clock", `${zahl(n.iob_bett)} IE`, "Aktiv beim Schlafengehen") : "");
    }
    const schonGezeigt = new Set(gruende.map((g) => g.tipp).filter(Boolean));
    const tipps = (b.tipps || []).filter((t) => !schonGezeigt.has(t));
    return kopfHtml(e, zeitraum, gross, esc(unter))
      + abschnitt("mdi:chart-line", "Verlauf", kurveHtml(e, tz) + weg)
      + (da(w.im_ziel) ? `<div class="b-kacheln">`
        + kachel("mdi:arrow-down-bold", dauer(w.min_unter), "unter 70", w.min_unter > 0 ? "k-tief" : "k-gut")
        + kachel("mdi:arrow-up-bold", dauer(w.min_ueber), "über 180", w.min_ueber > 0 ? "k-hoch" : "k-gut")
        + kachel("mdi:swap-vertical", `${zahl(w.min, 0)}–${zahl(w.max, 0)}`, "tiefster – höchster")
        + kachel("mdi:needle", `${zahl(b.insulin.gesamt)} IE`, "Insulin")
        + (b.hypo_kh_anzahl ? kachel("mdi:cube-outline", `${zahl(b.hypo_kh, 0)} g`, `Hypo-KH (${b.hypo_kh_anzahl}×)`) : "") + "</div>" : "")
      + abschnitt("mdi:magnify", "Warum – und was hilft", gruendeHtml(gruende, schluessel(e), offen), "b-wichtig")
      + abschnitt("mdi:information-outline", "Hinweis", listeHtml("mdi:circle-small", b.hinweise))
      + abschnitt("mdi:lightbulb-on-outline", "Tipp", listeHtml("mdi:check", tipps), "b-gruen")
      + abschnitt("mdi:history", "Die 4 Stunden davor", davor && `<div class="b-kacheln">${davor}</div>`)
      + abschnitt("mdi:needle", "Bolus von Hand", handHtml(b.hand_boli, tz))
      + abschnitt("mdi:stethoscope", "Fürs Diabetesteam", listeHtml("mdi:comment-question-outline", b.team), "b-team");
  };

  /** Eine Auswertung als Bildansicht (HTML) */
  const bildHtml = (e, tz, offen) => {
    const x = { ...e, bild: { ...e.bild, werte: e.bild.werte || {}, insulin: e.bild.insulin || {} } };
    return `<div class="bild">${x.art === "tag" ? tagBild(x, tz) : phasenBild(x, tz, offen)}</div>`;
  };

  const BILD_STIL = `
    .tag { display: flex; align-items: center; gap: 8px; }
    .tag ha-icon { --mdc-icon-size: 18px; color: var(--primary-color); }
    .tag::after { content: ""; flex: 1; height: 1px; background: var(--divider-color); }
    .bunt > summary { padding: 7px 0; gap: 8px; }
    .bunt > summary .titel { flex: 1; }
    .bunt > summary .pfeil { margin-right: -4px; }
    .rund { flex: none; width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center;
      background: color-mix(in srgb, var(--note) 16%, transparent); color: var(--note); --mdc-icon-size: 20px; }
    .pille { flex: none; display: inline-flex; align-items: center; gap: 4px; font-size: 12px; line-height: 16px; font-weight: 600;
      padding: 3px 9px 3px 6px; border-radius: 99px; background: color-mix(in srgb, var(--note) 16%, transparent); --mdc-icon-size: 15px; }
    .pille ha-icon { color: var(--note); }
    .bild { --gut: #2e9e4f; --hoch: #ef6c00; --sehrhoch: #d84315; --tief: #d32f2f; --blau: #4269d0;
      --flaeche: color-mix(in srgb, var(--primary-text-color) 5%, transparent);
      display: flex; flex-direction: column; gap: 18px; padding: 4px 0 14px; line-height: 1.4; }
    .bild ha-icon { flex: none; }
    .b-kopf { position: relative; overflow: hidden; border-radius: 16px; color: #fff; display: flex; align-items: center; gap: 14px; padding: 16px; min-height: 104px; }
    .b-tag { background: linear-gradient(120deg, #14507e, #1f7fa8); } .b-nacht { background: linear-gradient(120deg, #1a2050, #35408c); }
    .b-morgen { background: linear-gradient(120deg, #8a3c12, #c8641c); } .b-abend { background: linear-gradient(120deg, #4a2259, #a8455f); }
    .b-essen { background: linear-gradient(120deg, #0d5a4d, #1c8571); }
    .b-szene { position: absolute; inset: 0; width: 100%; height: 100%; opacity: .55; }
    .b-ring { position: relative; flex: none; width: 88px; height: 88px; border-radius: 50%; background: rgba(0,0,0,.28); }
    .b-ring svg { width: 100%; height: 100%; } .b-ring circle { fill: none; stroke-width: 7; }
    .b-spur { stroke: rgba(255,255,255,.25); } .b-bogen { stroke: #9be7a5; stroke-linecap: round; }
    .b-ring div { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
    .b-ring b { font-size: 20px; line-height: 22px; } .b-ring span { font-size: 11px; line-height: 13px; }
    .b-ktext { position: relative; min-width: 0; display: flex; flex-direction: column; gap: 2px; text-shadow: 0 1px 3px rgba(0,0,0,.6); }
    .b-ktext > span { font-size: 13px; } .b-ktext > b { font-size: 20px; line-height: 25px; } .b-ktext > small { font-size: 13px; line-height: 18px; }
    .b-punkte { color: #ffd54f; --mdc-icon-size: 20px; }
    .b-teil h4 { display: flex; align-items: center; gap: 8px; margin: 0 0 10px; font-size: 16px; font-weight: 600; line-height: 22px; }
    .b-teil h4 ha-icon { --mdc-icon-size: 22px; color: var(--primary-color); }
    .b-wichtig h4 ha-icon { color: var(--hoch); }
    .b-kurve { margin-bottom: 12px; }
    .b-flaeche { position: relative; height: 150px; border-radius: 12px; background: var(--flaeche); }
    .b-flaeche svg { position: absolute; inset: 0; width: 100%; height: 100%; }
    .b-band { position: absolute; left: 0; right: 0; background: color-mix(in srgb, var(--gut) 14%, transparent); border: dashed color-mix(in srgb, var(--gut) 60%, transparent); border-width: 1px 0; box-sizing: border-box; }
    .b-linie { fill: none; stroke-width: 2.5; vector-effect: non-scaling-stroke; stroke-linejoin: round; stroke-linecap: round; }
    .b-hoch { stroke: var(--hoch); } .b-ziel { stroke: var(--blau); } .b-tief { stroke: var(--tief); }
    .b-flaeche em { position: absolute; right: 6px; transform: translateY(-100%); font-style: normal; font-size: 11px; line-height: 13px; padding: 0 3px; border-radius: 4px; color: var(--secondary-text-color); background: color-mix(in srgb, var(--card-background-color, #fff) 82%, transparent); }
    .b-punkt { position: absolute; width: 9px; height: 9px; margin: -4.5px; border-radius: 50%; background: var(--w, var(--blau)); box-shadow: 0 0 0 2px var(--card-background-color, #fff); }
    .b-marke { position: absolute; font-size: 13px; font-weight: 700; line-height: 16px; transform: translate(-50%, -24px); }
    .b-marke.ab { transform: translate(-50%, 6px); }
    .b-zeiten { display: flex; justify-content: space-between; font-size: 11px; color: var(--secondary-text-color); padding: 4px 2px 0; }
    .w-ziel { --w: var(--gut); } .w-hoch { --w: var(--hoch); } .w-sehrhoch { --w: var(--sehrhoch); } .w-tief { --w: var(--tief); }
    b.w-ziel, b.w-hoch, b.w-sehrhoch, b.w-tief, .b-marke { color: var(--w); }
    .b-balken { display: flex; gap: 2px; height: 16px; border-radius: 8px; overflow: hidden; } .b-balken i { min-width: 3px; }
    .b-legende { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 13px; padding-top: 8px; }
    .b-legende i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; }
    .v1 { background: #a31515; } .v2 { background: #e57373; } .v3 { background: #43a047; } .v4 { background: #ffb74d; } .v5 { background: #ef6c00; }
    .i1 { background: #4269d0; } .i2 { background: #26a69a; } .i3 { background: #ab7bd6; } .i4 { background: #ff8a65; }
    .b-weg { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .b-station { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; text-align: center; padding: 8px 4px; border-radius: 12px; background: var(--flaeche); align-self: stretch; }
    .b-station ha-icon { --mdc-icon-size: 20px; color: var(--secondary-text-color); } .b-station span, .b-station small { font-size: 12px; color: var(--secondary-text-color); }
    .b-station b { font-size: 22px; line-height: 28px; } .b-pfeil { --mdc-icon-size: 18px; color: var(--secondary-text-color); }
    .b-gutzeile { display: flex; align-items: center; gap: 8px; padding-top: 10px; font-weight: 500; } .b-gutzeile ha-icon { color: var(--gut); }
    .b-kacheln { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; }
    .b-kachel { display: flex; flex-direction: column; align-items: flex-start; padding: 10px 12px; border-radius: 12px; background: var(--flaeche); --k: var(--primary-color); }
    .b-kachel ha-icon { --mdc-icon-size: 20px; color: var(--k); } .b-kachel b { font-size: 18px; line-height: 25px; } .b-kachel span { font-size: 12px; line-height: 16px; color: var(--secondary-text-color); }
    .k-gut { --k: var(--gut); background: color-mix(in srgb, var(--gut) 11%, transparent); } .k-hoch { --k: var(--hoch); background: color-mix(in srgb, var(--hoch) 13%, transparent); } .k-tief { --k: var(--tief); background: color-mix(in srgb, var(--tief) 13%, transparent); }
    .b-grund { display: flex; gap: 12px; padding: 12px; border-radius: 14px; background: color-mix(in srgb, var(--hoch) 9%, transparent); }
    .b-grund + .b-grund, .b-mehr { margin-top: 10px; }
    .b-gicon { flex: none; width: 42px; height: 42px; border-radius: 12px; display: grid; place-items: center; background: var(--hoch); color: #fff; --mdc-icon-size: 24px; }
    .b-gtext { flex: 1; min-width: 0; } .b-gtext > b { font-size: 15px; line-height: 21px; } .b-gtext p { margin: 2px 0 0; font-size: 13px; color: var(--secondary-text-color); }
    .b-tipp { display: flex; gap: 8px; margin-top: 10px; padding: 9px 10px; border-radius: 10px; background: color-mix(in srgb, var(--gut) 17%, var(--card-background-color, transparent)); font-weight: 500; }
    .b-tipp ha-icon { --mdc-icon-size: 20px; color: var(--gut); }
    .b-mehr > summary { color: var(--primary-color); } .b-mehr > summary ha-icon { transition: transform .15s; } .b-mehr[open] > summary ha-icon { transform: rotate(180deg); }
    .b-mehr[open] > summary { margin-bottom: 8px; }
    .b-phasen { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 8px; }
    .b-phasen div { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 10px 4px 8px; border-radius: 12px; border-top: 4px solid var(--note); background: color-mix(in srgb, var(--note) 11%, transparent); }
    .b-phasen ha-icon { --mdc-icon-size: 26px; color: var(--note); } .b-phasen b { font-size: 12.5px; line-height: 18px; max-width: 100%; overflow-wrap: anywhere; } .b-phasen span { font-size: 12px; color: var(--secondary-text-color); } .b-phasen em { font-style: normal; font-size: 12px; font-weight: 600; }
    .b-ziele { display: flex; flex-direction: column; gap: 6px; }
    .b-ziele div { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 12px; background: color-mix(in srgb, var(--z) 10%, transparent); }
    .b-ziele .ja { --z: var(--gut); } .b-ziele .nein { --z: var(--tief); } .b-ziele ha-icon { color: var(--z); --mdc-icon-size: 22px; }
    .b-ziele span { flex: 1; font-weight: 500; } .b-ziele small { display: block; font-size: 12px; font-weight: 400; color: var(--secondary-text-color); } .b-ziele b { font-size: 17px; }
    .b-zeile { display: flex; gap: 8px; padding: 4px 0; } .b-zeile ha-icon { --mdc-icon-size: 20px; color: var(--primary-color); }
    .b-team, .b-gruen { padding: 12px; border-radius: 14px; background: color-mix(in srgb, var(--blau) 12%, transparent); } .b-team h4, .b-gruen h4 { margin-bottom: 4px; }
    .b-gruen { background: color-mix(in srgb, var(--gut) 13%, transparent); }
    .b-klein { font-size: 12px; color: var(--secondary-text-color); padding-top: 8px; }
    .bild { container-type: inline-size; } @container (max-width: 460px) { .b-szene { opacity: .22; } }
    @media (max-width: 480px) { ha-card { padding: 12px; } .bunt > summary .pfeil { display: none; } }
  `;


  if (typeof HTMLElement === "undefined" || typeof customElements === "undefined" || customElements.get(TYP)) {
    if (typeof globalThis !== "undefined") {
      globalThis.diabetesLiveListe = {
        ordnen, titel, tagUeberschrift, tagVerschieben, isoTag, monatsGruppen, monatUnter, monatName, tagTitel, tagUnter,
        bildHtml, dauer, VERSION,
      };
    }
    return;
  }

  // ------------------------------------------------------------------ Position halten (gleich in allen peBs-Karten)
  // Was man antippt, bleibt beim Neuzeichnen der Karte genau an seiner Stelle auf dem Bildschirm – auch wenn sie kurz
  // nachlädt (solange hält die Karte ihre Höhe). Verschwindet es (z. B. ein erledigter Eintrag), rückt das Nächste an
  // seine Stelle. Zeichnet die Karte ohne Tippen neu (neue Daten), bleibt stehen, was oben im Bild ist. Rollt man selbst
  // (Wischen, Mausrad, Tasten), tippt man außerhalb der Karte oder ändert sich die Größe des Bildes (Tastatur auf dem
  // Handy), hält der Baustein nichts mehr fest; Elemente in einem Fenster über der Seite hält er nie. Von selbst rollt
  // eine Karte nie mehr ganz nach oben: PebsPosition.zeigen(el) bringt Aufgeklapptes nur so weit ins Bild, dass sein
  // Anfang zu sehen ist ({ ganz: true }: das ganze Element, wenn es passt); nur Sprünge aus einer anderen Karte dürfen
  // mit { oben: true } an den oberen Rand. Erkannt werden Elemente am Merkmal (data-…, id, name, for, href; sonst Tag und
  // Klassen) und ihrer Nummer darunter – so übersteht der Halt das Neuzeichnen (innerHTML).
  // „Weitere zeigen“ (Attribut data-pebs-weiter am Knopf, bei Umschaltern nur im zugeklappten Zustand): gehalten wird,
  // was über dem Knopf steht, nicht der Knopf oder das Nächste – neue Zeilen wachsen nach unten, die Ansicht bleibt stehen.
  // Einbinden: PebsPosition.anbinden(this.shadowRoot) direkt nach attachShadow; mehrfaches Anbinden schadet nicht.
  class PebsPosition {
    static anbinden(wurzel) {
      if (!wurzel || typeof MutationObserver === "undefined" || typeof wurzel.addEventListener !== "function") return null;
      let p = PebsPosition.gebunden.get(wurzel);
      if (!p) {
        try {
          p = new PebsPosition(wurzel);
        } catch (_e) {
          return null; // Tests ohne echtes DOM: ohne Halt
        }
        PebsPosition.gebunden.set(wurzel, p);
      }
      return p;
    }

    // Element ins Bild bringen, ohne zu springen: nur wenn sein Anfang nicht zu sehen ist, und nur so weit wie nötig.
    static zeigen(el, { oben = false, ganz = false, glatt = true } = {}) {
      if (!el?.isConnected || typeof el.getBoundingClientRect !== "function") return;
      for (const w of [el.shadowRoot, el.getRootNode?.()]) {
        const p = w && PebsPosition.gebunden.get(w);
        if (!p) continue;
        p.loslassen(); // die Karte will selbst dorthin – nichts mehr festhalten …
        p.frei = Date.now() + 1200; // … auch nicht beim gleich folgenden Neuzeichnen
      }
      const r = el.getBoundingClientRect();
      if (!r.height && !r.width) return;
      const kopf = PebsPosition.kopf(el);
      const hoehe = window.innerHeight || document.documentElement.clientHeight || 0;
      let dy = 0;
      if (oben || r.top < kopf) dy = r.top - kopf - 8;
      else {
        // so viel vom Anfang soll zu sehen sein: ein Drittel des Bildes – mit ganz das ganze Element, wenn es passt
        const passt = ganz && r.height <= hoehe - kopf - 16;
        const anfang = passt ? r.height : Math.min(r.height, Math.max(80, (hoehe - kopf) * 0.33));
        if (r.top + anfang > hoehe) dy = Math.min(r.top + anfang - hoehe + 8, r.top - kopf - 8);
      }
      if (Math.abs(dy) >= 1) PebsPosition.rollen(el, dy, glatt);
    }

    // Unterkante der Kopfleiste von Home Assistant (Titel und Tabs) – darunter beginnt das Sichtbare
    static kopf(start) {
      let n = start;
      for (let i = 0; i < 40 && n; i += 1) {
        const host = n.getRootNode?.()?.host;
        if (!host) break;
        if (host.localName === "hui-root") {
          const r = host.shadowRoot?.querySelector(".header")?.getBoundingClientRect();
          if (r) return r.height > 0 ? Math.max(0, r.bottom) : 0;
          break;
        }
        n = host;
      }
      try {
        const h = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height"));
        return Number.isFinite(h) && h > 0 ? h : 56;
      } catch (_e) {
        return 56;
      }
    }

    // Der Bereich, in dem die Karte rollt (in Home Assistant meist die ganze Seite)
    static rollbar(start) {
      for (let n = start; n;) {
        n = n.assignedSlot || n.parentElement || n.parentNode?.host || null;
        if (!n || n === document.body || n === document.documentElement) break;
        let oy = "";
        try {
          oy = getComputedStyle(n).overflowY;
        } catch (_e) {
          oy = "";
        }
        if (["auto", "scroll", "overlay"].includes(oy) && n.scrollHeight > n.clientHeight + 1) return n;
      }
      return document.scrollingElement || document.documentElement;
    }

    // Rollen; gibt den Bereich zurück und wie weit er sich (sofort) bewegt hat
    static rollen(start, dy, glatt = false) {
      const s = PebsPosition.rollbar(start);
      const vorher = s.scrollTop;
      let ruhig = false;
      try {
        ruhig = matchMedia("(prefers-reduced-motion: reduce)").matches;
      } catch (_e) {
        ruhig = false;
      }
      try {
        s.scrollBy({ top: dy, behavior: glatt && !ruhig ? "smooth" : "instant" });
      } catch (_e) {
        s.scrollTop += dy;
      }
      return { s, bewegt: s.scrollTop - vorher };
    }

    // Merkmal eines Elements, das das Neuzeichnen übersteht (leer: keins)
    static merkmal(el) {
      if (!el || el.nodeType !== 1 || !el.attributes) return "";
      const teile = [];
      for (const a of el.attributes) {
        const stark = (a.name.startsWith("data-") && !a.name.startsWith("data-pebs")) ||
          ["id", "name", "for", "href"].includes(a.name);
        if (stark && a.value.length <= 300) teile.push(`[${a.name}="${window.CSS.escape(a.value)}"]`);
      }
      if (teile.length) return el.localName + teile.join("");
      const klassen = [...(el.classList || [])].filter((k) => !/^(auf|zu|offen|aktiv|an|aus|busy|laeuft|neu|gewaehlt|markiert)$/.test(k));
      return klassen.length ? el.localName + klassen.map((k) => `.${window.CSS.escape(k)}`).join("") : "";
    }

    static global() {
      if (PebsPosition.angemeldet) return;
      PebsPosition.angemeldet = true;
      const nutzer = () => {
        const t = Date.now();
        for (const p of PebsPosition.alle) {
          if (!p.wurzel.host?.isConnected) PebsPosition.alle.delete(p); // kommt beim nächsten Tippen wieder dazu
          p.bewegt = t;
          p.loslassen();
        }
      };
      let startY = null;
      window.addEventListener("wheel", nutzer, { passive: true, capture: true });
      window.addEventListener("touchstart", (ev) => { startY = ev.touches?.[0]?.clientY ?? null; }, { passive: true, capture: true });
      window.addEventListener("touchmove", (ev) => {
        const y = ev.touches?.[0]?.clientY;
        if (startY === null || y === undefined || Math.abs(y - startY) > 10) nutzer(); // kleines Zittern beim Tippen zählt nicht
      }, { passive: true, capture: true });
      window.addEventListener("keydown", (ev) => {
        const t = ev.composedPath?.()[0];
        if (t && (t.isContentEditable || ["input", "textarea", "select"].includes(t.localName))) return;
        if (["PageDown", "PageUp", "ArrowDown", "ArrowUp", "Home", "End", " "].includes(ev.key)) nutzer();
      }, true);
      // Ein Tipp außerhalb einer Karte (auch auf die Bildlaufleiste) beendet ihren Halt
      window.addEventListener("pointerdown", (ev) => {
        const pfad = ev.composedPath?.() || [];
        for (const p of PebsPosition.alle) if (!pfad.includes(p.wurzel)) p.loslassen();
      }, { passive: true, capture: true });
      // Tastatur auf dem Handy, Drehen, anderes Fenster: das Bild ändert sich – der Browser rollt dann selbst
      window.addEventListener("resize", nutzer, { passive: true });
      window.visualViewport?.addEventListener("resize", nutzer, { passive: true });
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      this.halt = null; // nach dem Tippen: { kette, seit, ende, max, hoehe }
      this.oben = null; // ohne Tippen: was oben im Bild ist
      this.bewegt = 0;
      this.gerollt = 0;
      this.min = null;
      this.box = null;
      this.uhr = null;
      this.bild = 0;
      this.frei = 0; // bis dahin hält der Baustein nichts fest (die Karte rollt selbst, zeigen)
      const merken = (ev) => this.tippen(ev);
      wurzel.addEventListener("pointerdown", merken, true);
      wurzel.addEventListener("click", merken, true);
      wurzel.addEventListener("change", merken, true);
      wurzel.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") merken(ev); }, true);
      PebsPosition.global();
      this.zeichnenAbfangen();
      this.beob = new MutationObserver(() => this.neu());
      this.beob.observe(wurzel, { childList: true, subtree: true });
    }

    // Zeichnet die Karte alles neu (wurzel.innerHTML = …), ist die neue ha-card einen Moment lang leer. Der Browser
    // rollte dann ganz nach oben. Deshalb vorher die Höhe festhalten; neu() gibt sie wieder frei.
    zeichnenAbfangen() {
      const art = typeof ShadowRoot === "undefined" ? null : Object.getOwnPropertyDescriptor(ShadowRoot.prototype, "innerHTML")
        || Object.getOwnPropertyDescriptor(window.Element?.prototype || {}, "innerHTML");
      if (!art?.set || !(this.wurzel instanceof ShadowRoot)) return;
      const p = this;
      Object.defineProperty(this.wurzel, "innerHTML", {
        configurable: true,
        get() { return art.get.call(this); },
        set(html) {
          const host = this.host;
          if (!p.min && host?.isConnected && host.style) {
            const h = host.getBoundingClientRect().height;
            if (h && PebsPosition.rollbar(host).scrollTop >= 1) {
              p.min = { alt: host.style.minHeight };
              host.style.minHeight = `${Math.round(h)}px`;
            }
          }
          art.set.call(this, html);
        },
      });
    }

    // Die neue ha-card, solange sie ihren Inhalt noch nicht zeigt (Lit zeichnet erst im nächsten Schritt)
    unfertig() {
      const k = this.wurzel.querySelector("ha-card");
      return k?.shadowRoot && !k.shadowRoot.querySelector("slot") ? k : null;
    }

    tippen(ev) {
      const jetzt = Date.now();
      if (ev.type !== "pointerdown" && this.halt && jetzt - this.halt.seit < 800) return; // schon gemerkt
      const host = this.wurzel.host;
      if (!host?.isConnected) return;
      const pfad = ev.composedPath?.() || [];
      const ziel = pfad.find((n) => n?.nodeType === 1 && n.getRootNode?.() === this.wurzel);
      const kette = [];
      for (let el = ziel; el && kette.length < 8; el = el.parentElement) {
        const k = this.eintrag(el);
        if (k) kette.push(k);
      }
      // Eindeutige Merkmale (data-…, id) zuerst: Klassen allein treffen nach dem Aufklappen leicht die nächste Zeile
      kette.sort((a, b) => b.sel.includes("[") - a.sel.includes("["));
      const oben = this.obenFinden();
      if (oben) kette.push(oben); // zur Not: was oben im Bild ist
      const weiter = pfad.find((n) => n?.nodeType === 1 && n.hasAttribute?.("data-pebs-weiter"));
      const fest = weiter ? this.darueber(weiter) : null;
      if (fest) kette.splice(0, kette.length, fest);
      if (!kette.length) return;
      PebsPosition.alle.add(this);
      this.anschliessen();
      this.mindestEnde();
      this.halt = { kette, seit: jetzt, ende: jetzt + PebsPosition.FENSTER, max: jetzt + PebsPosition.MAX,
        hoehe: host.getBoundingClientRect().height || 0 };
      this.wecker();
    }

    // Was über einem Knopf „Weitere zeigen“ steht (am Knopf hochsteigen, bis davor etwas mit Merkmal kommt)
    darueber(knopf) {
      for (let n = knopf; n && n.getRootNode?.() === this.wurzel; n = n.parentElement) {
        const oben = n.getBoundingClientRect().top;
        for (let v = n.previousElementSibling; v; v = v.previousElementSibling) {
          const k = v.getBoundingClientRect().bottom <= oben + 1 ? this.eintrag(v) : null;
          if (k) return { ...k, danach: null, davor: null };
        }
      }
      return null;
    }

    eintrag(el) {
      const sel = PebsPosition.merkmal(el);
      if (!sel) return null;
      const r = el.getBoundingClientRect();
      if (!r.height && !r.width) return null;
      return { sel, nr: this.nummer(el, sel), top: r.top, danach: this.nachbar(el, "nextElementSibling"),
        davor: this.nachbar(el, "previousElementSibling") };
    }

    nachbar(el, richtung) {
      let n = el[richtung];
      for (let i = 0; n && i < 6; i += 1, n = n[richtung]) {
        const sel = PebsPosition.merkmal(n);
        const r = n.getBoundingClientRect();
        if (sel && (r.height || r.width)) return { sel, nr: this.nummer(n, sel), top: r.top };
      }
      return null;
    }

    nummer(el, sel) {
      try {
        return Math.max(0, [...this.wurzel.querySelectorAll(sel)].indexOf(el));
      } catch (_e) {
        return 0;
      }
    }

    finden(sel, nr) {
      try {
        return this.wurzel.querySelectorAll(sel)[nr] || null;
      } catch (_e) {
        return null;
      }
    }

    // Nach dem Neuzeichnen (MutationObserver – noch vor dem nächsten Bild)
    neu(versuch = 0) {
      const jetzt = Date.now();
      if (this.halt && jetzt > this.halt.ende) this.loslassen(false);
      const host = this.wurzel.host;
      if (!host?.isConnected) {
        this.mindestEnde();
        return;
      }
      const karte = versuch < 5 ? this.unfertig() : null;
      if (karte) { // erst messen, wenn die ha-card fertig ist – noch vor dem nächsten Bild, notfalls im nächsten
        const weiter = () => this.neu(versuch + 1);
        if (versuch < 4) Promise.resolve(karte.updateComplete).then(weiter, weiter);
        else requestAnimationFrame(weiter);
        return;
      }
      PebsPosition.alle.add(this);
      this.anschliessen(); // ab jetzt merkt sich der Baustein beim Rollen, was oben im Bild ist
      if (jetzt < this.frei) {
        // die Karte rollt gerade selbst (zeigen) – nichts festhalten
      } else if (this.halt) {
        this.halt.ende = Math.min(this.halt.max, Math.max(this.halt.ende, jetzt + PebsPosition.NACHLAUF));
        this.mindestHalten(); // erst die Höhe halten, dann messen – sonst rollt der Browser schon nach oben
        if (this.halten(this.halt.kette, true)) this.mindestEnde();
        this.wecker();
      } else if (this.oben && jetzt - this.bewegt > 400 && jetzt - this.gerollt > 200) {
        this.halten([this.oben], false); // nicht, während die Seite noch rollt (Schwung nach dem Wischen)
      }
      if (!this.halt) this.mindestEnde();
      this.oben = this.obenFinden();
    }

    halten(kette, tipp) {
      for (const k of kette) {
        let el = this.finden(k.sel, k.nr);
        let soll = k.top;
        if (!el && k.danach) el = this.finden(k.danach.sel, k.danach.nr); // das Nächste rückt an die Stelle
        if (!el && k.davor) {
          el = this.finden(k.davor.sel, k.davor.nr);
          soll = k.davor.top;
        }
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (!r.height && !r.width) continue;
        const dy = r.top - soll;
        if (Math.abs(dy) < 1) return true;
        const { s, bewegt } = PebsPosition.rollen(this.wurzel.host, dy, false);
        if (Math.abs(bewegt) >= 1 && Math.abs(el.getBoundingClientRect().top - r.top) < 0.5) {
          // bleibt beim Rollen stehen (z. B. in einem Fenster über der Seite): zurück, das Nächste versuchen
          try {
            s.scrollBy({ top: -bewegt, behavior: "instant" });
          } catch (_e) {
            s.scrollTop -= bewegt;
          }
          continue;
        }
        return true;
      }
      return !tipp;
    }

    // Was oben im Bild ist (nur wenn die Karte oben aus dem Bild ragt)
    obenFinden() {
      const host = this.wurzel.host;
      if (!host?.isConnected || typeof this.wurzel.elementFromPoint !== "function") return null;
      const kopf = PebsPosition.kopf(host);
      const h = host.getBoundingClientRect();
      if (h.top >= kopf || h.bottom <= kopf + 20) return null;
      const x = Math.min(Math.max(h.left + h.width / 2, 1), (window.innerWidth || 1) - 1);
      let el = this.wurzel.elementFromPoint(x, kopf + 12);
      for (; el && el.getRootNode?.() === this.wurzel; el = el.parentElement) {
        const k = this.eintrag(el);
        if (k) return k;
      }
      return null;
    }

    anschliessen() {
      const s = PebsPosition.rollbar(this.wurzel.host);
      if (s === this.box) return;
      const auf = s === document.scrollingElement || s === document.documentElement ? window : s;
      if (this.box) (this.box === document.scrollingElement || this.box === document.documentElement ? window : this.box)
        .removeEventListener("scroll", this.beimRollen);
      this.beimRollen = this.beimRollen || (() => {
        this.gerollt = Date.now();
        if (this.bild) return;
        this.bild = requestAnimationFrame(() => {
          this.bild = 0;
          if (!this.halt) this.oben = this.obenFinden();
        });
      });
      auf.addEventListener("scroll", this.beimRollen, { passive: true });
      this.box = s;
    }

    mindestHalten() {
      const host = this.wurzel.host;
      if (this.min || !host?.style || !this.halt?.hoehe) return;
      this.min = { alt: host.style.minHeight };
      host.style.minHeight = `${Math.round(this.halt.hoehe)}px`;
    }

    mindestEnde() {
      const host = this.wurzel.host;
      if (!this.min) return;
      if (host?.style) host.style.minHeight = this.min.alt;
      this.min = null;
    }

    wecker() {
      clearTimeout(this.uhr);
      const h = this.halt;
      if (!h) return;
      this.uhr = setTimeout(() => {
        if (this.halt === h && Date.now() >= h.ende) this.loslassen();
        else if (this.halt === h) this.wecker();
      }, Math.max(50, h.ende - Date.now() + 20));
    }

    loslassen(freigeben = true) {
      this.halt = null;
      clearTimeout(this.uhr);
      if (freigeben) this.mindestEnde();
    }
  }
  PebsPosition.gebunden = new WeakMap();
  PebsPosition.alle = new Set();
  PebsPosition.angemeldet = false;
  PebsPosition.FENSTER = 2500; // so lange nach dem Tippen hält der Baustein fest …
  PebsPosition.NACHLAUF = 1500; // … und nach jedem Neuzeichnen noch so lange (die Antwort des Diensts kommt später) …
  PebsPosition.MAX = 10000; // … höchstens aber so lange

  // ------------------------------------------------------------------ ✕ zum Leeren (gleich in allen peBs-Karten)
  // Jedes Eingabe- und Suchfeld (Text, Zahl, Suche, E-Mail, Telefon, Passwort, mehrzeilig) zeigt rechts ein ✕, sobald etwas
  // drinsteht: in Suchfeldern immer, in den anderen Feldern, solange man darin schreibt (am Rechner auch beim Darüberfahren).
  // Ein Tipp aufs ✕ leert das Feld und meldet das der Karte wie getippt: „input“ sofort, „change“ beim Verlassen des Felds –
  // oder sofort, wenn das Feld nicht ausgewählt war. Ein Suchfeld, das nicht ausgewählt war, wird dabei nicht ausgewählt
  // (am Handy geht keine Tastatur auf). Strg+Z direkt danach holt den Text zurück. Am Aufbau der Karte ändert sich nichts:
  // Das ✕ ist ein Hintergrundbild im Feld, ein Tipp in seinen Bereich wird abgefangen. Ohne ✕ bleiben Datum und Uhrzeit,
  // schreibgeschützte Felder und Felder mit data-pebs-x="aus" (z. B. mit eigenem Knopf zum Leeren).
  // Einbinden: PebsLeeren.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
  class PebsLeeren {
    static anbinden(wurzel) {
      if (!wurzel) return null;
      let l = PebsLeeren.gebunden.get(wurzel);
      if (!l) {
        l = new PebsLeeren(wurzel);
        PebsLeeren.gebunden.set(wurzel, l);
      }
      return l;
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      this.treffer = null;
      this.ueber = null;
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsLeeren.stil());
        wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), blatt];
      } catch (e) {
        return; // ältere Browser oder Tests ohne echtes DOM: ohne ✕
      }
      if (typeof wurzel.addEventListener !== "function") return;
      this.markieren(wurzel);
      if (typeof MutationObserver !== "undefined") {
        new MutationObserver((liste) => {
          for (const m of liste) for (const n of m.addedNodes) if (n.nodeType === 1) this.markieren(n);
        }).observe(wurzel, { childList: true, subtree: true });
      }
      const an = (art, f) => wurzel.addEventListener(art, f, true);
      an("pointerdown", (e) => this.runter(e));
      an("mousedown", (e) => {
        // Ohne frisches pointerdown hier prüfen: Am Handy schluckt der Griff zum Vergrößern niedriger Textfelder (unten rechts,
        // für Finger größer) die Berührung, nur mousedown und click kommen an (seit 28.12.2026).
        const t = this.treffer;
        if (!t || t.el !== e.target || Date.now() - t.zeit > 2500) this.runter(e);
        if (this.treffer && this.treffer.el === e.target) e.preventDefault(); // Fokus und Einfügemarke bleiben, wo sie sind
      });
      an("click", (e) => this.klick(e));
      an("pointerover", (e) => {
        if (e.pointerType === "mouse") this.breite(e.target);
      });
      an("pointermove", (e) => this.zeiger(e));
      an("pointerout", (e) => {
        if (e.target === this.ueber) this.zeiger(null);
      });
      an("focusin", (e) => this.breite(e.target));
      an("focusout", (e) => this.verlassen(e.target));
      an("input", (e) => {
        if (e.isTrusted && e.target) delete e.target._pebsLeerAlt; // danach selbst getippt: Strg+Z wie gewohnt
        if (e.target && e.target.localName === "textarea") this.breite(e.target); // Rollbalken kann dazukommen
      });
      an("change", (e) => {
        if (e.target) delete e.target._pebsLeerOffen;
      });
      an("keydown", (e) => this.taste(e));
    }

    static feld(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.localName === "textarea") return true;
      return el.localName === "input" && PebsLeeren.TYPEN.includes(el.type);
    }

    static suche(el) {
      if (el.type === "search" || el.getAttribute("role") === "searchbox") return true;
      const d = el.dataset ? Object.values(el.dataset) : [];
      const text = [el.name, el.getAttribute("class"), el.getAttribute("aria-label"), el.getAttribute("placeholder"), ...d].join(" ");
      return /such|search|filter/i.test(text);
    }

    // Felder kennzeichnen; ohne Platzhalter bekommen sie einen leeren, damit :placeholder-shown „leer“ anzeigt
    markieren(knoten) {
      const liste = PebsLeeren.feld(knoten) ? [knoten] : knoten.querySelectorAll ? knoten.querySelectorAll("input, textarea") : [];
      for (const el of liste) {
        if (!PebsLeeren.feld(el) || el.hasAttribute("data-pebs-x")) continue;
        const suche = PebsLeeren.suche(el);
        el.setAttribute("data-pebs-x", suche ? "suche" : "");
        if (!(el.getAttribute("placeholder") || "").trim()) el.setAttribute("placeholder", " ");
        if (suche && el.isConnected) this.breite(el);
      }
    }

    aktiv(el) {
      const a = el && el.getAttribute("data-pebs-x");
      return a !== null && a !== undefined && a !== "aus";
    }

    // Schmale Felder bekommen ein kleineres ✕; in mehrzeiligen Feldern rückt es links neben den Rollbalken
    breite(el) {
      if (!PebsLeeren.feld(el) || !this.aktiv(el)) return;
      if (el.localName === "textarea") {
        const st = getComputedStyle(el);
        const rb = el.offsetWidth - el.clientWidth - (parseFloat(st.borderLeftWidth) || 0) - (parseFloat(st.borderRightWidth) || 0);
        const neu = rb > 0 ? `${rb}px` : "";
        if (el.style.getPropertyValue("--pebs-x-rb") !== neu) {
          if (neu) el.style.setProperty("--pebs-x-rb", neu);
          else el.style.removeProperty("--pebs-x-rb");
        }
        return;
      }
      const w = el.offsetWidth;
      if (w) el.toggleAttribute("data-pebs-x-eng", w < 110);
    }

    leer(el) {
      try {
        return el.matches(":placeholder-shown");
      } catch (e) {
        return !el.value;
      }
    }

    // Ist das ✕ gerade zu sehen?
    sichtbar(el, e) {
      if (!this.aktiv(el) || el.readOnly || el.disabled || this.leer(el)) return false;
      if (el.getAttribute("data-pebs-x") === "suche" || this.wurzel.activeElement === el) return true;
      if (!e || e.pointerType !== "mouse") return false;
      try {
        return matchMedia("(any-hover: hover)").matches;
      } catch (x) {
        return true;
      }
    }

    // Liegt der Zeiger auf dem ✕? Rechts im Feld, bei mehrzeiligen Feldern oben rechts
    imX(el, e) {
      const r = el.getBoundingClientRect();
      if (!r.width) return false;
      const st = getComputedStyle(el);
      const rechts = el.localName === "textarea" // mehrzeilig: links vom Rollbalken
        ? r.left + (parseFloat(st.borderLeftWidth) || 0) + el.clientWidth
        : r.right - (parseFloat(st.borderRightWidth) || 0);
      const breite = el.hasAttribute("data-pebs-x-eng") ? 26 : 34;
      if (e.clientX < rechts - breite || e.clientX > rechts + 1) return false;
      if (el.localName === "textarea") return e.clientY <= r.top + (parseFloat(st.borderTopWidth) || 0) + 34;
      return true;
    }

    runter(e) {
      this.treffer = null;
      const el = e.target;
      if (e.button || !PebsLeeren.feld(el) || !this.sichtbar(el, e) || !this.imX(el, e)) return;
      this.treffer = { el, fokus: this.wurzel.activeElement === el, zeit: Date.now() };
    }

    klick(e) {
      const t = this.treffer;
      this.treffer = null;
      if (!t || t.el !== e.target || e.button || Date.now() - t.zeit > 2500 || !this.imX(t.el, e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.leeren(t.el, t.fokus);
    }

    leeren(el, fokus) {
      el._pebsLeerAlt = el.value;
      el.value = "";
      this.melden(el, fokus);
      if (fokus && !el.isConnected) this.wiederfinden(el); // die Karte hat das Feld neu gezeichnet: dort weiterschreiben
    }

    // input sofort; change beim Verlassen des Felds wie beim Tippen – oder sofort, wenn es nicht ausgewählt ist
    melden(el, fokus) {
      let ereignis;
      try {
        ereignis = new InputEvent("input", { bubbles: true, composed: true, inputType: "deleteContentBackward" });
      } catch (x) {
        ereignis = new Event("input", { bubbles: true, composed: true });
      }
      el.dispatchEvent(ereignis);
      if (fokus && el.isConnected && this.wurzel.activeElement === el) el._pebsLeerOffen = true;
      else el.dispatchEvent(new Event("change", { bubbles: true }));
    }

    verlassen(el) {
      if (!el || !el._pebsLeerOffen) return;
      delete el._pebsLeerOffen;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }

    wiederfinden(alt) {
      const merkmal = (el) => [el.localName, el.type, el.name, el.getAttribute("class"),
        ...[...el.attributes].filter((a) => a.name.startsWith("data-") && !a.name.startsWith("data-pebs-x")).map((a) => `${a.name}=${a.value}`)].join("|");
      const m = merkmal(alt);
      const gleich = [...this.wurzel.querySelectorAll("input, textarea")].filter((el) => merkmal(el) === m);
      if (gleich.length === 1) {
        try {
          gleich[0].focus({ preventScroll: true });
        } catch (x) {
          /* nichts */
        }
      }
    }

    // Strg+Z gleich nach dem Leeren holt den Text zurück
    taste(e) {
      const el = e.target;
      if (!el || el._pebsLeerAlt === undefined || el.value !== "") return;
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== "z") return;
      e.preventDefault();
      const alt = el._pebsLeerAlt;
      delete el._pebsLeerAlt;
      el.value = alt;
      const offen = el._pebsLeerOffen;
      delete el._pebsLeerOffen;
      el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      if (!offen) el.dispatchEvent(new Event("change", { bubbles: true })); // war das Leeren schon gemeldet, auch das Zurückholen
    }

    // Maus über dem ✕: Hand als Zeiger, ✕ dunkler
    zeiger(e) {
      const el = e && e.pointerType === "mouse" && PebsLeeren.feld(e.target) && this.sichtbar(e.target, e) && this.imX(e.target, e)
        ? e.target : null;
      if (el === this.ueber) return;
      if (this.ueber) this.ueber.removeAttribute("data-pebs-x-ueber");
      this.ueber = el;
      if (el) el.setAttribute("data-pebs-x-ueber", "");
    }

    static stil() {
      const bild = (deckung) => `url("data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><circle cx='12' cy='12' r='10' fill='#7a7a7a' fill-opacity='${deckung}'/>`
        + "<path d='M8.2 8.2l7.6 7.6M15.8 8.2l-7.6 7.6' stroke='#fff' stroke-width='2.2' stroke-linecap='round'/></svg>")}")`;
      const v = '[data-pebs-x]:not([data-pebs-x="aus"]):not(:placeholder-shown):read-write';
      const zu = (z) => [`${v}:is(:focus, [data-pebs-x="suche"])${z}`];
      const ueber = (z) => [`${v}:hover${z}`];
      const regel = (sel, inhalt) => `${sel.join(", ")} { ${inhalt} }`;
      const an = `padding-right:30px !important; background-image:${bild(0.6)} !important; background-repeat:no-repeat !important;
        background-size:18px 18px !important; background-position:right 7px center !important; background-origin:padding-box !important;`;
      const eng = "padding-right:24px !important; background-size:15px 15px !important; background-position:right 5px center !important;";
      const oben = "background-position:right calc(7px + var(--pebs-x-rb, 0px)) top 7px !important;";
      const ohneDreher = "-webkit-appearance:none; appearance:none; margin:0;";
      return `
        ${regel(zu(""), an)}
        ${regel(zu("[data-pebs-x-eng]"), eng)}
        ${regel(zu("").map((s) => `textarea${s}`), oben)}
        ${regel(zu("[data-pebs-x-eng]").map((s) => `input[type="number"]${s}::-webkit-inner-spin-button`), ohneDreher)}
        @media (any-hover: hover) {
          ${regel(ueber(""), an)}
          ${regel(ueber("[data-pebs-x-eng]"), eng)}
          ${regel(ueber("").map((s) => `textarea${s}`), oben)}
          ${regel(ueber("[data-pebs-x-eng]").map((s) => `input[type="number"]${s}::-webkit-inner-spin-button`), ohneDreher)}
          ${v}[data-pebs-x-ueber] { cursor:pointer !important; background-image:${bild(0.9)} !important; }
        }
        textarea[data-pebs-x]:not([data-pebs-x="aus"]):read-write { padding-right:30px !important; }
        input[type="search"][data-pebs-x]:not([data-pebs-x="aus"])::-webkit-search-cancel-button { -webkit-appearance:none; appearance:none; display:none; }
      `;
    }
  }
  PebsLeeren.TYPEN = ["text", "search", "number", "email", "url", "tel", "password"];
  PebsLeeren.gebunden = new WeakMap();
  // ------------------------------------------------------------------ Ende „✕ zum Leeren“

  // ------------------------------------------------------------------ Auf- und Zuklappen (gleich in allen peBs-Karten)
  // Jeder aufklappbare Bereich (<details>) zeigt rechts in seiner Überschrift einen Doppelpfeil als Markierung: nach unten =
  // lässt sich aufklappen, nach oben = ist offen. Die ganze Zeile der Überschrift reagiert auf Tipp und Klick, ein Tipp auf
  // eine offene Überschrift klappt den Bereich wieder zu. Ist ein Bereich offen, steht an seinem Ende die Zeile „Zuklappen“
  // mit Doppelpfeil nach oben – auch sie reagiert auf ganzer Breite. Danach rollt die Überschrift wieder ins Bild, falls sie
  // nach oben hinausgeschoben war. Am Aufbau der Karte ändert sich nichts: Pfeil und Zeile unten sind reine Gestaltung
  // (::after), der Tipp auf die Zeile unten wird an der Wurzel abgefangen; die Karte erfährt das Zuklappen wie gewohnt über
  // „toggle“. Ausnehmen: <details data-pebs-klapp="aus"> (z. B. Menüs, die nur wie ein Aufklapp-Bereich gebaut sind).
  // Bereiche mit eigenem Verfahren (die Karte merkt sich selbst, was offen ist, und zeichnet neu; ab 02.01.2027): In die Zeile
  // oben kommt ${PebsKlappen.kopf(offen)} – Doppelpfeil rechts, mit kopf(offen, true) steht davor „aufklappen“ bzw.
  // „zuklappen“, mit kopf(offen, false, true) sitzt der Pfeil oben (der aufgeklappte Inhalt steckt in derselben Zeile). Ans
  // Ende des offenen Bereichs kommt ${PebsKlappen.fuss(`data-aktion="…"`)} mit genau den data-Angaben der Zeile oben: eine
  // Zeile über die ganze Breite, die dasselbe auslöst; danach rollt die Zeile oben wieder ins Bild. Ein kleiner Knopf oder Link,
  // der darunter etwas aufklappt, bekommt ${PebsKlappen.kopfKlein(offen)}: kleiner Doppelpfeil hinter dem Text.
  // Einbinden: PebsKlappen.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
  class PebsKlappen {
    static anbinden(wurzel) {
      if (!wurzel) return null;
      let k = PebsKlappen.gebunden.get(wurzel);
      if (!k) {
        k = new PebsKlappen(wurzel);
        PebsKlappen.gebunden.set(wurzel, k);
      }
      return k;
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsKlappen.stil());
        wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), blatt];
      } catch (e) {
        return; // ältere Browser oder Tests ohne echtes DOM: ohne Pfeil und ohne Zeile unten
      }
      if (typeof wurzel.addEventListener !== "function") return;
      wurzel.addEventListener("click", (e) => this.klick(e));
      wurzel.addEventListener("click", (e) => this.fussKlick(e), true);
      wurzel.addEventListener("keydown", (e) => {
        if (e.defaultPrevented || (e.key !== "Enter" && e.key !== " ") || !e.target?.classList?.contains("pebs-klapp-fuss")) return;
        e.preventDefault();
        e.target.click();
      });
    }

    // Angaben für die Zeile oben eines Bereichs mit eigenem Verfahren
    static kopf(auf, wort = false, innen = false) {
      return ` data-pebs-kopf="${auf ? "auf" : "zu"}"${wort ? " data-pebs-wort" : ""}${innen ? " data-pebs-innen" : ""}`;
    }

    // kleiner Doppelpfeil hinter einem Knopf oder Link, der darunter etwas aufklappt
    static kopfKlein(auf) {
      return ` data-pebs-auf="${auf ? "auf" : "zu"}"`;
    }

    // Zeile „Zuklappen“ unten; angaben = dieselben data-Angaben wie in der Zeile oben
    static fuss(angaben, text = "Zuklappen") {
      return `<div class="pebs-klapp-fuss" role="button" tabindex="0" ${angaben}>${text}</div>`;
    }

    // Tipp auf „Zuklappen“ unten: Die Karte klappt selbst zu (gleiche data-Angaben) – hier rollt nur die Zeile oben ins Bild
    fussKlick(e) {
      const f = e.target?.closest?.(".pebs-klapp-fuss");
      if (!f || typeof requestAnimationFrame !== "function") return;
      const daten = [...f.attributes].filter((a) => a.name.startsWith("data-") && !/^data-pebs-(kopf|auf|wort|innen|weiter)$/.test(a.name));
      if (!daten.length) return;
      const passt = (el) => daten.every((a) => el.getAttribute(a.name) === a.value);
      const wahl = daten.map((a) => `[${a.name}]`).join("");
      const zeigen = (rest) => {
        const kopf = [...this.wurzel.querySelectorAll(`[data-pebs-kopf]${wahl}, [data-pebs-auf]${wahl}`)].find(passt);
        if (kopf && (kopf.getAttribute("data-pebs-kopf") || kopf.getAttribute("data-pebs-auf")) === "zu") {
          if (typeof PebsPosition !== "undefined" && PebsPosition.zeigen) return PebsPosition.zeigen(kopf);
          const r = kopf.getBoundingClientRect();
          const hoehe = window.innerHeight || document.documentElement.clientHeight;
          if (r.top < 64 || r.top > hoehe - 40) kopf.scrollIntoView({ block: "center", behavior: "auto" });
        } else if (rest) setTimeout(() => zeigen(rest - 1), 120);
      };
      requestAnimationFrame(() => requestAnimationFrame(() => zeigen(5)));
    }

    // Ein Klick, der den Bereich selbst trifft (nicht seinen Inhalt), und zwar in der Zeile ganz unten
    klick(e) {
      const d = e.target;
      if (!d || d.localName !== "details" || !d.open || d.getAttribute("data-pebs-klapp") === "aus") return;
      if (!PebsKlappen.inZeileUnten(d, e.clientY)) return;
      e.preventDefault();
      d.open = false;
      const kopf = d.querySelector(":scope > summary") || d;
      const zeigen = () => {
        const r = kopf.getBoundingClientRect();
        const hoehe = window.innerHeight || document.documentElement.clientHeight;
        if (r.top < 64 || r.bottom > hoehe) kopf.scrollIntoView({ block: "center", behavior: "auto" });
      };
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(zeigen);
      else zeigen();
    }

    static inZeileUnten(d, y) {
      const r = d.getBoundingClientRect();
      let hoehe = 40, rand = 0;
      try {
        const zeile = getComputedStyle(d, "::after"), eigen = getComputedStyle(d);
        const px = (v) => parseFloat(v) || 0;
        hoehe = (px(zeile.height) || 20) + px(zeile.paddingTop) + px(zeile.paddingBottom) + px(zeile.borderTopWidth);
        rand = px(eigen.paddingBottom) + px(eigen.borderBottomWidth);
      } catch (e) {
        /* dann mit den üblichen Maßen */
      }
      return y >= r.bottom - rand - hoehe - 1 && y <= r.bottom;
    }

    static pfeil(pfad) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#8a8a8a" d="${pfad}"/></svg>`;
      return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    }

    static stil() {
      const K = `details:not([data-pebs-klapp="aus"])`;
      const runter = PebsKlappen.pfeil("M16.59,5.59L18,7L12,13L6,7L7.41,5.59L12,10.17L16.59,5.59M16.59,11.59L18,13L12,19L6,13L7.41,11.59L12,16.17L16.59,11.59Z");
      const hoch = PebsKlappen.pfeil("M7.41,18.41L6,17L12,11L18,17L16.59,18.41L12,13.83L7.41,18.41M7.41,12.41L6,11L12,5L18,11L16.59,12.41L12,7.83L7.41,12.41Z");
      return `
        ${K} > summary { cursor: pointer; list-style: none; position: relative; box-sizing: border-box; padding-right: 30px;
          min-height: 28px; -webkit-tap-highlight-color: transparent; }
        ${K} > summary::-webkit-details-marker { display: none; }
        ${K} > summary::marker { content: ""; }
        ${K} > summary::after { content: ""; position: absolute; right: 4px; top: 50%; width: 22px; height: 22px;
          margin: -11px 0 0; padding: 0; border: 0; transform: none; background: ${runter} center / 22px 22px no-repeat; }
        ${K}[open] > summary::after { background-image: ${hoch}; }
        ${K}[open]::after { content: "Zuklappen"; display: block; box-sizing: content-box; height: 20px; line-height: 20px;
          margin: 8px 0 0; padding: 10px 30px 10px 4px; border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
          color: var(--secondary-text-color, #727272); font-size: 13px; font-weight: 400; text-align: left; cursor: pointer;
          background: ${hoch} right 4px center / 22px 22px no-repeat; -webkit-tap-highlight-color: transparent; }
        [data-pebs-kopf] { position: relative; box-sizing: border-box; cursor: pointer; padding-right: 34px !important;
          -webkit-tap-highlight-color: transparent; }
        [data-pebs-kopf][data-pebs-innen] { padding-right: 0 !important; }
        [data-pebs-kopf]::after { content: ""; position: absolute; right: 6px; top: 50%; width: 22px; height: 22px; margin: -11px 0 0;
          padding: 0; border: 0; transform: none; background: #8a8a8a; pointer-events: none;
          -webkit-mask: ${runter} center / 22px 22px no-repeat; mask: ${runter} center / 22px 22px no-repeat; }
        [data-pebs-kopf="auf"]::after { -webkit-mask-image: ${hoch}; mask-image: ${hoch}; }
        [data-pebs-kopf][data-pebs-innen]::after { top: 10px; margin: 0; }
        [data-pebs-kopf][data-pebs-wort] { padding-right: 112px !important; }
        [data-pebs-kopf][data-pebs-wort]::before { content: "aufklappen"; position: absolute; right: 31px; top: 50%; height: 20px;
          margin: -10px 0 0; line-height: 20px; font-size: 12px; font-weight: 600; color: var(--primary-color, #03a9f4);
          white-space: nowrap; pointer-events: none; }
        [data-pebs-kopf="auf"][data-pebs-wort]::before { content: "zuklappen"; }
        [data-pebs-kopf][data-pebs-wort]::after { background: var(--primary-color, #03a9f4); }
        [data-pebs-auf]::after { content: ""; display: inline-block; flex: none; width: 16px; height: 16px; margin: 0 -2px 0 4px; padding: 0;
          border: 0; vertical-align: -3px; background: currentColor; -webkit-mask: ${runter} center / 16px 16px no-repeat;
          mask: ${runter} center / 16px 16px no-repeat; }
        [data-pebs-auf="auf"]::after { -webkit-mask-image: ${hoch}; mask-image: ${hoch}; }
        :is(.kpi, .kachel)[data-pebs-auf] { position: relative; }
        :is(.kpi, .kachel)[data-pebs-auf]::after { position: absolute; top: 7px; right: 8px; margin: 0; background: #8a8a8a; }
        .pebs-klapp-fuss { display: block; box-sizing: border-box; width: 100%; margin: 8px 0 2px; padding: 8px 34px 8px 10px;
          min-height: 36px; line-height: 20px; border: 0; border-radius: 8px; font-size: 13px; font-weight: 600; text-align: left;
          color: var(--secondary-text-color, #727272); cursor: pointer; user-select: none; -webkit-user-select: none;
          background: ${hoch} right 6px center / 22px 22px no-repeat rgba(127, 127, 127, 0.14);
          -webkit-tap-highlight-color: transparent; }
        @media (max-width: 480px) {
          [data-pebs-kopf][data-pebs-wort] { padding-right: 34px !important; }
          [data-pebs-kopf][data-pebs-wort]::before { display: none; }
        }
      `;
    }
  }
  PebsKlappen.gebunden = new WeakMap();
  // ------------------------------------------------------------------ Ende „Auf- und Zuklappen“

  // ------------------------------------------------------------------ Fragezeichen und Zahnrad (gleich in allen peBs-Karten)
  // Über der Karte steht rechts außen eine schmale Zeile mit zwei Zeichen: Fragezeichen = Erklärungen (grün umrandet),
  // Zahnrad = Einstellungen (blau umrandet). Nur die Zeichen öffnen (nicht die Zeile, kein Pfeil nach unten); der Bereich
  // geht direkt darunter auf und schiebt die Karte nach unten. Oben und unten hat er je eine Zeile in der Rahmenfarbe mit
  // Pfeil nach oben, die auf ganzer Breite schließt. Die Erklärungen sind nach Abschnitten gegliedert (Balken über die
  // ganze Breite): „Zu den Einstellungen“ (nur solange sie offen sind), „Zum Reiter …“ (nur der gerade offene), „Allgemein“.
  // Muster: peBs FRITZ!Box-Infos 1.14.0 (Wünsche des Nutzers vom 30.12.2026); Stand des Bausteins: 30.12.2026.
  //
  // Einbinden (Karten, die alles neu zeichnen – shadowRoot.innerHTML = …):
  //   direkt nach dem Zeichnen, vor dem Anbinden der Klicks:
  //     PebsLeiste.zeichnen(this, { hilfe: () => [[titel, html], …], einst: () => html, geaendert: bool, neu: () => this._render() });
  //   hilfe  – Abschnitte der Erklärungen; leere fallen weg. Fehlt hilfe, gibt es kein Fragezeichen.
  //   einst  – eigene Einstellungen der Karte als HTML (wird in den blauen Bereich gesetzt). Fehlt einst, zeigt die Karte
  //            das Zahnrad nur, wenn „peBs Menü-Zahlen“ Schalter für sie hat (es fragt dann pebsEinstellungenPlatz() ab).
  //   einstHilfe – Erklärung zu den Einstellungen (HTML), steht bei offenen Einstellungen als erster Abschnitt.
  //   geaendert – oranger Punkt am Zahnrad (nicht gespeicherte Änderungen).
  //   schonen – true: Erklärungen und Einstellungen nur bei Änderung neu setzen, die Einstellungen nie, während darin
  //            getippt wird (für Karten, die nur Teile neu zeichnen und ihre Klicks an der Wurzel abfangen).
  //   neu    – zeichnet die Karte neu, wenn ein Bereich auf- oder zugeht. Fehlt neu (Karten, die ihr Gerüst nur einmal bauen),
  //            zeichnet nur der Baustein seine Zeile und Bereiche neu.
  //   In der Karte außerdem: pebsEinstellungenPlatz() { return PebsLeiste.platz(this); }
  // Der Baustein hält seine Zeile und die beiden Bereiche in einem eigenen Knoten und setzt ihn nach jedem Zeichnen wieder
  // an den Anfang – so überleben die Schalter von „peBs Menü-Zahlen“ das Neuzeichnen. Offen/zu merkt er sich selbst:
  // PebsLeiste.offen(karte, "einst" | "hilfe") und PebsLeiste.oeffnen(karte, name, auf = true, zeichnen = true).
  class PebsLeiste {
    static stand(karte) {
      return (karte._pl ||= { hilfe: false, einst: false, mz: 0, knoten: null, opt: {}, gebunden: false });
    }

    static offen(karte, name) { return !!PebsLeiste.stand(karte)[name === "hilfe" ? "hilfe" : "einst"]; }

    static oeffnen(karte, name, auf = true, zeichnen = true) {
      const p = PebsLeiste.stand(karte), n = name === "hilfe" ? "hilfe" : "einst";
      if (p[n] === !!auf) return;
      p[n] = !!auf;
      if (!zeichnen) return;
      if (typeof p.opt.neu === "function") p.opt.neu(); else PebsLeiste.zeichnen(karte, p.opt); // ohne „neu“ zeichnet nur der Baustein neu
    }

    // Für „peBs Menü-Zahlen“ (ab 2.14.0): Platz für seine Schalter, solange die Einstellungen offen sind
    static platz(karte) {
      const p = PebsLeiste.stand(karte), neu = !PebsLeiste.mzDa(p);
      p.mz = Date.now();
      if (neu && p.knoten) PebsLeiste.leiste(karte); // jetzt ist bekannt, dass es Schalter gibt: Zahnrad zeigen
      return p.einst && p.knoten ? p.knoten.querySelector("#pl-mz") : null;
    }

    static mzDa(p) { return Date.now() - p.mz < 20000; }

    static esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

    static bauen(karte) {
      const p = PebsLeiste.stand(karte);
      if (p.knoten) return p.knoten;
      const k = p.knoten = document.createElement("div");
      k.id = "pl";
      const zu = (name, icon, text) => `<div id="pl-${name}" class="pl pl-${name}" hidden><button type="button" class="pl-zu" data-pl="${name}-zu" title="${text} schließen"><ha-icon icon="${icon}"></ha-icon><span>${text}</span><i class="pl-version"></i><b>▴</b></button><div id="pl-${name}-inhalt" class="pl-inhalt"></div>${name === "einst" ? `<div id="pl-mz" class="pl-inhalt pl-mz"></div>` : ""}<button type="button" class="pl-zu unten" data-pl="${name}-zu" data-unten="1" title="${text} schließen"><b>▴</b>${text} schließen</button></div>`;
      k.innerHTML = `<style>${PebsLeiste.stil()}</style><div id="pl-leiste"></div>${zu("hilfe", "mdi:help-circle-outline", "Erklärungen")}${zu("einst", "mdi:cog-outline", "Einstellungen")}`;
      return k;
    }

    static binden(karte) {
      const p = PebsLeiste.stand(karte), w = karte.shadowRoot;
      if (p.gebunden || !w || typeof w.addEventListener !== "function") return;
      p.gebunden = true;
      w.addEventListener("click", (ev) => {
        const el = (ev.composedPath?.() || []).find((x) => x?.dataset?.pl);
        if (!el || !p.knoten?.contains(el)) return;
        ev.stopPropagation();
        const a = el.dataset.pl;
        if (a === "hilfe") PebsLeiste.oeffnen(karte, "hilfe", !p.hilfe);
        else if (a === "einst") PebsLeiste.oeffnen(karte, "einst", !p.einst);
        else if (a === "hilfe-zu" || a === "einst-zu") {
          PebsLeiste.oeffnen(karte, a.startsWith("hilfe") ? "hilfe" : "einst", false);
          // unten geschlossen: die Zeile mit den Zeichen wieder ins Bild holen (nur so weit wie nötig)
          if (el.dataset.unten) {
            const z = p.knoten.querySelector("#pl-leiste");
            if (typeof PebsPosition !== "undefined" && PebsPosition.zeigen) PebsPosition.zeigen(z);
          }
        }
      }, true);
    }

    static leiste(karte) {
      const p = PebsLeiste.stand(karte), o = p.opt, ziel = p.knoten.querySelector("#pl-leiste");
      const mitHilfe = typeof o.hilfe === "function", mitEinst = typeof o.einst === "function" || PebsLeiste.mzDa(p);
      if (!mitEinst && p.einst) p.einst = false;
      const html = !mitHilfe && !mitEinst ? "" : `<div class="pl-leiste">${mitHilfe ? `<button type="button" class="pl-knopf pl-k-hilfe${p.hilfe ? " an" : ""}" data-pl="hilfe" aria-expanded="${p.hilfe}" aria-label="Erklärungen" title="Erklärungen zu dem, was gerade offen ist"><ha-icon icon="mdi:help-circle-outline"></ha-icon></button>` : ""}${mitEinst ? `<button type="button" class="pl-knopf pl-k-einst${p.einst ? " an" : ""}" data-pl="einst" aria-expanded="${p.einst}" aria-label="Einstellungen" title="Einstellungen${o.geaendert ? " – nicht gespeicherte Änderungen" : ""}"><ha-icon icon="mdi:cog-outline"></ha-icon>${o.geaendert ? `<span class="pl-punkt">•</span>` : ""}</button>` : ""}</div>`;
      if (p.leisteHtml !== html) { ziel.innerHTML = html; p.leisteHtml = html; }
    }

    static zeichnen(karte, opt = {}) {
      const w = karte.shadowRoot;
      if (!w || typeof document === "undefined" || typeof w.insertBefore !== "function") return; // Tests ohne echtes DOM: ohne Zeile
      const p = PebsLeiste.stand(karte);
      p.opt = opt;
      const k = PebsLeiste.bauen(karte);
      PebsLeiste.binden(karte);
      if (w.firstChild !== k) w.insertBefore(k, w.firstChild);
      // Versionsnummer der Karte rechts in der Kopfzeile beider Bereiche (opt.version), statt unten in den Erklärungen
      k.querySelectorAll(".pl-version").forEach((v) => { const nr = opt.version || karte.pebsVersion; const s = nr ? `Version ${nr}` : ""; if (v.textContent !== s) v.textContent = s; });
      PebsLeiste.leiste(karte);
      const teil = (titel, html) => (html ? `<div class="pl-teil"><div class="pl-titel">${titel}</div>${html}</div>` : "");
      const hilfe = k.querySelector("#pl-hilfe"), einst = k.querySelector("#pl-einst");
      // zuerst die Einstellungen: Ihre Erklärung („Zu den Einstellungen“) kann dabei erst entstehen
      einst.hidden = !p.einst;
      const eigen = p.einst && typeof opt.einst === "function" ? opt.einst() || "" : "";
      const ziel = k.querySelector("#pl-einst-inhalt");
      // schonen: Bereich nur bei Änderung neu setzen und nie, während darin getippt wird (Karten, die nur Teile neu zeichnen)
      const aktiv = w.activeElement, tippt = opt.schonen && aktiv && ziel.contains(aktiv) && /^(INPUT|TEXTAREA|SELECT)$/.test(aktiv.tagName);
      if (!(opt.schonen && (tippt || p.einstHtml === eigen))) { ziel.innerHTML = eigen; p.einstHtml = eigen; }
      ziel.hidden = !eigen;
      const hilfeAuf = p.hilfe && typeof opt.hilfe === "function";
      hilfe.hidden = !hilfeAuf;
      const hilfeHtml = hilfeAuf
        ? (p.einst && opt.einstHilfe ? teil("Zu den Einstellungen", typeof opt.einstHilfe === "function" ? opt.einstHilfe() : opt.einstHilfe) : "")
          + (opt.hilfe() || []).filter(Boolean).map(([t, h]) => teil(t, h)).join("")
        : "";
      // schonen: Aufgeklapptes bleibt offen, solange sich der Text nicht ändert
      if (!(opt.schonen && p.hilfeHtml === hilfeHtml)) { k.querySelector("#pl-hilfe-inhalt").innerHTML = hilfeHtml; p.hilfeHtml = hilfeHtml; }
    }

    static stil() {
      const grund = "var(--card-background-color, var(--ha-card-background, #fff))";
      return `
        #pl { display: block; color: var(--primary-text-color); font-size: 14px; }
        .pl-leiste { display: flex; justify-content: flex-end; align-items: center; gap: 2px; min-height: 32px; padding: 0 8px; }
        .pl-knopf { position: relative; flex: none; display: flex; align-items: center; justify-content: center; width: 40px; height: 32px; padding: 0; border: 0; border-radius: 8px; background: none; color: var(--secondary-text-color); cursor: pointer; --mdc-icon-size: 20px; }
        .pl-knopf:hover, .pl-knopf:focus-visible { color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 10%, transparent); outline: none; }
        .pl-knopf.pl-k-einst.an { color: #1976d2; } .pl-knopf.pl-k-hilfe.an { color: var(--success-color, #43a047); }
        .pl-punkt { position: absolute; top: -2px; right: 4px; font-size: 20px; line-height: 1; color: var(--accent-color, #ff9800); }
        .pl { --pl-farbe: #1976d2; --pl-grund: color-mix(in srgb, var(--primary-text-color) 7%, ${grund}); --pl-kopf: color-mix(in srgb, var(--primary-text-color) 28%, ${grund});
          margin: 0 8px 8px; border: 2px solid var(--pl-farbe); border-radius: 12px; overflow: hidden; background: var(--pl-grund); color: var(--primary-text-color); }
        .pl[hidden], .pl-inhalt[hidden] { display: none; }
        .pl-hilfe { --pl-farbe: var(--success-color, #43a047); --pl-grund: color-mix(in srgb, var(--success-color, #43a047) 9%, ${grund}); --pl-kopf: color-mix(in srgb, var(--success-color, #43a047) 46%, ${grund}); }
        .pl-zu { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 26px; margin: 0; padding: 2px 12px; border: 0; border-radius: 0; background: var(--pl-farbe); font: inherit; font-size: 13px; font-weight: 600; color: #fff; cursor: pointer; text-align: left; --mdc-icon-size: 16px; }
        .pl-zu span { flex: 1; min-width: 0; } .pl-zu .pl-version { flex: none; font-style: normal; font-weight: 400; font-size: 12px; opacity: .9; } .pl-zu b { flex: none; font-size: 13px; padding: 0 6px; }
        .pl-zu.unten { justify-content: center; font-weight: 500; } .pl-zu.unten b { padding: 0 6px 0 0; }
        .pl-inhalt { padding: 6px 12px 8px; } .pl-mz:empty { display: none; } .pl-inhalt:not([hidden]) + .pl-mz { border-top: 1px solid var(--divider-color); }
        .pl-titel { margin: 10px -12px 4px; padding: 6px 12px; background: var(--pl-kopf); font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: var(--primary-text-color); }
        .pl-hilfe .pl-inhalt { padding-top: 0; } .pl-hilfe .pl-teil:first-child > .pl-titel { margin-top: 0; }
        .pl-einst #pl-einst-inhalt h3, .pl-einst #pl-einst-inhalt h4 { margin: 14px -12px 8px; padding: 6px 12px; background: var(--pl-kopf); font-size: 13.5px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
        .pl-einst #pl-einst-inhalt > :first-child > h4:first-child, .pl-einst #pl-einst-inhalt > h4:first-child { margin-top: -6px; }
        /* Einstellungen, die die Karte bisher als eigenen Kasten (.einst) in sich zeigte: ohne dessen Rahmen */
        #pl .pl-einst .einst { border: 0; border-radius: 0; padding: 0; margin: 0; background: none; }
        /* Einstellungen, die die Karte bisher als Fenster (.dialog) zeigte: hier ohne Kasten, Schatten und feste Breite */
        #pl .pl-einst .dialog { position: static; width: auto; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; background: none; overflow: visible; transform: none; animation: none; }
        /* … oder als Kasten in der Kopfzeile (.panel.settings mit eigener Überschrift .p-title) */
        #pl .pl-einst .panel { max-width: none; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; background: none; }
        #pl .pl-einst .panel > .p-title:first-child { display: none; }
        /* Erklärungen als Zeilen – gleich, wie die Karte ihre zugeklappten Erklärungen baut (details.pebs-hilfe, .hilfe, .erkl …) */
        #pl .pl-hilfe details { margin: 0; padding: 0; border: 0; border-radius: 0; background: none; box-shadow: none; }
        #pl .pl-hilfe details + details { border-top: 1px solid color-mix(in srgb, var(--pl-farbe) 18%, transparent); }
        #pl .pl-hilfe details > summary { display: flex; align-items: center; gap: 6px; margin: 0; padding: 8px 0; font-size: 14px; font-weight: 400; color: var(--primary-text-color); cursor: pointer; list-style: none; }
        #pl .pl-hilfe details > summary::-webkit-details-marker { display: none; }
        #pl .pl-hilfe details > summary ha-icon { --mdc-icon-size: 18px; flex: none; color: var(--secondary-text-color); transform: none; }
        #pl .pl-hilfe details > summary .pebs-hilfe-pfeil, #pl .pl-hilfe details > summary .pfeil, #pl .pl-hilfe details > summary ha-icon[icon^="mdi:chevron"] { display: none; }
        #pl .pl-hilfe details > :not(summary) { font-size: 13.5px; line-height: 1.45; color: var(--primary-text-color); }
        #pl .pl-hilfe details ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; }
        #pl .pl-hilfe details p { margin: 6px 0 0; }
        /* Aufklappbare Zeilen hinterlegt: zugeklappt grau, aufgeklappt oben und unten in der Farbe des Bereichs (hellgrün bzw. hellblau) */
        .pl { --pl-zeile: color-mix(in srgb, var(--primary-text-color) 9%, var(--pl-grund)); --pl-zeile-offen: color-mix(in srgb, var(--pl-farbe) 26%, var(--pl-grund)); }
        #pl .pl details > summary { background-color: var(--pl-zeile); }
        #pl .pl details[open] > summary, #pl .pl details[open]::after { background-color: var(--pl-zeile-offen); }
        #pl .pl details[open]::after { border-top: 0; color: var(--primary-text-color); }
        #pl .pl-hilfe details > summary { margin: 0 -12px; padding: 4px 42px 4px 12px; min-height: 0; }
        #pl .pl-hilfe details > summary::after { right: 12px; }
        #pl .pl-hilfe details[open]::after { margin: 10px -12px 0; padding: 2px 42px 2px 12px; background-position: right 12px center; }
        #pl .pl-einst details[open]::after { padding-top: 2px; padding-bottom: 2px; }
        /* Keine feinen Trennlinien zwischen den Abschnitten der Einstellungen: Die Überschriften-Balken trennen schon */
        #pl .pl-einst #pl-einst-inhalt section { border-top: 0; border-bottom: 0; margin: 0; padding: 0; }
        /* Kein Leerraum vor den Überschriften-Balken: oben direkt unter der Kopfzeile, dazwischen nur 6 px Luft zum Inhalt davor */
        #pl .pl-einst .pl-inhalt { padding-top: 0; }
        #pl .pl-einst #pl-einst-inhalt h3, #pl .pl-einst #pl-einst-inhalt h4 { margin-top: 6px; }
        #pl .pl-einst #pl-einst-inhalt > :first-child > h3:first-child, #pl .pl-einst #pl-einst-inhalt > :first-child > h4:first-child, #pl .pl-einst #pl-einst-inhalt > h3:first-child, #pl .pl-einst #pl-einst-inhalt > h4:first-child { margin-top: 0; }
        #pl .pl-einst #pl-einst-inhalt section > :last-child { margin-bottom: 0; }
        #pl .pl-einst #pl-einst-inhalt hr { display: none; }
        #pl .pl-hilfe details > :not(summary) { margin-top: 8px; }
        @media print { #pl { display: none; } }
      `;
    }
  }
  // ------------------------------------------------------------------ Ende „Fragezeichen und Zahnrad“

  // ------------------------------------------------------------------ Markieren und kopieren (gleich in allen peBs-Karten)
  // Home Assistant sperrt im Dashboard das Markieren (hui-root: user-select:none). Der Baustein macht Texte und Zahlen der
  // Karte wieder markierbar (am Handy lange drücken, am Rechner ziehen oder doppelklicken); Knöpfe, Reiter und Schalter
  // bleiben ausgenommen. Solange etwas markiert oder ein Zettel offen ist, hält halten() das Neuzeichnen an und holt es
  // danach nach. Der Klick am Ende einer Markierung löst nichts aus. In Diagrammen öffnet ein Tipp auf einen Teil mit
  // data-tip (HTML) oder SVG-<title> einen Zettel mit den Werten: Er bleibt stehen, bis woanders getippt wird, lässt sich
  // markieren und kopiert mit „Kopieren“ alles. zeigen(html|{text}, ereignis, element[, behaelter]) öffnet ihn auch für eigene Tooltips.
  // Optionen: nurIn = nur diese Teile markierbar, tips = eigene Tooltips der Karte (bei offenem Zettel ausgeblendet),
  // aktionen = weitere Teile, die selbst etwas tun (dort kein Zettel), titel = auch der Hinweistext (title) von HTML-Teilen.
  class PebsMarkieren {
    constructor(wurzel, optionen = {}) {
      this.wurzel = wurzel;
      this.opt = optionen;
      this.wartet = new Map(); // aufgeschobenes Neuzeichnen, je Aufruf nur das letzte
      this.zettelEl = null;
      this.tippsBlatt = null;
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsMarkieren.stil(optionen));
        const neu = [blatt];
        if (optionen.tips) {
          this.tippsBlatt = new CSSStyleSheet();
          this.tippsBlatt.replaceSync(`${optionen.tips} { visibility:hidden !important; }`);
          this.tippsBlatt.disabled = true;
          neu.push(this.tippsBlatt);
        }
        wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), ...neu];
      } catch (e) {
        /* ältere Browser: ohne eigenen Stil */
      }
      if (!wurzel || typeof wurzel.addEventListener !== "function") return; // ohne echtes DOM (Tests)
      wurzel.addEventListener("pointerdown", (e) => this._runter(e), true);
      wurzel.addEventListener("click", (e) => this._klickVorher(e), true);
      wurzel.addEventListener("click", (e) => this._klickNachher(e));
      PebsMarkieren.global();
    }

    static stil(o) {
      return `${o.nurIn || ":host"} { -webkit-user-select:text; user-select:text; -webkit-touch-callout:default; }
      ${PebsMarkieren.NICHT_MARKIERBAR} { -webkit-user-select:none; user-select:none; }
      input, textarea, [contenteditable]:not([contenteditable="false"]) { -webkit-user-select:text; user-select:text; }
      .pebs-mk-zettel { position:absolute; z-index:30; box-sizing:border-box; min-width:130px; max-width:min(300px, calc(100% - 8px));
        padding:8px 10px 6px; border-radius:10px; border:1px solid var(--divider-color, #ddd); text-align:left; white-space:normal;
        background:var(--card-background-color, var(--ha-card-background, #fff)); color:var(--primary-text-color, #212121);
        box-shadow:0 4px 14px rgba(0,0,0,.22); font-size:.82rem; line-height:1.4; font-weight:normal; letter-spacing:normal;
        -webkit-user-select:text; user-select:text; pointer-events:auto; cursor:auto; }
      .pebs-mk-inhalt { overflow-wrap:anywhere; }
      .pebs-mk-inhalt.pebs-mk-text { white-space:pre-line; }
      .pebs-mk-leiste { display:flex; justify-content:flex-end; gap:6px; margin-top:6px; }
      .pebs-mk-zettel button { all:unset; display:inline-flex; align-items:center; box-sizing:border-box; padding:3px 10px; min-height:26px;
        border-radius:13px; border:1px solid var(--divider-color, #ddd); font:inherit; font-size:.78rem; line-height:1.2;
        color:var(--primary-color, #03a9f4); background:transparent; cursor:pointer; -webkit-user-select:none; user-select:none; }
      .pebs-mk-zettel button:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
      .pebs-mk-zettel button.pebs-mk-zu { color:var(--secondary-text-color, #727272); }`;
    }

    // Markierter Text in dieser Karte?
    markiert() {
      let s = null;
      try {
        s = this.wurzel.getSelection ? this.wurzel.getSelection() : document.getSelection();
      } catch (e) {
        s = null;
      }
      if (!s || s.isCollapsed || !s.rangeCount || !String(s).trim()) return false;
      const drin = (n) => !!n && (n === this.wurzel.host || this.wurzel.contains(n));
      if (drin(s.anchorNode) || drin(s.focusNode)) return true;
      try {
        const r = s.getComposedRanges ? s.getComposedRanges({ shadowRoots: [this.wurzel] })[0] : null;
        return !!r && (drin(r.startContainer) || drin(r.endContainer));
      } catch (e) {
        return false;
      }
    }

    belegt() {
      if (this.zettelEl && !this.zettelEl.isConnected) this.zettelZu(false);
      return !!this.zettelEl || this.markiert();
    }

    // Am Anfang des Neuzeichnens: if (this._mk.halten(() => this._render())) return; – später kommt jeder Aufruf einmal dran
    halten(weiter) {
      if (!this.belegt()) return false;
      const k = String(weiter);
      this.wartet.delete(k);
      this.wartet.set(k, weiter);
      PebsMarkieren.wartende.add(this);
      return true;
    }

    nachholen() {
      if (PebsMarkieren.unten || this.belegt()) return;
      PebsMarkieren.wartende.delete(this);
      const alle = [...this.wartet.values()];
      this.wartet.clear();
      alle.forEach((f) => {
        try {
          f();
        } catch (e) {
          console.error(e);
        }
      });
    }

    // Knopf antippen beendet die Markierung, damit er wirkt; in Text tippen erledigt der Browser selbst
    _runter(e) {
      if (e.button || !this.markiert()) return;
      let weg = !!this.opt.nurIn;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.matches(PebsMarkieren.STEUERUNG)) {
          weg = true;
          break;
        }
        const st = getComputedStyle(el);
        const us = st.userSelect || st.webkitUserSelect;
        if (us && us !== "auto") {
          weg = us === "none";
          break;
        }
      }
      if (weg) {
        try {
          document.getSelection().removeAllRanges();
        } catch (e2) {
          /* nichts */
        }
      }
    }

    // Ende einer Markierung (ziehen, doppelt oder dreifach klicken): nicht auf- und zuklappen oder auswählen
    _klickVorher(e) {
      if (e.button || !this.markiert()) return;
      let zusammenfassung = false;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.matches(PebsMarkieren.STEUERUNG)) return;
        if (el.localName === "summary") zusammenfassung = true;
      }
      e.stopImmediatePropagation();
      e.stopPropagation();
      if (zusammenfassung) e.preventDefault();
    }

    _klickNachher(e) {
      if (e.button || this.markiert()) return;
      let quelle = null;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.classList.contains("pebs-mk-zettel") || el.matches(PebsMarkieren.AKTION)) return;
        if (this.opt.aktionen && el.matches(this.opt.aktionen)) return;
        if (!quelle) quelle = PebsMarkieren.quelle(el, this.opt.titel);
      }
      if (!quelle) return;
      // erst nach den Klick-Handlern der Karte: zeichnet sie dabei neu, war es eine Aktion – dann kein Zettel
      const pfad = e.composedPath();
      const ort = { clientX: e.clientX, clientY: e.clientY, composedPath: () => pfad };
      setTimeout(() => {
        if (quelle.el.isConnected && !this.markiert()) {
          this.zeigen(quelle.html != null ? quelle.html : { text: quelle.text }, ort, quelle.el);
        }
      }, 0);
    }

    static quelle(el, mitTitel) {
      const tip = el.getAttribute("data-tip");
      if (tip && tip.trim()) return { el, html: tip };
      if (typeof SVGElement !== "undefined" && el instanceof SVGElement) {
        const t = [...el.children].find((k) => k.localName === "title");
        const text = t ? t.textContent.trim() : "";
        if (text) return { el, text };
      }
      const titel = mitTitel ? (el.getAttribute("title") || "").trim() : "";
      return titel ? { el, text: titel } : null;
    }

    // Zettel mit den Werten (html: Text mit HTML der Karte, sonst { text }); behaelter: wohin (auch die Wurzel selbst)
    zeigen(inhaltWert, ereignis, el, behaelter) {
      this.zettelZu(false);
      const pfad = ereignis && ereignis.composedPath ? ereignis.composedPath() : [];
      // Kind ohne eigenes Schatten-DOM (dort würde der Zettel nicht gezeigt), sonst die Wurzel selbst
      const ohne = (x) => x && x.nodeType === 1 && !x.shadowRoot && !/^(style|link|script|template)$/.test(x.localName);
      behaelter = behaelter
        || pfad.find((x) => x && x.localName === "ha-card" && this.wurzel.contains(x))
        || (el && el.closest && el.closest("ha-card"))
        || this.wurzel.querySelector("ha-card")
        || [...this.wurzel.children].find(ohne)
        || this.wurzel;
      const mass = behaelter.host || behaelter; // an der Wurzel selbst: an der Karte messen
      const z = document.createElement("div");
      z.className = "pebs-mk-zettel";
      z.setAttribute("role", "dialog");
      z.setAttribute("aria-label", "Werte");
      z.innerHTML = '<div class="pebs-mk-inhalt"></div><div class="pebs-mk-leiste">'
        + '<button type="button" class="pebs-mk-kopieren">Kopieren</button>'
        + '<button type="button" class="pebs-mk-zu" title="Schließen" aria-label="Schließen">✕</button></div>';
      const inhalt = z.firstElementChild;
      if (typeof inhaltWert === "string") inhalt.innerHTML = inhaltWert;
      else {
        inhalt.textContent = (inhaltWert && inhaltWert.text) || "";
        inhalt.classList.add("pebs-mk-text");
      }
      z.querySelector(".pebs-mk-kopieren").addEventListener("click", async (ev) => {
        ev.stopPropagation();
        const k = ev.currentTarget;
        const ok = await PebsMarkieren.kopieren(inhalt.innerText.trim());
        k.textContent = ok ? "✓ Kopiert" : "✗ Nicht kopiert";
        clearTimeout(k._uhr);
        k._uhr = setTimeout(() => { k.textContent = "Kopieren"; }, 1800);
      });
      z.querySelector(".pebs-mk-zu").addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.zettelZu();
      });
      if (getComputedStyle(mass).position === "static") mass.style.position = "relative";
      behaelter.appendChild(z);
      this.zettelEl = z;
      PebsMarkieren.offen.add(this);
      if (this.tippsBlatt) this.tippsBlatt.disabled = false;
      this._legen(z, mass, ereignis, el);
    }

    _legen(z, b, e, el) {
      const er = el && el.getBoundingClientRect ? el.getBoundingClientRect() : b.getBoundingClientRect();
      const x = e && e.clientX ? e.clientX : er.left + er.width / 2;
      const y = e && e.clientY ? e.clientY : er.top + er.height / 2;
      const br = b.getBoundingClientRect();
      const ox = br.left + b.clientLeft;
      const oy = br.top + b.clientTop;
      const zb = z.offsetWidth;
      const zh = z.offsetHeight;
      const bb = b.clientWidth;
      const bh = b.clientHeight;
      const links = Math.max(4, Math.min(x - ox - zb / 2, bb - zb - 4));
      let oben = y - oy + 16;
      if (oben + zh > bh - 4 && y - oy - zh - 16 >= 4) oben = y - oy - zh - 16;
      const st = getComputedStyle(b);
      const schneidet = st.overflowX !== "visible" || st.overflowY !== "visible";
      if (schneidet && (oben + zh > bh - 2 || oben < 2 || zb > bb - 8)) {
        // Karte zu klein und schneidet ab: über allem am Bildschirm festmachen
        z.style.position = "fixed";
        const fl = Math.max(4, Math.min(x - zb / 2, window.innerWidth - zb - 4));
        const fo = y + 16 + zh > window.innerHeight - 4 ? Math.max(4, y - zh - 16) : y + 16;
        z.style.left = `${fl}px`;
        z.style.top = `${fo}px`;
        const ist = z.getBoundingClientRect(); // ein Vorfahr mit transform verschiebt „fixed“ – ausgleichen
        z.style.left = `${2 * fl - ist.left}px`;
        z.style.top = `${2 * fo - ist.top}px`;
        return;
      }
      z.style.left = `${links}px`;
      z.style.top = `${oben}px`;
    }

    zettelZu(nachholen = true) {
      if (this.zettelEl) this.zettelEl.remove();
      this.zettelEl = null;
      PebsMarkieren.offen.delete(this);
      if (this.tippsBlatt) this.tippsBlatt.disabled = true;
      if (nachholen) PebsMarkieren.spaeter();
    }

    static async kopieren(text) {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (e) {
        /* weiter mit dem alten Weg */
      }
      const feld = document.createElement("textarea");
      feld.value = text;
      feld.setAttribute("readonly", "");
      feld.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
      document.body.appendChild(feld);
      feld.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (e) {
        ok = false;
      }
      feld.remove();
      return ok;
    }

    static spaeter(ms = 150) {
      clearTimeout(PebsMarkieren.uhr);
      PebsMarkieren.uhr = setTimeout(() => [...PebsMarkieren.wartende].forEach((m) => m.nachholen()), ms);
    }

    static global() {
      if (PebsMarkieren.bereit || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
      PebsMarkieren.bereit = true;
      document.addEventListener("selectionchange", () => PebsMarkieren.spaeter());
      window.addEventListener("pointerdown", (e) => {
        PebsMarkieren.unten = true;
        const pfad = e.composedPath();
        [...PebsMarkieren.offen].forEach((m) => {
          if (!pfad.includes(m.zettelEl)) m.zettelZu();
        });
        // Tipp außerhalb einer wartenden Karte beendet deren Markierung – wo nichts markierbar ist, hebt der Browser
        // sie sonst nicht auf und die Karte bliebe angehalten
        if (!e.button) {
          [...PebsMarkieren.wartende].forEach((m) => {
            if (!pfad.includes(m.wurzel.host) && m.markiert()) {
              try {
                document.getSelection().removeAllRanges();
              } catch (e2) {
                /* nichts */
              }
            }
          });
        }
      }, true);
      const hoch = () => {
        PebsMarkieren.unten = false;
        PebsMarkieren.spaeter(300);
      };
      window.addEventListener("pointerup", hoch, true);
      window.addEventListener("pointercancel", hoch, true);
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") [...PebsMarkieren.offen].forEach((m) => m.zettelZu());
      }, true);
    }
  }
  PebsMarkieren.wartende = new Set();
  PebsMarkieren.offen = new Set();
  PebsMarkieren.unten = false;
  PebsMarkieren.LEER = { halten: () => false, zeigen() {}, zettelZu() {}, markiert: () => false };
  PebsMarkieren.STEUERUNG = "button, a[href], input, select, textarea, label, option, [role=tab], [role=link], [role=menuitem], "
    + "[role=option], [role=checkbox], [role=switch], [role=slider], [contenteditable]:not([contenteditable=false]), ha-icon-button, "
    + "ha-button, mwc-button, ha-switch, ha-checkbox, ha-radio, ha-select, ha-textfield, ha-slider, ha-formfield";
  PebsMarkieren.AKTION = `${PebsMarkieren.STEUERUNG}, summary, [role=button], [data-aktion], [data-action], [data-a], [data-tab], [data-pick], [onclick]`;
  PebsMarkieren.NICHT_MARKIERBAR = "button, label, select, option, [role=tab], [role=switch], [role=checkbox], [draggable=true], "
    + "ha-icon, ha-svg-icon, ha-state-icon, ha-icon-button, ha-button, mwc-button, ha-switch, ha-checkbox, ha-radio, ha-slider, ha-select";
  // ------------------------------------------------------------------ Ende „Markieren und kopieren“

  // ------------------------------------------------------------------ Weitergeben (gleich in allen peBs-Karten)
  // Unter jeder Einschätzung und jedem Eintrag – Befunden, Hinweisen, Empfehlungen, Fristen, Buchungen, Antworten von
  // Claude … – stehen vier Knöpfe: „Kopieren“ legt Titel und Text in die Zwischenablage (auch ohne HTTPS). „Teilen“ schickt
  // sie an eine App: in der Android-App von Home Assistant über die Android-Auswahl „Teilen mit …“ (ein intent:-Link, den
  // die App an Android weiterreicht), im Browser mit HTTPS über die Teilen-Funktion des Systems, sonst wird kopiert.
  // „Als Aufgabe“ öffnet das Formular „Neue Aufgabe“ von peBs Familienaufgaben vorausgefüllt über der Seite (ohne
  // Familienaufgaben fehlt der Knopf). „Claude fragen“ schickt eine Frage samt Text des Eintrags an den peBs Assistenten
  // (Dienst frage); dieselbe Claude-Aufgabe, die dort die Dokumente auswertet, beantwortet sie. Frage, Stand und Antwort
  // stehen danach unter dem Eintrag (Websocket pebs_assistent/fragen) – die Antwort wieder mit Kopieren, Teilen, Als
  // Aufgabe. Unter der letzten Antwort steht „Antworten“: Das Feld öffnet sich genau dort, die Antwort geht mit
  // antwort_auf als weitere Frage zum selben Eintrag (Assistent ab 1.68.0). Mit erledigen = { domain, ziel, was } – nur
  // bei Einträgen, die sich abhaken lassen, z. B. offenen Hinweisen – darf Claude den Eintrag abhaken, wenn die Frage
  // sagt, dass er erledigt ist: Der Assistent ruft dann <domain>.eintrag_erledigt auf (ziel, auftrag, grund, antwort →
  // ok, text, ziele); das Ergebnis steht unter der Antwort, mit „Rückgängig“ (Dienst auftrag, aktion erledigt_zurueck).
  // Angelegte Aufgaben merkt sich peBs Familienaufgaben (ab 1.13.0, Feld „verweis“ = Schlüssel des Eintrags,
  // Dienst verweise): Unter dem Eintrag steht dann auf jedem Gerät „Als Aufgabe angelegt: …“ mit Link, erledigte mit
  // „erledigt“, gelöschte nicht mehr (bei älteren Fassungen nur auf dem Gerät, das sie angelegt hat).
  // Karte: PebsWeitergeben.knoepfe(this, { id, titel, text, quelle, tags, aufgabe, notiz, kopieren, betreff, frist,
  // geplant, fragen, dom }[, { klasse, kompakt }]) gibt die Leiste als HTML zurück – id = fester Schlüssel des Eintrags
  // (sonst der Titel), quelle = Name der Integration, aufgabe = Titel der Aufgabe (sonst titel), notiz = Notiz der Aufgabe
  // (sonst Titel, Text und Herkunft), kopieren = nur dieser Text beim Kopieren, frist bzw. geplant = Frist bzw. Termin der
  // Aufgabe (JJJJ-MM-TT; vergangene Daten bleiben leer), fragen: false = ohne „Claude fragen“ (z. B. wo die Karte eigene
  // Rückfragen hat), dom: true bzw. ein CSS-Selektor = den Text erst beim Tippen aus dem umgebenden Bereich lesen (was
  // dort zu sehen ist, ohne Knöpfe und Eingabefelder) – für Abschnitte, deren Text sich schwer zusammensetzen lässt.
  // Klicks und Eingaben fängt der Baustein selbst an this.shadowRoot ab, in der Erfassungsphase – so klappt ein
  // umgebender Klick-Bereich nichts auf oder zu. PebsWeitergeben.text(...teile) setzt Zeilen ohne leere Teile zusammen.
  class PebsWeitergeben {
    static knoepfe(karte, e, opt = {}) {
      if (!karte || !e || !(e.titel || e.text)) return "";
      const k = PebsWeitergeben.schluessel(e);
      PebsWeitergeben.ablegen(karte, k, e);
      PebsWeitergeben.binden(karte);
      if (!PebsWeitergeben.karten) PebsWeitergeben.karten = new Set();
      PebsWeitergeben.karten.add(karte);
      PebsWeitergeben.verweiseLaden(karte);
      const esc = PebsWeitergeben.esc;
      const knopf = (art, icon, text, hinweis) => `<button type="button" class="pebs-wg-knopf" data-pebs-wg="${art}" data-pebs-wg-k="${k}" title="${esc(hinweis)}"><ha-icon icon="${icon}"></ha-icon><span>${text}</span></button>`;
      const fragen = PebsWeitergeben.fragenDa(karte, e);
      if (fragen) PebsWeitergeben.fragenLaden(karte, e.quelle);
      const klassen = ["pebs-wg", opt.klasse || "", opt.kompakt ? "pebs-wg-kompakt" : ""].filter(Boolean).join(" ");
      return `<div class="${esc(klassen)}" data-pebs-wg-leiste="${k}">`
        + knopf("kopieren", "mdi:content-copy", "Kopieren", "Text in die Zwischenablage kopieren")
        + knopf("teilen", "mdi:share-variant", "Teilen", "An eine App senden, z. B. WhatsApp oder E-Mail")
        + (PebsWeitergeben.aufgabenDa(karte) ? knopf("aufgabe", "mdi:clipboard-plus-outline", "Als Aufgabe", "Als Aufgabe in peBs Familienaufgaben anlegen – das Formular öffnet sich vorausgefüllt") : "")
        + (fragen ? knopf("fragen", "mdi:chat-question-outline", "Claude fragen", "Frage zu diesem Eintrag an Claude – die Antwort erscheint hier") : "")
        + `<div class="pebs-wg-unten" data-pebs-wg-unten="${k}">${PebsWeitergeben.untenHtml(karte, k, e)}</div></div>`;
    }

    // Zeilen zusammensetzen: leere Teile fallen weg, Listen werden aufgelöst
    static text(...teile) {
      return teile.flat(3).map((t) => (t === null || t === undefined || t === false ? "" : String(t).trim())).filter(Boolean).join("\n");
    }

    static schluessel(e) {
      const s = `${e.quelle || ""}|${e.id || e.titel || e.text || ""}`;
      let h = 0x811c9dc5;
      for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
      return `w${h.toString(36)}`;
    }

    static ablegen(karte, k, e) {
      if (!karte.__pebsWg) karte.__pebsWg = new Map();
      const m = karte.__pebsWg;
      m.delete(k);
      m.set(k, e);
      if (m.size > 800) [...m.keys()].slice(0, 400).forEach((alt) => m.delete(alt));
    }

    static binden(karte) {
      const w = karte.shadowRoot;
      if (!w || typeof w.addEventListener !== "function") return;
      if (!w.__pebsWgBlatt) {
        try {
          w.__pebsWgBlatt = new CSSStyleSheet();
          w.__pebsWgBlatt.replaceSync(PebsWeitergeben.STIL);
        } catch (x) {
          w.__pebsWgBlatt = "ohne"; // ältere Browser: ohne eigenen Stil
        }
      }
      // Setzt eine Karte ihre Stile später neu, den eigenen wieder dazunehmen
      if (w.__pebsWgBlatt !== "ohne" && Array.isArray(w.adoptedStyleSheets) && !w.adoptedStyleSheets.includes(w.__pebsWgBlatt)) {
        try {
          w.adoptedStyleSheets = [...w.adoptedStyleSheets, w.__pebsWgBlatt];
        } catch (x) {
          /* ohne eigenen Stil */
        }
      }
      if (w.__pebsWgAn) return;
      w.__pebsWgAn = true;
      w.addEventListener("click", (ev) => {
        const el = ev.target && ev.target.closest ? ev.target.closest("[data-pebs-wg]") : null;
        if (el) {
          ev.preventDefault();
          ev.stopPropagation();
          PebsWeitergeben.klick(karte, el);
        } else if (ev.target && ev.target.closest && ev.target.closest(".pebs-wg-form")) {
          ev.stopPropagation(); // Tipp ins Frage-Feld: nichts auf- oder zuklappen
        }
      }, true);
      // Eingaben im Frage-Feld merken (übersteht das Neuzeichnen der Karte) und nicht an die Karte weitergeben
      const eingabe = (ev) => {
        const el = ev.target;
        if (!el || !el.dataset || !el.dataset.pebsWgFeld) return;
        ev.stopPropagation();
        const f = karte.__pebsWgFrage;
        if (f) f[el.dataset.pebsWgFeld] = el.value;
        PebsWeitergeben.schreibmarke(karte, el);
      };
      w.addEventListener("input", eingabe, true);
      w.addEventListener("change", eingabe, true);
      w.addEventListener("keydown", (ev) => {
        if (ev.target && ev.target.dataset && ev.target.dataset.pebsWgFeld) ev.stopPropagation();
      }, true);
      ["focusin", "keyup", "pointerup"].forEach((art) => w.addEventListener(art, (ev) => PebsWeitergeben.schreibmarke(karte, ev.target), true));
      // Verlässt man das Frage-Feld selbst (es ist danach noch da), bleibt es beim Neuzeichnen unausgewählt
      w.addEventListener("focusout", (ev) => {
        const el = ev.target;
        if (!el || !el.dataset || el.dataset.pebsWgFeld !== "text") return;
        setTimeout(() => {
          const f = karte.__pebsWgFrage;
          if (f && el.isConnected && w.activeElement !== el) f.tippt = 0;
        }, 0);
      }, true);
      // Zeichnet die Karte neu, während im Frage-Feld getippt wird: Feld wieder auswählen, Schreibmarke an dieselbe Stelle
      if (!w.__pebsWgBeobachter && typeof MutationObserver === "function") {
        w.__pebsWgBeobachter = new MutationObserver(() => {
          const f = karte.__pebsWgFrage;
          if (!f || !f.tippt || Date.now() - f.tippt > 300000) return;
          const feld = w.querySelector(`[data-pebs-wg-unten="${f.k}"] textarea`);
          if (!feld || w.activeElement === feld || (w.activeElement && w.activeElement !== feld)) return;
          const pos = Math.min(typeof f.pos === "number" ? f.pos : feld.value.length, feld.value.length);
          try {
            feld.focus({ preventScroll: true }); // löst „focusin“ aus und würde die Stelle überschreiben – daher vorher gemerkt
            feld.setSelectionRange(pos, pos);
            f.pos = pos;
          } catch (x) {
            /* Feld nicht auswählbar */
          }
        });
        w.__pebsWgBeobachter.observe(w, { childList: true, subtree: true });
      }
    }

    // Merkt, dass im Frage-Feld getippt wird, und wo die Schreibmarke steht
    static schreibmarke(karte, el) {
      if (!el || !el.dataset || el.dataset.pebsWgFeld !== "text") return;
      const f = karte.__pebsWgFrage;
      if (!f) return;
      f.tippt = Date.now();
      if (typeof el.selectionStart === "number") f.pos = el.selectionStart;
    }

    static async klick(karte, el) {
      const art = el.dataset.pebsWg;
      if (art === "oeffnen") {
        PebsWeitergeben.navigieren(el.getAttribute("href"));
        return;
      }
      if (el.disabled) return;
      const k = el.dataset.pebsWgK;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      if (art === "frage-weg") {
        await PebsWeitergeben.frageWeg(karte, el);
        return;
      }
      if (art === "erledigt-zurueck") {
        await PebsWeitergeben.erledigtZurueck(karte, el);
        return;
      }
      if (!e) return;
      if (e.dom) {
        e.text = PebsWeitergeben.bereichText(el, e);
        if (e.text.startsWith(`${e.titel}\n`)) e.text = e.text.slice(e.titel.length + 1);
      }
      if (art === "kopieren") {
        const ok = await PebsWeitergeben.kopieren(PebsWeitergeben.kopierText(e));
        PebsWeitergeben.meldung(karte, el, ok ? "Kopiert" : "Kopieren ging nicht", ok);
      } else if (art === "teilen") {
        await PebsWeitergeben.teilen(karte, el, e);
      } else if (art === "aufgabe") {
        await PebsWeitergeben.alsAufgabe(karte, el, e, k);
      } else if (art === "fragen") {
        PebsWeitergeben.fragenFormular(karte, k);
      } else if (art === "antworten") {
        PebsWeitergeben.fragenFormular(karte, k, el.dataset.pebsWgQ || "");
      } else if (art === "fragen-zu") {
        karte.__pebsWgFrage = null;
        PebsWeitergeben.aktualisieren(karte, k);
      } else if (art === "senden") {
        await PebsWeitergeben.fragenSenden(karte, el, e, k);
      }
    }

    // Sichtbarer Text des Bereichs um die Leiste (ohne Knöpfe, Felder, Symbole und Erklärungen)
    static bereichText(el, e) {
      const leiste = el && el.closest ? el.closest("[data-pebs-wg-leiste]") : null;
      if (!leiste) return e.text || "";
      const wurzel = (typeof e.dom === "string" && leiste.closest(e.dom)) || leiste.parentElement;
      return PebsWeitergeben.domText(wurzel);
    }

    static domText(wurzel) {
      if (!wurzel) return "";
      const BLOCK = /^(DIV|P|LI|TR|H[1-6]|SECTION|TABLE|THEAD|TBODY|UL|OL|DL|DT|DD|DETAILS|SUMMARY|FIGURE|ARTICLE|HEADER|FOOTER|BLOCKQUOTE|PRE|HA-CARD)$/;
      const WEG = /^(BUTTON|SELECT|OPTION|INPUT|TEXTAREA|SCRIPT|STYLE|SVG|HA-ICON|DATALIST|TEMPLATE|CANVAS|IMG)$/;
      // Anzeigeart laut Stil: Ausgeblendetes fällt weg; Kästchen in der Zeile (Chips, Marken) bekommen Abstand
      const anzeige = (n) => {
        try {
          return typeof getComputedStyle === "function" && n.isConnected ? getComputedStyle(n).display || "" : "";
        } catch (_) {
          return "";
        }
      };
      let aus = "";
      const gehe = (n) => {
        if (n.nodeType === 3) {
          aus += n.nodeValue.replace(/\s+/g, " ");
          return;
        }
        if (n.nodeType !== 1) return;
        const t = String(n.tagName).toUpperCase();
        const kl = n.classList;
        if (WEG.test(t) || (kl && (kl.contains("pebs-wg") || kl.contains("pebs-hilfe") || kl.contains("pebs-mk-zettel")))) return;
        if (t === "BR") {
          aus += "\n";
          return;
        }
        const d = n === wurzel ? "" : anzeige(n);
        if (d === "none") return;
        const block = BLOCK.test(t);
        const kaestchen = !block && d !== "" && d !== "inline" && d !== "contents" && !/^table-/.test(d);
        if (block) aus += "\n";
        else if (kaestchen) aus += " ";
        if (t === "DETAILS" && !n.open) {
          const kopf = [...n.children].find((c) => String(c.tagName).toUpperCase() === "SUMMARY");
          if (kopf) gehe(kopf);
          aus += "\n";
          return;
        }
        n.childNodes.forEach(gehe);
        if (t === "TH") aus += ": ";
        else if (t === "TD") aus += "  ";
        if (block) aus += "\n";
        else if (kaestchen) aus += " ";
      };
      gehe(wurzel);
      return aus.split("\n").map((z) => z.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n");
    }

    static kopierText(e) {
      if (e.kopieren !== undefined && e.kopieren !== null) return String(e.kopieren);
      return [e.titel, e.text].map((x) => String(x || "").trim()).filter(Boolean).join("\n\n");
    }

    static teilText(e) {
      const teile = [e.titel, e.text].map((x) => String(x || "").trim()).filter(Boolean);
      if (e.quelle) teile.push(`– aus ${e.quelle} (Home Assistant)`);
      return teile.join("\n\n");
    }

    static kuerzen(t, n) {
      const x = String(t || "").trim();
      return x.length <= n ? x : `${x.slice(0, n - 1).trimEnd()}…`;
    }

    // Zwischenablage – ohne HTTPS (lokale Adresse, VPN) gibt es navigator.clipboard nicht, dann über ein Textfeld
    static async kopieren(text) {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (x) {
        /* weiter mit dem alten Weg */
      }
      const feld = document.createElement("textarea");
      feld.value = text;
      feld.setAttribute("readonly", "");
      feld.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
      document.body.appendChild(feld);
      feld.select();
      try {
        feld.setSelectionRange(0, text.length);
      } catch (x) {
        /* nicht überall nötig */
      }
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (x) {
        ok = false;
      }
      feld.remove();
      return ok;
    }

    // Android-App von Home Assistant (WebView mit der Schnittstelle „externalApp“)
    static androidApp() {
      const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
      return !!window.externalApp || (/Android/i.test(ua) && /Home ?Assistant\//i.test(ua));
    }

    // Die WebView der Android-App kennt navigator.share nicht – dort öffnet ein intent:-Link die Auswahl „Teilen mit …“
    static async teilen(karte, el, e) {
      const titel = e.betreff || e.titel || "";
      const text = PebsWeitergeben.teilText(e);
      if (PebsWeitergeben.androidApp()) {
        const k = encodeURIComponent;
        window.location.href = `intent:#Intent;action=android.intent.action.SEND;type=text/plain;S.android.intent.extra.SUBJECT=${k(titel)};S.android.intent.extra.TEXT=${k(text)};end`;
        return;
      }
      if (navigator.share) {
        try {
          await navigator.share({ title: titel, text });
          return;
        } catch (err) {
          if (err && err.name === "AbortError") return; // Auswahl geschlossen
        }
      }
      const ok = await PebsWeitergeben.kopieren(text);
      PebsWeitergeben.meldung(karte, el, ok ? "Kopiert – in der App einfügen" : "Teilen geht hier nicht", ok);
    }

    static aufgabenDa(karte) {
      const h = karte && karte._hass;
      return !!((h && h.services && h.services.familienaufgaben)
        || (typeof customElements !== "undefined" && customElements.get(PebsWeitergeben.FA_KARTE)));
    }

    // Sprunglink zur Aufgabe auf der Seite mit der Karte von peBs Familienaufgaben (Option „Link“ der Integration)
    static faLink(hass, id) {
      const st = (hass && hass.states) || {};
      let s = st["sensor.familienaufgaben"];
      if (!s) {
        const n = Object.keys(st).find((x) => x.startsWith("sensor.familienaufgaben") && "in_planung" in ((st[x] && st[x].attributes) || {}));
        s = n ? st[n] : null;
      }
      const basis = (s && s.attributes && s.attributes.link) || "/familienaufgaben";
      return `${basis}${basis.includes("?") ? "&" : "?"}aufgabe=${encodeURIComponent(id)}`;
    }

    // Formular von peBs Familienaufgaben vorausgefüllt über dieser Seite (ab Familienaufgaben 1.10.0); ältere Fassungen
    // legen nach Rückfrage direkt an. Abbrechen, Schließen oder die Zurück-Taste legen nichts an.
    static async alsAufgabe(karte, el, e, k) {
      const hass = karte._hass;
      const vorlage = {
        titel: PebsWeitergeben.kuerzen(String(e.aufgabe || e.titel || e.text || "").replace(/\s+/g, " "), 120),
        notiz: PebsWeitergeben.kuerzen(e.notiz || PebsWeitergeben.teilText(e), 5000),
        tags: Array.isArray(e.tags) ? e.tags : e.tags ? [e.tags] : [],
        quelle: e.quelle || "",
        verweis: k,
      };
      const tag = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || "")) ? String(x) : "");
      if (tag(e.frist)) vorlage.frist = tag(e.frist);
      if (tag(e.geplant)) vorlage.geplant = tag(e.geplant);
      const K = typeof customElements !== "undefined" ? customElements.get(PebsWeitergeben.FA_KARTE) : null;
      let r = null;
      el.disabled = true;
      try {
        if (K && typeof K.neueAufgabe === "function") {
          r = await K.neueAufgabe(hass, vorlage); // null = abgebrochen
        } else if (hass && hass.services && hass.services.familienaufgaben && hass.services.familienaufgaben.speichern) {
          // eslint-disable-next-line no-alert
          if (!confirm(`Aufgabe „${vorlage.titel}“ in peBs Familienaufgaben anlegen?`)) return;
          const aufgabe = { titel: vorlage.titel, notiz: vorlage.notiz, tags: vorlage.tags, verweis: k };
          if (vorlage.frist && vorlage.frist >= PebsWeitergeben.heute()) aufgabe.frist = vorlage.frist;
          if (vorlage.geplant && vorlage.geplant >= PebsWeitergeben.heute()) aufgabe.geplant = vorlage.geplant;
          const w = await hass.callWS({ type: "call_service", domain: "familienaufgaben", service: "speichern", service_data: { aufgabe }, return_response: true });
          const a = (w && w.response) || {};
          if (!a.ok || !a.aufgabe) throw new Error(a.fehler || "Speichern ging nicht.");
          r = { id: a.aufgabe.id, titel: a.aufgabe.titel };
          PebsWeitergeben.meldung(karte, el, "Aufgabe angelegt", true);
        } else {
          PebsWeitergeben.meldung(karte, el, "peBs Familienaufgaben fehlt", false);
        }
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      } finally {
        el.disabled = false;
      }
      if (r && r.id) {
        const mitVerweis = !!(hass && hass.services && hass.services.familienaufgaben && hass.services.familienaufgaben.verweise);
        PebsWeitergeben.merken(k, { id: r.id, titel: r.titel || vorlage.titel, link: r.link || PebsWeitergeben.faLink(hass, r.id), verweis: mitVerweis });
        PebsWeitergeben.aktualisieren(karte, k);
        PebsWeitergeben.verweiseLaden(karte, true);
      }
    }

    static heute() {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }

    // Angelegte Aufgaben aus peBs Familienaufgaben (ab 1.13.0): Verweis → { id, titel, status, link } – für alle Karten
    // der Seite zusammen, höchstens einmal je Minute (sofort = nach dem Anlegen); ohne den Dienst bleibt es beim Gerät
    static async verweiseLaden(karte, sofort = false) {
      const hass = karte && karte._hass;
      if (!hass || !hass.services || !hass.services.familienaufgaben || !hass.services.familienaufgaben.verweise) return;
      if (typeof hass.callWS !== "function") return;
      const s = PebsWeitergeben.server || (PebsWeitergeben.server = { zeit: 0, laeuft: null, liste: null });
      if (s.laeuft) {
        if (!sofort) return;
        await s.laeuft;
      }
      if (!sofort && Date.now() - s.zeit < 60000) return;
      const start = Date.now();
      s.zeit = start;
      s.laeuft = (async () => {
        try {
          const w = await hass.callWS({ type: "call_service", domain: "familienaufgaben", service: "verweise", service_data: {}, return_response: true });
          const v = w && w.response && w.response.verweise;
          if (v && typeof v === "object") {
            s.liste = v;
            s.stand = start;
          }
        } catch (x) {
          /* ohne Liste: nur, was dieses Gerät sich gemerkt hat */
        }
      })();
      await s.laeuft;
      s.laeuft = null;
      for (const kk of [...(PebsWeitergeben.karten || [])]) {
        if (!kk.isConnected) PebsWeitergeben.karten.delete(kk);
        else if (kk.shadowRoot && typeof kk.shadowRoot.querySelectorAll === "function") {
          kk.shadowRoot.querySelectorAll("[data-pebs-wg-unten]").forEach((u) => PebsWeitergeben.angelegtZeigen(kk, u.dataset.pebsWgUnten));
        }
      }
    }

    // Aufgabe zu einem Eintrag: aus peBs Familienaufgaben (jedes Gerät), sonst was sich dieses Gerät gemerkt hat
    static angelegt(k) {
      const liste = PebsWeitergeben.server && PebsWeitergeben.server.liste;
      const a = liste && liste[k];
      if (a && a.id) return { id: a.id, titel: a.titel, link: a.link, erledigt: a.status === "erledigt" };
      const g = PebsWeitergeben.gemerkt()[k] || null;
      // mit Verweis angelegt, laut der Liste (geholt nach dem Anlegen) aber nicht mehr da: inzwischen gelöscht
      if (g && (g.verweis || g.server) && liste && (PebsWeitergeben.server.stand || 0) > (g.zeit || 0)) return null;
      return g;
    }

    static angelegtHtml(k) {
      const a = PebsWeitergeben.angelegt(k);
      if (!a || !a.link) return "";
      const esc = PebsWeitergeben.esc;
      return `<span class="pebs-wg-angelegt"><ha-icon icon="mdi:clipboard-check-outline"></ha-icon><span>Als Aufgabe angelegt: <a href="${esc(a.link)}" data-pebs-wg="oeffnen" title="In peBs Familienaufgaben öffnen">${esc(a.titel || "öffnen")}</a>${a.erledigt ? " · erledigt" : ""}</span></span>`;
    }

    // Nur den Hinweis „Als Aufgabe angelegt“ unter einer Leiste erneuern (das Frage-Feld bleibt, wie es ist)
    static angelegtZeigen(karte, k) {
      const w = karte.shadowRoot;
      if (!w || typeof w.querySelectorAll !== "function") return;
      const neu = PebsWeitergeben.angelegtHtml(k);
      w.querySelectorAll(`[data-pebs-wg-unten="${k}"]`).forEach((u) => {
        const alt = u.querySelector(".pebs-wg-angelegt");
        if ((alt ? alt.outerHTML : "") === neu) return;
        if (alt) alt.remove();
        if (neu) u.insertAdjacentHTML("afterbegin", neu);
      });
    }

    // Angelegte Aufgaben je Eintrag auf diesem Gerät (Browser bzw. App) – peBs Familienaufgaben gleicht den Speicher ab,
    // daher nach 20 Sekunden neu lesen
    static gemerkt() {
      if (!PebsWeitergeben.liste || Date.now() - (PebsWeitergeben.listeZeit || 0) > 20000) {
        PebsWeitergeben.listeZeit = Date.now();
        let d = {};
        try {
          d = JSON.parse(window.localStorage.getItem(PebsWeitergeben.SPEICHER) || "{}") || {};
        } catch (x) {
          d = {};
        }
        PebsWeitergeben.liste = d && typeof d === "object" ? d : {};
      }
      return PebsWeitergeben.liste;
    }

    static merken(k, a) {
      PebsWeitergeben.liste = null; // andere Karten haben vielleicht inzwischen etwas gemerkt
      const d = PebsWeitergeben.gemerkt();
      d[k] = { ...a, zeit: Date.now() };
      const alle = Object.entries(d);
      if (alle.length > 300) alle.sort((x, y) => (x[1].zeit || 0) - (y[1].zeit || 0)).slice(0, alle.length - 300).forEach(([n]) => delete d[n]);
      try {
        window.localStorage.setItem(PebsWeitergeben.SPEICHER, JSON.stringify(d));
      } catch (x) {
        /* ohne Speicher nur bis zum Neuladen */
      }
    }

    // Unter den Knöpfen: angelegte Aufgabe, Hinweis nach dem Senden, Frage-Feld, Fragen mit Antworten
    static untenHtml(karte, k, e) {
      const esc = PebsWeitergeben.esc;
      let html = PebsWeitergeben.angelegtHtml(k);
      if (!e || e.fragen === false) return html;
      const h = PebsWeitergeben.hinweise.get(k);
      if (h && Date.now() - h.zeit < 120000) html += `<div class="pebs-wg-klein">${esc(h.text)}</div>`;
      const f = karte.__pebsWgFrage;
      if (f && f.k === k && !f.auf) html += PebsWeitergeben.formularHtml(f, k, e); // „Antworten“: unter der Antwort
      return html + PebsWeitergeben.fragenHtml(karte, k, e);
    }

    // Nach einer Änderung nur die Teile unter den Knöpfen neu zeichnen (die Karte selbst bleibt, wie sie ist)
    static aktualisieren(karte, k) {
      const w = karte.shadowRoot;
      if (!w || typeof w.querySelectorAll !== "function") return;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      w.querySelectorAll(`[data-pebs-wg-unten="${k}"]`).forEach((u) => {
        u.innerHTML = PebsWeitergeben.untenHtml(karte, k, e);
      });
    }

    // ---- Claude fragen (über den peBs Assistenten)

    static fragenDa(karte, e) {
      if (!e || e.fragen === false || !e.quelle) return false;
      const h = karte && karte._hass;
      if (!(h && h.services && h.services.pebs_assistent && h.services.pebs_assistent.frage)) return false;
      const c = PebsWeitergeben.fragenCache.get(e.quelle);
      return !(c && c.darf === false);
    }

    static fragenLaden(karte, herkunft, jetzt = false) {
      const hass = karte && karte._hass;
      if (!hass || typeof hass.callWS !== "function") return Promise.resolve();
      let c = PebsWeitergeben.fragenCache.get(herkunft);
      if (!c) {
        c = { zeit: 0, liste: [], darf: true, laedt: null, karten: new Set() };
        PebsWeitergeben.fragenCache.set(herkunft, c);
      }
      c.karten.add(karte);
      if (c.laedt) return c.laedt;
      if (!jetzt && Date.now() - c.zeit < 120000) return Promise.resolve();
      c.laedt = hass.callWS({ type: "pebs_assistent/fragen", herkunft }).then((r) => {
        c.liste = (r && r.fragen) || [];
        c.sofort = !!(r && r.sofort);
        c.naechster = (r && r.naechster_lauf) || "";
        c.darf = true;
      }).catch((err) => {
        if (err && (err.code === "unauthorized" || /unauthori/i.test(String(err.message || err.code || "")))) c.darf = false;
      }).finally(() => {
        c.zeit = Date.now();
        c.laedt = null;
        [...c.karten].forEach((kt) => {
          if (kt.isConnected === false) {
            c.karten.delete(kt);
            return;
          }
          (kt.__pebsWg ? [...kt.__pebsWg.entries()] : []).forEach(([k, e]) => {
            if (e.quelle === herkunft) PebsWeitergeben.aktualisieren(kt, k);
          });
        });
        // Offene Fragen: in einer Minute wieder nachsehen
        clearTimeout(c.uhr);
        if (c.karten.size && c.liste.some((f) => (f.auftraege || []).some((x) => PebsWeitergeben.OFFEN.includes(x.status)))) {
          c.uhr = setTimeout(() => {
            const kt = [...c.karten].find((x) => x.isConnected !== false);
            if (kt) PebsWeitergeben.fragenLaden(kt, herkunft, true);
          }, 60000);
        }
      });
      return c.laedt;
    }

    // auf = Kennung der Antwort von Claude, auf die man antwortet („Antworten“) – das Feld steht dann unter ihr
    static fragenFormular(karte, k, auf = "") {
      const alt = karte.__pebsWgFrage;
      karte.__pebsWgFrage = alt && alt.k === k && (alt.auf || "") === auf ? null : { k, text: "", wann: "sofort", auf };
      if (alt && alt.k !== k) PebsWeitergeben.aktualisieren(karte, alt.k);
      PebsWeitergeben.aktualisieren(karte, k);
      if (karte.__pebsWgFrage) {
        const feld = karte.shadowRoot && karte.shadowRoot.querySelector(`[data-pebs-wg-unten="${k}"] textarea`);
        if (feld) feld.focus();
      }
    }

    static formularHtml(f, k, e) {
      const esc = PebsWeitergeben.esc;
      const c = PebsWeitergeben.fragenCache.get(e.quelle) || {};
      const optionen = [["sofort", c.sofort === false ? "Sofort (ohne Token: beim nächsten Lauf)" : "Sofort"], ["stunden:1", "In 1 Stunde"],
        ["stunden:3", "In 3 Stunden"], ["morgen", "Morgen früh"], ["lauf", "Mit dem nächsten Lauf"]];
      const platz = f.auf ? "Deine Antwort – z. B. „Passt so, ist für mich in Ordnung“"
        : "Frage an Claude zu diesem Eintrag – z. B. „Was ist das?“ oder „Was soll ich tun?“";
      const abhaken = e.erledigen ? " Schreibst du, dass die Sache für dich erledigt oder in Ordnung ist, hakt Claude den Eintrag selbst ab – mit „Rückgängig“ darunter." : "";
      return `<div class="pebs-wg-form${f.auf ? " pebs-wg-antwort" : ""}"><textarea data-pebs-wg-feld="text" rows="2" placeholder="${esc(platz)}">${esc(f.text || "")}</textarea>`
        + `<div class="pebs-wg-zeile"><select data-pebs-wg-feld="wann">${optionen.map(([w, t]) => `<option value="${w}"${w === f.wann ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>`
        + `<button type="button" class="pebs-wg-knopf" data-pebs-wg="senden" data-pebs-wg-k="${k}"><ha-icon icon="mdi:send"></ha-icon><span>Senden</span></button>`
        + `<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="fragen-zu" data-pebs-wg-k="${k}"><span>Abbrechen</span></button></div>`
        + `<div class="pebs-wg-klein">${f.auf ? "Claude sieht dazu seine Antwort darüber und den Text dieses Eintrags." : "Claude bekommt dazu den Text dieses Eintrags (wie bei „Kopieren“) und kann in peBs Kontoauszüge und Paperless nachsehen – nur lesend."}${abhaken} Beantwortet wird über die Claude-Aufgabe des peBs Assistenten.</div></div>`;
    }

    static async fragenSenden(karte, el, e, k) {
      const f = karte.__pebsWgFrage || {};
      const feld = karte.shadowRoot && karte.shadowRoot.querySelector(`[data-pebs-wg-unten="${k}"] textarea`);
      const text = String((feld && feld.value) || f.text || "").trim();
      if (!text) {
        PebsWeitergeben.meldung(karte, el, "Bitte eine Frage eingeben", false);
        return;
      }
      const [wann, stunden] = String(f.wann || "sofort").split(":");
      if (e.dom) e.text = PebsWeitergeben.bereichText(el, e);
      el.disabled = true;
      try {
        const r = await karte._hass.callWS({
          type: "call_service", domain: "pebs_assistent", service: "frage", return_response: true,
          service_data: {
            herkunft: e.quelle, schluessel: k, titel: PebsWeitergeben.kuerzen(e.titel || "", 160),
            kontext: PebsWeitergeben.kuerzen([e.titel, e.text].filter(Boolean).join("\n\n"), 4000), text, wann,
            ...(stunden ? { stunden: Number(stunden) } : {}), pfad: `${window.location.pathname}${window.location.search}`.slice(0, 300),
            ...(f.auf ? { antwort_auf: f.auf } : {}), ...(e.erledigen ? { erledigen: e.erledigen } : {}),
            ...(PebsWeitergeben.reiterVon(karte) ? { reiter: PebsWeitergeben.reiterVon(karte) } : {}),
          },
        });
        const a = (r && r.response) || {};
        if (!a.ok) throw new Error(a.fehler || "Senden ging nicht.");
        karte.__pebsWgFrage = null;
        PebsWeitergeben.hinweise.set(k, { text: a.hinweis || "Gesendet.", zeit: Date.now() });
        PebsWeitergeben.aktualisieren(karte, k);
        await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      } finally {
        el.disabled = false;
      }
    }

    // ---- Fragen an Claude zählen (orange Zahl am Eintrag, am Bereich und am Reiter)

    static reiterVon(karte) {
      try {
        const r = karte && typeof karte.pebsReiter === "function" ? karte.pebsReiter() : "";
        const t = String(r || "").trim();
        return /^[^\s<>"'`\\/?#&]{1,40}$/.test(t) ? t : "";
      } catch (x) {
        return "";
      }
    }

    static claudeWerte(karte) {
      const h = karte && karte._hass;
      const st = h && h.states && h.states[PebsWeitergeben.CLAUDE_SENSOR];
      return (st && st.attributes) || {};
    }

    static claudeOffen(karte, ...eintraege) {
      const s = PebsWeitergeben.claudeWerte(karte).claude_schluessel;
      if (!s || typeof s !== "object") return 0;
      return eintraege.flat(4).filter(Boolean).reduce((n, e) => {
        const k = typeof e === "string" ? e : PebsWeitergeben.schluessel(e);
        return n + (Number(s[k]) || 0);
      }, 0);
    }

    static claudeAnzahl(karte, quelle, ...ids) {
      return PebsWeitergeben.claudeOffen(karte, ids.flat(4).filter((id) => id !== undefined && id !== null && id !== "").map((id) => ({ id: String(id), quelle })));
    }

    static claudeJeReiter(karte, quelle, reiter = [], rest = reiter[0]) {
      const r = PebsWeitergeben.claudeWerte(karte).claude_reiter;
      const q = r && typeof r === "object" && r[quelle] && typeof r[quelle] === "object" ? r[quelle] : {};
      const aus = {};
      reiter.forEach((x) => { aus[x] = 0; });
      Object.entries(q).forEach(([x, n]) => {
        const ziel = Object.prototype.hasOwnProperty.call(aus, x) ? x : rest;
        if (ziel !== undefined) aus[ziel] = (aus[ziel] || 0) + (Number(n) || 0);
      });
      return aus;
    }

    static claudeReiter(karte, quelle, reiter) {
      const r = PebsWeitergeben.claudeWerte(karte).claude_reiter;
      const q = r && typeof r === "object" ? r[quelle] : null;
      if (!q || typeof q !== "object") return 0;
      if (reiter === undefined || reiter === null) return Object.values(q).reduce((n, x) => n + (Number(x) || 0), 0);
      return Number(q[String(reiter)]) || 0;
    }

    static claudeZahl(karte, n, opt = {}) {
      const z = Number(n) || 0;
      if (z <= 0) return "";
      if (karte) PebsWeitergeben.binden(karte);
      const titel = opt.titel || `${z === 1 ? "1 Frage" : `${z} Fragen`} an Claude – offen oder die Antwort noch nicht gesehen`;
      return `<span class="pebs-claude-zahl" title="${PebsWeitergeben.esc(titel)}"><ha-icon icon="mdi:chat-question-outline"></ha-icon>${z > 99 ? "99+" : z}</span>`;
    }

    static claudeNeu(karte, hass) {
      const st = hass && hass.states && hass.states[PebsWeitergeben.CLAUDE_SENSOR];
      if (!karte || karte.__pebsClaudeObj === st) return false;
      karte.__pebsClaudeObj = st;
      const a = (st && st.attributes) || {};
      const stand = JSON.stringify([a.claude_schluessel || null, a.claude_reiter || null]);
      const erst = karte.__pebsClaudeStand === undefined;
      if (karte.__pebsClaudeStand === stand) return false;
      karte.__pebsClaudeStand = stand;
      return !erst;
    }

    static zeitText(iso) {
      if (!iso) return "";
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return "";
      const heute = new Date();
      const uhr = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
      if (d.toDateString() === heute.toDateString()) return `heute ${uhr}`;
      const morgen = new Date(heute.getTime() + 86400000);
      if (d.toDateString() === morgen.toDateString()) return `morgen ${uhr}`;
      return `${d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" })} ${uhr}`;
    }

    static fragenHtml(karte, k, e) {
      const c = PebsWeitergeben.fragenCache.get(e.quelle);
      const f = c && (c.liste || []).find((x) => x.schluessel === k);
      if (!f || !(f.auftraege || []).length) return "";
      const esc = PebsWeitergeben.esc;
      const zt = PebsWeitergeben.zeitText;
      const lauf = `beim nächsten Lauf${c.naechster ? ` (${zt(c.naechster)})` : ""}`;
      const liste = f.auftraege.slice(-5);
      const offenesFeld = karte.__pebsWgFrage && karte.__pebsWgFrage.k === k ? karte.__pebsWgFrage : null;
      return liste.map((x, i) => {
        const stand = {
          geplant: `geplant für ${zt(x.faellig)}`,
          faellig: x.wann === "lauf" || !c.sofort ? `kommt ${lauf} dran` : "Claude wird gestartet …",
          laeuft: `Claude arbeitet daran${x.gestartet ? ` (seit ${zt(x.gestartet)})` : ""}`,
          beantwortet: `beantwortet ${zt(x.beantwortet)}`,
          abgebrochen: "abgebrochen",
          fehler: x.fehler || "nicht beantwortet",
        }[x.status] || x.status;
        const neu = x.status === "beantwortet" && (!x.gelesen || PebsWeitergeben.neuGezeigt.has(x.id));
        if (x.status === "beantwortet" && !x.gelesen && !PebsWeitergeben.neuGezeigt.has(x.id)) {
          PebsWeitergeben.neuGezeigt.add(x.id);
          karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", service_data: { aktion: "gelesen", auftrag: x.id } }).catch(() => {});
        }
        const offen = PebsWeitergeben.OFFEN.includes(x.status);
        let html = `<div class="pebs-wg-auftrag${neu ? " pebs-wg-neu" : ""}"><div class="pebs-wg-q"><ha-icon icon="mdi:account-question-outline"></ha-icon><div><div class="pebs-wg-text">${esc(x.text)}</div><div class="pebs-wg-klein">${esc(stand)}${neu ? " · <b>neu</b>" : ""}</div></div></div>`;
        if (x.antwort) {
          const quellen = (x.quellen || []).map((q) => q.titel || (q.paperless_id ? `Paperless #${q.paperless_id}` : "")).filter(Boolean);
          const wg = PebsWeitergeben.knoepfe(karte, {
            id: `antwort:${x.id}`, titel: `Antwort von Claude: ${e.titel || ""}`, fragen: false, quelle: e.quelle, tags: e.tags,
            aufgabe: `${e.titel || ""}: ${String(x.text || "").split("\n")[0]}`, kopieren: x.antwort,
            text: [`Frage (${zt(x.erstellt)}):\n${x.text}`, `Antwort von Claude (${zt(x.beantwortet)}):\n${x.antwort}`, x.erledigt && x.erledigt.ok && !x.erledigt.zurueck ? `Von Claude abgehakt: ${x.erledigt.text}` : "", quellen.length ? `Quellen:\n${quellen.map((q) => `• ${q}`).join("\n")}` : "", `Zum Eintrag:\n${e.text || ""}`].filter(Boolean).join("\n\n"),
          }, { kompakt: true });
          html += `<div class="pebs-wg-a"><ha-icon icon="mdi:robot-outline"></ha-icon><div><div class="pebs-wg-text">${esc(x.antwort)}</div>${quellen.length ? `<div class="pebs-wg-klein">Quellen: ${esc(quellen.join(" · "))}</div>` : ""}${PebsWeitergeben.erledigtHtml(k, x)}${wg}</div></div>`;
        }
        // „Antworten“ nur unter der letzten Antwort – das Feld öffnet sich direkt darunter
        const antworten = i === liste.length - 1 && x.status === "beantwortet" ? `<button type="button" class="pebs-wg-knopf" data-pebs-wg="antworten" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" title="Claude auf diese Antwort antworten – direkt hier"><ha-icon icon="mdi:reply-outline"></ha-icon><span>Antworten</span></button>` : "";
        html += `<div class="pebs-wg-zeile">${antworten}<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="frage-weg" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" data-pebs-wg-aktion="${offen ? "abbrechen" : "entfernen"}"><span>${offen ? "Abbrechen" : "Entfernen"}</span></button></div>`;
        if (offenesFeld && offenesFeld.auf === x.id) html += PebsWeitergeben.formularHtml(offenesFeld, k, e);
        return `${html}</div>`;
      }).join("");
    }

    static async frageWeg(karte, el) {
      const k = el.dataset.pebsWgK;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      el.disabled = true;
      try {
        await karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", return_response: true, service_data: { aktion: el.dataset.pebsWgAktion, auftrag: el.dataset.pebsWgQ } });
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      }
      if (e) await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
    }

    // Ab Assistent 1.68.0: Claude hat den Eintrag abgehakt (bzw. es ging nicht, bzw. es ist zurückgenommen)
    static erledigtHtml(k, x) {
      const r = x && x.erledigt;
      if (!r || !r.text) return "";
      const esc = PebsWeitergeben.esc;
      const zt = PebsWeitergeben.zeitText;
      if (r.zurueck) return `<div class="pebs-wg-erl pebs-wg-erl-zurueck"><ha-icon icon="mdi:undo-variant"></ha-icon><span>${esc(r.zurueck_text || "Abhaken zurückgenommen")} · ${esc(zt(r.zurueck))}</span></div>`;
      if (!r.ok) return `<div class="pebs-wg-erl pebs-wg-erl-fehler"><ha-icon icon="mdi:alert-circle-outline"></ha-icon><span>Nicht abgehakt: ${esc(r.text)}</span></div>`;
      return `<div class="pebs-wg-erl"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>${esc(String(r.text).replace(/\.\s*$/, ""))} – von Claude${r.zeit ? `, ${esc(zt(r.zeit))}` : ""}</span>`
        + `<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="erledigt-zurueck" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" title="Den Eintrag wieder öffnen"><ha-icon icon="mdi:undo-variant"></ha-icon><span>Rückgängig</span></button></div>`;
    }

    static async erledigtZurueck(karte, el) {
      const k = el.dataset.pebsWgK;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      el.disabled = true;
      try {
        const r = await karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", return_response: true, service_data: { aktion: "erledigt_zurueck", auftrag: el.dataset.pebsWgQ } });
        const a = (r && r.response) || {};
        if (!a.ok) throw new Error(a.fehler || "Zurücknehmen ging nicht.");
        PebsWeitergeben.hinweise.set(k, { text: a.text || "Zurückgenommen.", zeit: Date.now() });
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      } finally {
        el.disabled = false;
      }
      if (e) await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
    }

    // Kurze Rückmeldung am Knopf (ist er inzwischen neu gezeichnet, am neuen)
    static meldung(karte, el, text, ok = true) {
      const w = karte.shadowRoot;
      if (el && !el.isConnected && w && typeof w.querySelector === "function") {
        el = w.querySelector(`[data-pebs-wg="${el.dataset.pebsWg}"][data-pebs-wg-k="${el.dataset.pebsWgK}"]`) || el;
      }
      if (!el || !el.isConnected) return;
      if (el.__pebsWgVorher === undefined) el.__pebsWgVorher = el.innerHTML;
      el.innerHTML = `<ha-icon icon="${ok ? "mdi:check" : "mdi:alert-circle-outline"}"></ha-icon><span>${PebsWeitergeben.esc(text)}</span>`;
      el.classList.toggle("pebs-wg-ok", !!ok);
      el.classList.toggle("pebs-wg-fehler", !ok);
      clearTimeout(el.__pebsWgUhr);
      el.__pebsWgUhr = setTimeout(() => {
        el.innerHTML = el.__pebsWgVorher;
        el.__pebsWgVorher = undefined;
        el.classList.remove("pebs-wg-ok", "pebs-wg-fehler");
      }, 2500);
    }

    static navigieren(pfad) {
      if (!pfad) return;
      if (/^https?:/i.test(pfad)) {
        window.open(pfad, "_blank", "noopener");
        return;
      }
      window.history.pushState(null, "", pfad);
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    }

    static esc(s) {
      return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }
  }
  PebsWeitergeben.FA_KARTE = "familienaufgaben-karte";
  PebsWeitergeben.SPEICHER = "pebs-weitergeben-aufgaben";
  PebsWeitergeben.OFFEN = ["geplant", "faellig", "laeuft"];
  PebsWeitergeben.liste = null;
  PebsWeitergeben.fragenCache = new Map(); // Herkunft → { zeit, liste, darf, sofort, naechster, laedt, karten, uhr }
  PebsWeitergeben.hinweise = new Map(); // Schlüssel → Hinweis nach dem Senden
  PebsWeitergeben.neuGezeigt = new Set(); // Antworten, die beim Zeigen neu waren (bleiben bis zum Neuladen markiert)
  PebsWeitergeben.CLAUDE_SENSOR = "sensor.pebs_assistent_in_arbeit"; // Zahlen der Fragen an Claude (Assistent ab 1.97.0)
  PebsWeitergeben.STIL = `.pebs-claude-zahl { display:inline-flex; align-items:center; justify-content:center; gap:2px; box-sizing:border-box;
      min-width:20px; height:20px; padding:0 6px 0 4px; margin-inline-start:6px; border-radius:10px; font-size:12px; font-weight:600; line-height:1;
      letter-spacing:0; vertical-align:middle; flex:none; white-space:nowrap; background:var(--accent-color, #ff9800); color:var(--text-accent-color, #fff); }
    .pebs-claude-zahl ha-icon { --mdc-icon-size:13px; width:13px; height:13px; display:inline-flex; flex:none; margin:0; color:inherit; }
    .pebs-wg { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin:8px 0 2px; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf { all:unset; box-sizing:border-box; display:inline-flex; align-items:center; gap:5px; min-height:30px;
      padding:4px 12px; margin:0; border-radius:16px; border:1px solid var(--divider-color, #ddd); font:inherit; font-size:.85rem; line-height:1.2;
      white-space:nowrap; color:var(--primary-color, #03a9f4); background:transparent; cursor:pointer; -webkit-user-select:none; user-select:none; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:0; color:inherit; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf:hover { background:rgba(var(--rgb-primary-color, 3, 169, 244), .08); }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf[disabled] { opacity:.55; cursor:progress; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-ok { color:var(--success-color, #43a047); border-color:currentColor; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-fehler { color:var(--error-color, #db4437); border-color:currentColor; white-space:normal; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-leise { color:var(--secondary-text-color, #727272); }
    .pebs-wg.pebs-wg-kompakt { margin:6px 0 0; gap:4px; }
    .pebs-wg.pebs-wg-kompakt .pebs-wg-knopf.pebs-wg-knopf { min-height:26px; padding:2px 9px; font-size:.78rem; }
    .pebs-wg.pebs-wg-kompakt .pebs-wg-knopf.pebs-wg-knopf ha-icon { --mdc-icon-size:16px; width:16px; height:16px; }
    .pebs-wg .pebs-wg-unten { flex-basis:100%; min-width:0; display:flex; flex-direction:column; gap:6px; }
    .pebs-wg .pebs-wg-unten:empty { display:none; }
    .pebs-wg .pebs-wg-angelegt { display:flex; align-items:center; gap:6px; font-size:.82rem; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-angelegt ha-icon { --mdc-icon-size:16px; width:16px; height:16px; display:inline-flex; flex:none; margin:0; color:var(--success-color, #43a047); }
    .pebs-wg .pebs-wg-angelegt a { color:var(--primary-color, #03a9f4); cursor:pointer; text-decoration:none; }
    .pebs-wg .pebs-wg-klein { font-size:.78rem; line-height:1.35; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-form { display:flex; flex-direction:column; gap:6px; padding:8px; border:1px solid var(--divider-color, #ddd); border-radius:10px; }
    .pebs-wg .pebs-wg-form textarea { box-sizing:border-box; width:100%; min-height:54px; resize:vertical; margin:0; font:inherit; font-size:.9rem;
      padding:6px 8px; border-radius:8px; border:1px solid var(--divider-color, #ddd); background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); }
    .pebs-wg .pebs-wg-form select { box-sizing:border-box; max-width:100%; margin:0; font:inherit; font-size:.85rem; padding:4px 6px; border-radius:8px;
      border:1px solid var(--divider-color, #ddd); background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); }
    .pebs-wg .pebs-wg-zeile { display:flex; flex-wrap:wrap; align-items:center; gap:6px; }
    .pebs-wg .pebs-wg-auftrag { border:1px solid var(--divider-color, #ddd); border-radius:10px; padding:6px 10px; font-size:.88rem; line-height:1.4; }
    .pebs-wg .pebs-wg-auftrag.pebs-wg-neu { border-color:var(--success-color, #43a047); }
    .pebs-wg .pebs-wg-q, .pebs-wg .pebs-wg-a { display:flex; align-items:flex-start; gap:8px; }
    .pebs-wg .pebs-wg-q > div, .pebs-wg .pebs-wg-a > div { min-width:0; flex:1; }
    .pebs-wg .pebs-wg-a { margin-top:6px; padding-top:6px; border-top:1px dashed var(--divider-color, #ddd); }
    .pebs-wg .pebs-wg-q > ha-icon, .pebs-wg .pebs-wg-a > ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:1px 0 0; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-a > ha-icon { color:var(--primary-color, #03a9f4); }
    .pebs-wg .pebs-wg-text { white-space:pre-line; overflow-wrap:anywhere; }
    .pebs-wg .pebs-wg-auftrag .pebs-wg-zeile { margin-top:4px; }
    .pebs-wg .pebs-wg-auftrag .pebs-wg-form.pebs-wg-antwort { margin-top:6px; }
    .pebs-wg .pebs-wg-erl { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-top:6px; padding:4px 8px; border-radius:8px;
      font-size:.85rem; line-height:1.35; background:rgba(67, 160, 71, .1); }
    .pebs-wg .pebs-wg-erl > span { flex:1; min-width:160px; overflow-wrap:anywhere; }
    .pebs-wg .pebs-wg-erl > ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:0; color:var(--success-color, #43a047); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-fehler { background:rgba(219, 68, 55, .08); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-fehler > ha-icon { color:var(--error-color, #db4437); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-zurueck { background:transparent; padding-left:0; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-zurueck > ha-icon { color:inherit; }
    @media print { .pebs-wg { display:none !important; } }`;
  // ------------------------------------------------------------------ Ende „Weitergeben“

  class DiabetesLiveListe extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      PebsPosition.anbinden(this.shadowRoot);
      this._mk = new PebsMarkieren(this.shadowRoot);
      PebsLeeren.anbinden(this.shadowRoot); // ✕ zum Leeren in allen Eingabe- und Suchfeldern
      PebsKlappen.anbinden(this.shadowRoot); // Doppelpfeil und Zeile „Zuklappen“ an allem Aufklappbaren
      this._gewaehlt = new Map(); // Schlüssel → offen, wie der Nutzer es zuletzt gewählt hat
      this._signatur = null;
      this._vorher = null;
      this._eintraege = new Map();
    }

    static getStubConfig() {
      return { entity: "sensor.diabetes_live_verlauf", nach_tagen: true };
    }

    setConfig(config) {
      const quelle = (config && config.quelle) || "sensor";
      if (!["sensor", "tagesberichte"].includes(quelle)) throw new Error("quelle: sensor oder tagesberichte");
      if (quelle === "sensor" && !(config && config.entity)) {
        throw new Error("entity fehlt (z. B. sensor.diabetes_live_verlauf) – oder quelle: tagesberichte");
      }
      this._cfg = { attribut: "auswertungen", offen: "neueste", nach_tagen: false, nach_monaten: false, oben: 7, ...config, quelle };
      this._signatur = null;
      this._vorher = null;
      this._tb = undefined;
      this._holStempel = undefined;
      if (this._hass) this._aktualisieren();
    }

    set hass(hass) {
      this._hass = hass;
      this._aktualisieren();
    }

    get hass() {
      return this._hass;
    }

    getCardSize() {
      return 2 + Math.min(this._anzahl || 0, 12);
    }

    getGridOptions() {
      return { columns: 12, min_columns: 6 };
    }

    _aktualisieren() {
      if (!this._cfg) return;
      if (this._cfg.quelle === "tagesberichte") this._holen();
      this._zeichnen();
    }

    /** Tagesberichte beim Dienst der Integration abholen – erneut, sobald ein neuer Morgenbericht da ist. */
    _holen() {
      const st = this._hass.states[MORGENBERICHT];
      const stempel = st ? st.last_updated : "-";
      if (this._holtGerade || this._holStempel === stempel || Date.now() < (this._wiederAb || 0)) return;
      this._holtGerade = true;
      const daten = {};
      const tage = Number(this._cfg.tage);
      if (Number.isFinite(tage) && tage > 0) daten.tage = Math.round(tage);
      this._hass
        .callWS({ type: "call_service", domain: DOMAIN, service: "tagesberichte", service_data: daten, return_response: true })
        .then((res) => {
          this._tb = (res && res.response && res.response.tagesberichte) || [];
          this._tbFehler = null;
          this._holStempel = stempel;
        })
        .catch((err) => {
          this._tbFehler = (err && (err.message || err.code)) || String(err);
          this._wiederAb = Date.now() + 60000;
          if (this._tb === undefined) this._tb = null;
        })
        .finally(() => {
          this._holtGerade = false;
          this._zeichnen();
        });
    }

    _liste() {
      if (this._cfg.quelle === "tagesberichte") {
        if (this._tb === undefined) return { laedt: true, liste: [], attr: {} };
        if (this._tb === null) return { fehler: this._tbFehler || "unbekannt", liste: [], attr: {} };
        return { liste: this._tb.filter((e) => e && typeof e === "object"), attr: {} };
      }
      const st = this._hass.states[this._cfg.entity];
      if (!st) return { fehlt: true, liste: [], attr: {} };
      const roh = st.attributes[this._cfg.attribut];
      const liste = Array.isArray(roh) ? roh : roh && typeof roh === "object" ? [roh] : [];
      return { liste: liste.filter((e) => e && typeof e === "object"), attr: st.attributes };
    }

    _neuesteOffen() {
      if (this._cfg.offen !== "neueste") return false;
      const ohne = this._cfg.offen_nur_ohne;
      if (!ohne) return true;
      const l = this._hass.states[ohne]?.attributes?.auswertungen;
      return !(Array.isArray(l) && l.length);
    }

    _offen(k, standard) {
      return this._gewaehlt.has(k) ? this._gewaehlt.get(k) : standard;
    }

    _zeichnen() {
      if (!this._cfg || !this._hass) return;
      if (this._mk.halten(() => this._zeichnen())) return;
      const tz = this._hass.config?.time_zone || undefined;
      const heute = isoTag(new Date(), tz);
      // schneller Vergleich: dieselben Objekte wie beim letzten Mal → nichts zu tun
      const quelle = this._cfg.quelle === "tagesberichte" ? this._tb : this._hass.states[this._cfg.entity];
      const ohne = this._cfg.offen_nur_ohne ? this._hass.states[this._cfg.offen_nur_ohne] : null;
      const claude = this._hass.states[PebsWeitergeben.CLAUDE_SENSOR]; // orange Zahlen der Fragen an Claude (ab 1.10.0)
      const v = [quelle, ohne, heute, this._tbFehler, claude];
      if (this._vorher && v.every((x, i) => x === this._vorher[i])) return;
      this._vorher = v;

      const r = this._liste();
      const kopf = this._cfg.kopf ? String(this._cfg.kopf).replace(/\{(\w+)\}/g, (_, k) => r.attr[k] ?? "") : "";
      const neuesteOffen = this._neuesteOffen();
      const signatur = JSON.stringify([r.liste, r.laedt, r.fehler, r.fehlt, kopf, neuesteOffen, heute, claude?.attributes?.claude_schluessel || null]);
      if (signatur === this._signatur) return;
      this._signatur = signatur;
      this._anzahl = r.liste.length;
      this._eintraege = new Map(r.liste.map((e) => [schluessel(e), e]));

      // Erklärungen (ab 1.12.0): mit „Wichtig zu wissen“ hinter dem Fragezeichen über der Karte, sonst als kleines
      // Fragezeichen rechts in der Kopfzeile dieser Liste (mehrere Listen stehen im selben Tab)
      const hi = this._hilfen();
      const hk = hi && !hi.allgemein ? this._hilfeK(hi.key, hi.titelK, hi.punkte) : null;
      const kopfZeile = (text) => hk
        ? `<div class="kopf hk-kopf"><span>${esc(text)}</span>${hk.knopf}</div>${hk.text}`
        : (text ? `<div class="kopf">${esc(text)}</div>` : "");
      let html = `<style>${STIL}${BILD_STIL}</style><ha-card>`;
      if (hk && (r.laedt || r.fehler || r.fehlt || !r.liste.length || !kopf)) html += kopfZeile("");
      if (r.laedt) {
        html += `<div class="hinweis">Tagesberichte werden geladen …</div>`;
      } else if (r.fehler) {
        html += `<div class="hinweis fehler">Tagesberichte nicht abrufbar: ${esc(r.fehler)}</div>`;
      } else if (r.fehlt) {
        html += `<div class="hinweis">${esc(this._cfg.entity)} gibt es nicht.</div>`;
      } else if (!r.liste.length) {
        html += `<div class="hinweis">${esc(this._cfg.leer || "Noch keine Auswertungen.")}</div>`;
      } else {
        if (kopf) html += kopfZeile(kopf);
        html += this._cfg.quelle === "tagesberichte"
          ? this._tageHtml(r.liste, neuesteOffen)
          : this._auswertungenHtml(r.liste, neuesteOffen, heute, tz, !!kopf);
      }
      html += "</ha-card>";
      this.shadowRoot.innerHTML = html;
      if (hi && hi.allgemein) {
        PebsLeiste.zeichnen(this, {
          hilfe: () => [["Zu dieser Liste", this._hilfe(hi.key, "So funktioniert's", hi.punkte)], ["Allgemein", hi.allgemein()]],
          neu: () => { this._signatur = null; this._vorher = null; this._zeichnen(); },
        });
      }

      for (const d of this.shadowRoot.querySelectorAll("details[data-k]")) {
        d.querySelector(":scope > summary").addEventListener("click", () => {
          setTimeout(() => this._gewaehlt.set(d.dataset.k, d.open), 0);
        });
        if (d.classList.contains("eintrag")) {
          d.addEventListener("toggle", () => {
            if (d.open) this._inhalt(d);
          });
          if (d.open) this._inhalt(d);
        }
      }
    }

    /* Zugeklappte Erklärung; ob offen oder zu, bleibt beim Neuzeichnen erhalten. Leere Punkte (false, "") fallen weg. */
    /* Kleines Fragezeichen am Abschnitt (ab 1.12.0, Wunsch des Nutzers vom 31.12.2026, gleich in allen peBs-Karten mit
       Abschnitts-Erklärungen): Die Erklärung eines einzelnen Abschnitts steht nicht oben hinter dem großen Fragezeichen,
       sondern hinter einem kleinen grünen Fragezeichen rechts in der Überschrift des Abschnitts. Liefert { knopf, text }:
       knopf gehört in die Überschrift, text direkt darunter. Tippen öffnet und schließt ohne Neuzeichnen; was offen ist,
       bleibt beim Neuzeichnen offen (_hkOffen). */
    _hilfeK(key, titel, punkte, nachsatz = "") {
      const liste = (punkte || []).filter(Boolean);
      if (!liste.length && !nachsatz) return { knopf: "", text: "" };
      if (!this._hkOffen) {
        this._hkOffen = new Set();
        (this.shadowRoot || this).addEventListener("click", (ev) => {
          const b = ev.target && ev.target.closest ? ev.target.closest("[data-hk]") : null;
          if (!b) return;
          ev.preventDefault();
          ev.stopPropagation();
          const k = b.dataset.hk, auf = !this._hkOffen.has(k), wurzel = this.shadowRoot || this;
          if (auf) this._hkOffen.add(k); else this._hkOffen.delete(k);
          wurzel.querySelectorAll(".hk-knopf").forEach((x) => {
            if (x.dataset.hk !== k) return;
            x.classList.toggle("an", auf);
            x.setAttribute("aria-expanded", String(auf));
            const i = x.querySelector("ha-icon");
            if (i) i.setAttribute("icon", auf ? "mdi:help-circle" : "mdi:help-circle-outline");
          });
          wurzel.querySelectorAll(".hk-text").forEach((x) => { if (x.dataset.hkText === k) x.hidden = !auf; });
        }, true);
      }
      const auf = this._hkOffen.has(String(key));
      const k = String(key).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
      const knopf = `<button type="button" class="hk-knopf${auf ? " an" : ""}" data-hk="${k}" aria-expanded="${auf}" aria-label="Erklärung: ${titel}" title="Erklärung: ${titel}"><ha-icon icon="${auf ? "mdi:help-circle" : "mdi:help-circle-outline"}"></ha-icon></button>`;
      const text = `<div class="hk-text" data-hk-text="${k}"${auf ? "" : " hidden"}><div class="hk-inhalt"><ul>${liste.map((p) => `<li>${p}</li>`).join("")}</ul>${nachsatz ? `<p>${nachsatz}</p>` : ""}</div><button type="button" class="hk-zu" data-hk="${k}"><ha-icon icon="mdi:chevron-up"></ha-icon>Zuklappen</button></div>`;
      return { knopf, text };
    }

    pebsEinstellungenPlatz() { const h = this._cfg && this._hilfen(); return h && h.allgemein ? PebsLeiste.platz(this) : null; }

    get pebsVersion() { return VERSION; }

    _hilfe(key, titel, punkte, nachsatz = "") {
      if (!this._hilfeOffen) {
        this._hilfeOffen = new Set();
        const wurzel = this.shadowRoot || this;
        // Der Klick merkt den neuen Zustand sofort (falls gleich neu gezeichnet wird), „toggle“ gleicht danach ab.
        wurzel.addEventListener("click", (ev) => {
          const d = ev.target.closest ? ev.target.closest("summary")?.parentElement : null;
          if (d?.dataset?.hilfe) { if (d.open) this._hilfeOffen.delete(d.dataset.hilfe); else this._hilfeOffen.add(d.dataset.hilfe); }
        }, true);
        wurzel.addEventListener("toggle", (ev) => {
          const d = ev.target;
          if (d?.dataset?.hilfe) { if (d.open) this._hilfeOffen.add(d.dataset.hilfe); else this._hilfeOffen.delete(d.dataset.hilfe); }
        }, true);
      }
      return `<details class="pebs-hilfe" data-hilfe="${key}"${this._hilfeOffen.has(key) ? " open" : ""}><summary><ha-icon icon="mdi:help-circle-outline"></ha-icon><span>${titel}</span></summary><div class="pebs-hilfe-text"><ul>${punkte.filter(Boolean).map((p) => `<li>${p}</li>`).join("")}</ul>${nachsatz ? `<p>${nachsatz}</p>` : ""}</div></details>`;
    }

    /* Name des eingestellten Schlaf-Signals (aus dem Status-Sensor) für die Erklärungen; leer, wenn keins da ist. */
    _signalName() {
      const eid = this._hass?.states?.[STATUS]?.attributes?.schlaf_signal;
      if (!eid || String(eid).startsWith("keins")) return "";
      return this._hass.states[eid]?.attributes?.friendly_name || eid;
    }

    /* Welche Erklärung zu dieser Liste passt: hilfe: false schaltet sie ab, hilfe: true zeigt „Wichtig zu wissen“ immer. */
    _hilfen() {
      const c = this._cfg;
      if (c.hilfe === false) return null;
      const eQ = String(c.entity || "");
      const mitAllgemein = c.hilfe === true || (c.quelle !== "tagesberichte" && c.attribut !== "nacht" && eQ.endsWith("_heute"));
      const fertig = (key, titelK, punkte) => ({ key, titelK, punkte, allgemein: mitAllgemein ? allgemein : null });
      const signal = this._signalName();
      const derzeit = signal ? ` (eingestellt: <b>${esc(signal)}</b>)` : "";
      const allgemein = () => this._hilfe("allgemein", "Wichtig zu wissen", [
        "<b>Fragezeichen über der Karte (neu in 1.12):</b> „So funktioniert's“ und „Wichtig zu wissen“ stehen hinter dem <b>Fragezeichen</b> rechts über dieser Liste; das Zahnrad daneben zeigt die Schalter „Im Menü mitzählen“. Die anderen Listen im selben Tab (Nacht, Tagesberichte) haben ihre Erklärung hinter einem <b>kleinen grünen Fragezeichen</b> rechts in ihrer Kopfzeile – Tippen öffnet sie grün umrandet, ein zweiter Tipp oder „Zuklappen“ schließt sie.",
        "<b>Auf- und Zuklappen (neu in 1.12):</b> Jede aufklappbare Zeile zeigt rechts einen Doppelpfeil und reagiert auf ganzer Breite. Ist sie offen, steht an ihrem Ende die Zeile „Zuklappen“.",
        "<b>Fragen an Claude als orange Zahl (neu in 1.10):</b> Fragst du Claude unter einer Auswertung, steht eine orange Zahl mit Sprechblase an der Auswertung (auch zugeklappt), am Tag bzw. Monat darüber und am Knopf „Claude fragen“ – vom Absenden, bis du die Antwort gesehen hast. Links im Menü zählt sie unter „Fragen an Claude“ (peBs Menü-Zahlen, ausgeschaltet grau).",
        "<b>Nach einem Neustart (neu in 1.9.1):</b> Neu eingelesen wird erst, wenn Home Assistant fertig gestartet ist – ein paar Minuten danach ist alles aktuell. So hält das Einlesen den Start nicht auf.",
        "Ausgewertet werden die Daten des DBLG1-Systems, die peBs YourLoops alle 5 Minuten nach Home Assistant holt. Der Tag wird in Phasen zerlegt – Nacht, Morgen, Mahlzeiten, die Zeiten dazwischen und der Abend –, dazu kommt morgens der Tagesbericht für gestern.",
        "<b>Nur zur Auswertung</b>: keine Medizinprodukt-Software und keine Therapieempfehlungen. Die Tipps betreffen das Verhalten – Eingabe, Timing, Hypo-Behandlung, Sensorwechsel. Änderungen an Insulin oder an den DBLG1-Einstellungen werden nie vorgeschlagen; wiederkehrende Muster stehen als Frage fürs Diabetesteam da.",
        `Schlaf und Aufstehen erkennt die Auswertung am Schlaf-Signal aus den Optionen${derzeit}: z. B. Ladezustand des Handys (lädt = schläft) oder ein Schalter, den Sleep as Android über eine Automation setzt (Tracking gestartet = an, gestoppt = aus). Ohne Signal gelten die Ersatzzeiten aus den Optionen.`,
        "Endet das Signal morgens nicht – etwa weil das Tracking mit einem anderen Wecker einfach weiterläuft –, gilt die erste Mahlzeiteneingabe als Aufstehen, spätestens die Zeit „Morgenbericht spätestens“ (Standard 13 Uhr). Deshalb das Tracking morgens stoppen.",
        "Eine ausgewertete Nacht bleibt, wie sie ist – auch wenn später ein anderes Schlaf-Signal eingestellt wird oder der Verlauf eine Lücke hat. Während Home Assistant neu startet, wird nicht ausgewertet.",
        "Push-Nachrichten je nach Option: jede Auswertung, nur wenn auffällig, nur der Morgenbericht oder nie. Nachts kommt nichts – das bringt der Morgenbericht.",
        "<b>Markieren und kopieren:</b> Texte und Zahlen lange antippen (Handy, Tablet) oder mit der Maus ziehen bzw. doppelt klicken – dann wie gewohnt kopieren. Solange etwas markiert ist, aktualisiert sich die Karte nicht, damit die Markierung bleibt; danach holt sie es nach.",
        "<b>✕ zum Leeren:</b> Im Textfeld von „Claude fragen“ bzw. „Antworten“ steht oben rechts ein ✕, sobald etwas drinsteht und du darin schreibst (am Rechner auch beim Darüberfahren). Ein Tipp darauf leert das Feld, Strg+Z holt den Text gleich danach zurück.",
        "<b>Weitergeben und fragen:</b> Unter jeder aufgeklappten Auswertung und jedem Tagesbericht stehen <b>Kopieren</b>, <b>Teilen</b>, <b>Als Aufgabe</b> und <b>Claude fragen</b>. Teilen schickt den Text an eine App (in der Android-App von Home Assistant „Teilen mit …“, dort „Nur einmal“ wählen) – etwa ans Diabetesteam; Als Aufgabe öffnet das Formular von peBs Familienaufgaben vorausgefüllt (Tag #Gesundheit), Claude fragen schickt die Frage samt Text an den peBs Assistenten – die Antwort steht darunter, ebenfalls ohne Therapieempfehlung. Die Werte verlassen Home Assistant nur, wenn du teilst oder fragst. Unter der letzten Antwort von Claude steht <b>Antworten</b> (neu in 1.8): Das Feld öffnet sich genau dort, und Claude sieht beim Antworten seine Antwort davor.",
        "<b>Ansicht bleibt stehen (neu in 1.7):</b> Was du antippst, bleibt an seiner Stelle auf dem Bildschirm – auch wenn die Karte neu zeichnet oder kurz lädt. Verschwindet es (etwa weil es erledigt ist), rückt das Nächste an seinen Platz. Aufgeklapptes rollt nur so weit ins Bild, dass sein Anfang zu sehen ist – nie mehr von selbst ganz nach oben. Sobald du selbst rollst, hält die Karte nichts mehr fest.",
        "<b>Volle Breite:</b> Die Karte nutzt immer die ganze Breite des Fensters – am Handy, am Tablet und am Rechner.",
      ]);
      if (c.quelle === "tagesberichte") {
        return fertig("tagesberichte", "So funktionieren die Tagesberichte", [
          "Jeder Tagesbericht wertet einen Tag von 0 bis 24 Uhr aus – an den Zielen des internationalen Konsens: über 70 % im Zielbereich 70–180, unter 4 % unter 70, unter 1 % unter 54, unter 5 % über 250 und eine Schwankung (CV) von höchstens 36 %.",
          "Dazu kommen Insulin (Basal, Mahlzeiten, automatische Korrekturen und von Hand), Kohlenhydrate, die Phasen des Tages, die größten Hebel und der GMI der letzten 14 Tage.",
          c.nach_monaten ? `Die letzten ${esc(c.oben)} Tage stehen einzeln, ältere je Monat zum Aufklappen.` : "",
          BILD_HILFE,
          "Unter jedem aufgeklappten Eintrag: <b>Kopieren</b>, <b>Teilen</b>, <b>Als Aufgabe</b> und <b>Claude fragen</b>.",
        ]);
      }
      const e = String(c.entity || "");
      if (c.attribut === "nacht" || e.endsWith("_morgenbericht")) {
        return fertig("nacht", "So funktioniert die Nachtauswertung", [
          "Die Nacht wird nach dem Aufstehen ausgewertet – sobald das Schlaf-Signal endet (Handy abgesteckt bzw. Tracking gestoppt, 10 Minuten bestätigt) oder morgens eine Mahlzeit eingegeben wird, spätestens zur Zeit „Morgenbericht spätestens“.",
          `„Erkannt über“ sagt, woher Schlafbeginn und Aufstehen stammen: vom Schlaf-Signal${derzeit}, von der ersten Mahlzeiteneingabe, von der spätestens-Zeit oder von den Ersatzzeiten.`,
          "Bewertet werden Zeit im Ziel, Unterzucker und Hochs, mit den 4 Stunden vor dem Schlafen als möglicher Ursache: letzte Mahlzeit, Korrekturen, aktives Insulin, Sensorwechsel. Auch ein Kompressionstief (Liegen auf dem Sensor) wird erkannt.",
          "Einmal ausgewertet, bleibt die Nacht fest: Ein anderes Schlaf-Signal oder ein Neustart von Home Assistant rechnet sie nicht neu.",
          c.offen_nur_ohne ? "Die Nacht bleibt aufgeklappt, bis die erste Auswertung des Tages da ist." : "",
          BILD_HILFE,
          "Unter jedem aufgeklappten Eintrag: <b>Kopieren</b>, <b>Teilen</b>, <b>Als Aufgabe</b> und <b>Claude fragen</b>.",
        ]);
      }
      if (e.endsWith("_verlauf")) {
        return fertig("verlauf", "So funktioniert der Verlauf", [
          "Die letzten 40 Auswertungen, neueste zuerst" + (c.nach_tagen ? " und nach Tagen geordnet: Tagesbericht oben, Nacht unten." : "."),
          "Antippen klappt eine Auswertung auf oder zu; aufgeklappte bleiben offen, auch wenn neue dazukommen.",
          "Jede Auswertung zeigt Verlauf, Bewertung, erkannte Ursachen und Tipps.",
          "Steht eine Auswertung doppelt da, lässt sie sich mit dem Dienst „Auswertung löschen“ (diabetes_live_auswertung.entfernen) entfernen – den Schlüssel liefert „Auswertungen eines Tages“. Sie entsteht danach nicht wieder.",
          BILD_HILFE,
          "Unter jedem aufgeklappten Eintrag: <b>Kopieren</b>, <b>Teilen</b>, <b>Als Aufgabe</b> und <b>Claude fragen</b>.",
        ]);
      }
      if (e.endsWith("_heute") || c.hilfe === true) {
        return fertig("heute", "So funktioniert's", [
          "Hier stehen die Auswertungen seit dem Aufstehen (Ende der Nacht laut Schlaf-Signal), die neueste oben aufgeklappt. Antippen klappt eine auf oder zu; aufgeklappte bleiben offen, auch wenn neue dazukommen.",
          "Eine Mahlzeit wird 4 Stunden danach ausgewertet oder sobald die nächste beginnt: Wert beim Essen und Trend, Spitze, Zeit bis wieder unter 140, Unterzucker danach, Bolus. Mahlzeiten ohne Eingabe erkennt die Auswertung am schnellen Anstieg (mindestens 60 mg/dL in 45 Minuten).",
          "Jede Auswertung hat Verlauf, Bewertung, erkannte Ursachen – etwa Mahlzeit spät eingegeben, Bolus von Hand gekürzt, Anstieg nach Hypo-KH, Sensorwechsel – und Tipps.",
          "Korrekturen von Hand stehen mit Uhrzeit, Menge, Wert und dem Verlauf danach; folgt ein Unterzucker, wird er dem Bolus zugeordnet.",
          BILD_HILFE,
          "Unter jedem aufgeklappten Eintrag: <b>Kopieren</b>, <b>Teilen</b>, <b>Als Aufgabe</b> und <b>Claude fragen</b>.",
        ]);
      }
      return null;
    }

    _auswertungenHtml(liste, neuesteOffen, heute, tz, mitKopf) {
      let html = "";
      let erster = true;
      let ersterTag = true;
      for (const gruppe of ordnen(liste, this._cfg.nach_tagen)) {
        if (gruppe.tag) {
          html += `<div class="tag${ersterTag && !mitKopf ? " erste" : ""}"><ha-icon icon="mdi:calendar-blank-outline"></ha-icon>`
            + `<span>${esc(tagUeberschrift(gruppe.tag, heute))}</span>${PebsWeitergeben.claudeZahl(this, PebsWeitergeben.claudeAnzahl(this, HERKUNFT, gruppe.eintraege.map((e) => `auswertung:${schluessel(e)}`)))}</div>`;
          ersterTag = false;
        }
        for (const e of gruppe.eintraege) {
          html += this._eintragHtml(e, this._offen(schluessel(e), erster && neuesteOffen), this._zeile(e, tz));
          erster = false;
        }
      }
      return html;
    }

    _tageHtml(liste, neuesteOffen) {
      const oben = this._cfg.nach_monaten ? Math.max(0, Math.round(Number(this._cfg.oben) || 0)) : liste.length;
      const { einzeln, monate } = monatsGruppen(liste, oben);
      const zeile = (e) => {
        const unter = tagUnter(e);
        const text = this._cfg.ansicht === "text" ? tagTitel(e) : tagTitel({ ...e, bewertung: "" });
        return esc(text) + (unter ? `<small class="unter">${esc(unter)}</small>` : "");
      };
      let html = "";
      einzeln.forEach((e, i) => {
        html += this._eintragHtml(e, this._offen(schluessel(e), i === 0 && neuesteOffen), zeile(e));
      });
      for (const g of monate) {
        const k = `monat|${g.monat}`;
        html += `<details class="monat"${this._offen(k, false) ? " open" : ""} data-k="${esc(k)}"><summary>`
          + `<ha-icon class="pfeil" icon="mdi:chevron-right"></ha-icon><ha-icon class="symbol" icon="mdi:calendar-month-outline"></ha-icon>`
          + `<span class="titel">${esc(monatName(g.monat))}<small class="unter">${esc(monatUnter(g))}</small></span>${PebsWeitergeben.claudeZahl(this, PebsWeitergeben.claudeAnzahl(this, HERKUNFT, g.eintraege.map((e) => `auswertung:${schluessel(e)}`)))}`
          + `</summary><div class="monat-inhalt">`;
        for (const e of g.eintraege) html += this._eintragHtml(e, this._offen(schluessel(e), false), zeile(e));
        html += "</div></details>";
      }
      return html;
    }

    /** Beschriftung einer Auswertung: Name und Uhrzeit, darunter das Wichtigste in Kurzform */
    _zeile(e, tz) {
      if (this._cfg.ansicht === "text") return esc(titel(e, tz));
      const unter = e.art === "tag" ? tagUnter(e) : String(e.titel || "").split(" · ").slice(1).join(" · ");
      return esc(titel({ ...e, bewertung: "" }, tz)) + (unter ? `<small class="unter">${esc(unter)}</small>` : "");
    }

    _eintragHtml(e, offen, kopfHtml) {
      const text = this._cfg.ansicht === "text";
      const symbol = text
        ? `<ha-icon class="symbol" icon="${esc(e.symbol || "mdi:circle-small")}"></ha-icon>`
        : `<span class="rund"><ha-icon icon="${esc(phasenIcon(e))}"></ha-icon></span>`;
      const pille = text || !e.bewertung ? "" : `<span class="pille"><ha-icon icon="${esc(e.symbol)}"></ha-icon>${esc(e.bewertung)}</span>`;
      return `<details class="eintrag${text ? "" : " bunt"}" style="--note:${farbe(e.farbe)}"${offen ? " open" : ""} data-k="${esc(schluessel(e))}"><summary>`
        + `<ha-icon class="pfeil" icon="mdi:chevron-right"></ha-icon>${symbol}`
        + `<span class="titel">${kopfHtml}</span>${PebsWeitergeben.claudeZahl(this, PebsWeitergeben.claudeAnzahl(this, HERKUNFT, `auswertung:${schluessel(e)}`))}${pille}</summary><div class="inhalt"></div></details>`;
    }

    async _inhalt(d) {
      const ziel = d.querySelector(":scope > .inhalt");
      if (!ziel || ziel.dataset.fertig) return;
      ziel.dataset.fertig = "1";
      const e = this._eintraege.get(d.dataset.k) || {};
      const tz = this._hass?.config?.time_zone || undefined;
      const text = e.inhalt || e.markdown || e.kurz || "";
      if (this._cfg.ansicht !== "text" && e.bild) {
        ziel.innerHTML = bildHtml(e, tz, this._hilfeOffen);
      } else if (await markdownBereit()) {
        const md = document.createElement("ha-markdown");
        md.breaks = true;
        md.content = text;
        ziel.replaceChildren(md);
      } else {
        ziel.innerHTML = `<div class="roh">${esc(text)}</div>`;
      }
      // Kopieren, Teilen, Als Aufgabe, Claude fragen – mit dem Text der Auswertung (ohne Markdown-Zeichen)
      const titelText = e.art === "tag" ? titel(e, tz) : `${titel(e, tz)} (${datumText(e.beginn, tz)})`;
      ziel.insertAdjacentHTML("beforeend", PebsWeitergeben.knoepfe(this, {
        id: `auswertung:${d.dataset.k}`, titel: titelText, text: ohneMarkdown(text), quelle: HERKUNFT, tags: ["Gesundheit"],
      }, { kompakt: true }));
    }
  }

  customElements.define(TYP, DiabetesLiveListe);
  window.customCards = window.customCards || [];
  if (!window.customCards.some((c) => c.type === TYP)) {
    window.customCards.push({
      type: TYP,
      name: "Diabetes-Live: Auswertungen",
      description: "Auswertungen und Tagesberichte der peBs Diabetes-Live-Auswertung als aufklappbare Liste.",
      documentationURL: "https://github.com/bryce2071/peBs-ha-diabetes-live-auswertung",
    });
  }
  console.info(`%c DIABETES-LIVE-LISTE %c ${VERSION} `, "color:#fff;background:#03a9f4", "color:#03a9f4");
})();
