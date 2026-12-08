/*
 * peBs Diabetes-Live-Auswertung – Karte „diabetes-live-liste“
 *
 * Zeigt die Auswertungen der Integration als aufklappbare Liste: der Pfeil in der Akzentfarbe, etwas mehr
 * Abstand zwischen den Einträgen, der Inhalt mit dem Markdown von Home Assistant. Aufgeklappte Einträge bleiben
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
  const VERSION = "1.5.0";
  const TYP = "diabetes-live-liste";
  const DOMAIN = "diabetes_live_auswertung";
  const MORGENBERICHT = "sensor.diabetes_live_morgenbericht"; // ändert sich, sobald ein neuer Tagesbericht da ist
  const STATUS = "sensor.diabetes_live_status"; // Attribut schlaf_signal: das eingestellte Schlaf-Signal
  const WOCHENTAGE = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
  const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober",
    "November", "Dezember"];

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
    .symbol { --mdc-icon-size: 20px; flex: none; }
    .titel { min-width: 0; display: flex; flex-direction: column; }
    .unter { font-weight: 400; font-size: 12px; line-height: 16px; color: var(--secondary-text-color); }
    details.monat > summary { font-weight: 600; }
    .monat-inhalt { padding: 0 0 6px 14px; }
    .inhalt { padding: 4px 0 18px; }
    .roh { white-space: pre-wrap; }
    details.pebs-hilfe { border: 1px dashed var(--divider-color); border-radius: 10px; padding: 2px 10px 6px; margin: 0 0 8px; }
    details.pebs-hilfe > summary { color: var(--primary-color); font-size: .92em; gap: 6px; }
    details.pebs-hilfe > summary ha-icon { --mdc-icon-size: 18px; flex: none; }
    details.pebs-hilfe .pebs-hilfe-pfeil { margin-left: auto; transition: transform .2s; }
    details.pebs-hilfe[open] .pebs-hilfe-pfeil { transform: rotate(180deg); }
    .pebs-hilfe-text { font-size: .9em; line-height: 1.45; padding-top: 4px; }
    .pebs-hilfe-text ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; }
    .pebs-hilfe-text p { margin: 6px 0 0; }
    .pebs-hilfe-text b { font-weight: 600; }
  `;

  if (typeof HTMLElement === "undefined" || typeof customElements === "undefined" || customElements.get(TYP)) {
    if (typeof globalThis !== "undefined") {
      globalThis.diabetesLiveListe = {
        ordnen, titel, tagUeberschrift, tagVerschieben, isoTag, monatsGruppen, monatUnter, monatName, tagTitel, tagUnter,
        VERSION,
      };
    }
    return;
  }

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

  class DiabetesLiveListe extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._mk = new PebsMarkieren(this.shadowRoot);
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
      const v = [quelle, ohne, heute, this._tbFehler];
      if (this._vorher && v.every((x, i) => x === this._vorher[i])) return;
      this._vorher = v;

      const r = this._liste();
      const kopf = this._cfg.kopf ? String(this._cfg.kopf).replace(/\{(\w+)\}/g, (_, k) => r.attr[k] ?? "") : "";
      const neuesteOffen = this._neuesteOffen();
      const signatur = JSON.stringify([r.liste, r.laedt, r.fehler, r.fehlt, kopf, neuesteOffen, heute]);
      if (signatur === this._signatur) return;
      this._signatur = signatur;
      this._anzahl = r.liste.length;
      this._eintraege = new Map(r.liste.map((e) => [schluessel(e), e]));

      let html = `<style>${STIL}</style><ha-card>${this._hilfenHtml()}`;
      if (r.laedt) {
        html += `<div class="hinweis">Tagesberichte werden geladen …</div>`;
      } else if (r.fehler) {
        html += `<div class="hinweis fehler">Tagesberichte nicht abrufbar: ${esc(r.fehler)}</div>`;
      } else if (r.fehlt) {
        html += `<div class="hinweis">${esc(this._cfg.entity)} gibt es nicht.</div>`;
      } else if (!r.liste.length) {
        html += `<div class="hinweis">${esc(this._cfg.leer || "Noch keine Auswertungen.")}</div>`;
      } else {
        if (kopf) html += `<div class="kopf">${esc(kopf)}</div>`;
        html += this._cfg.quelle === "tagesberichte"
          ? this._tageHtml(r.liste, neuesteOffen)
          : this._auswertungenHtml(r.liste, neuesteOffen, heute, tz, !!kopf);
      }
      html += "</ha-card>";
      this.shadowRoot.innerHTML = html;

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
      return `<details class="pebs-hilfe" data-hilfe="${key}"${this._hilfeOffen.has(key) ? " open" : ""}><summary><ha-icon icon="mdi:help-circle-outline"></ha-icon><span>${titel}</span><ha-icon class="pebs-hilfe-pfeil" icon="mdi:chevron-down"></ha-icon></summary><div class="pebs-hilfe-text"><ul>${punkte.filter(Boolean).map((p) => `<li>${p}</li>`).join("")}</ul>${nachsatz ? `<p>${nachsatz}</p>` : ""}</div></details>`;
    }

    /* Name des eingestellten Schlaf-Signals (aus dem Status-Sensor) für die Erklärungen; leer, wenn keins da ist. */
    _signalName() {
      const eid = this._hass?.states?.[STATUS]?.attributes?.schlaf_signal;
      if (!eid || String(eid).startsWith("keins")) return "";
      return this._hass.states[eid]?.attributes?.friendly_name || eid;
    }

    /* Welche Erklärung zu dieser Liste passt: hilfe: false schaltet sie ab, hilfe: true zeigt „Wichtig zu wissen“ immer. */
    _hilfenHtml() {
      const c = this._cfg;
      if (c.hilfe === false) return "";
      const titel = "So funktioniert's";
      const signal = this._signalName();
      const derzeit = signal ? ` (eingestellt: <b>${esc(signal)}</b>)` : "";
      const allgemein = () => this._hilfe("allgemein", "Wichtig zu wissen", [
        "Ausgewertet werden die Daten des DBLG1-Systems, die peBs YourLoops alle 5 Minuten nach Home Assistant holt. Der Tag wird in Phasen zerlegt – Nacht, Morgen, Mahlzeiten, die Zeiten dazwischen und der Abend –, dazu kommt morgens der Tagesbericht für gestern.",
        "<b>Nur zur Auswertung</b>: keine Medizinprodukt-Software und keine Therapieempfehlungen. Die Tipps betreffen das Verhalten – Eingabe, Timing, Hypo-Behandlung, Sensorwechsel. Änderungen an Insulin oder an den DBLG1-Einstellungen werden nie vorgeschlagen; wiederkehrende Muster stehen als Frage fürs Diabetesteam da.",
        `Schlaf und Aufstehen erkennt die Auswertung am Schlaf-Signal aus den Optionen${derzeit}: z. B. Ladezustand des Handys (lädt = schläft) oder ein Schalter, den Sleep as Android über eine Automation setzt (Tracking gestartet = an, gestoppt = aus). Ohne Signal gelten die Ersatzzeiten aus den Optionen.`,
        "Endet das Signal morgens nicht – etwa weil das Tracking mit einem anderen Wecker einfach weiterläuft –, gilt die erste Mahlzeiteneingabe als Aufstehen, spätestens die Zeit „Morgenbericht spätestens“ (Standard 13 Uhr). Deshalb das Tracking morgens stoppen.",
        "Eine ausgewertete Nacht bleibt, wie sie ist – auch wenn später ein anderes Schlaf-Signal eingestellt wird oder der Verlauf eine Lücke hat. Während Home Assistant neu startet, wird nicht ausgewertet.",
        "Push-Nachrichten je nach Option: jede Auswertung, nur wenn auffällig, nur der Morgenbericht oder nie. Nachts kommt nichts – das bringt der Morgenbericht.",
        "<b>Markieren und kopieren:</b> Texte und Zahlen lange antippen (Handy, Tablet) oder mit der Maus ziehen bzw. doppelt klicken – dann wie gewohnt kopieren. Solange etwas markiert ist, aktualisiert sich die Karte nicht, damit die Markierung bleibt; danach holt sie es nach.",
      ]);
      if (c.quelle === "tagesberichte") {
        return this._hilfe("tagesberichte", titel, [
          "Jeder Tagesbericht wertet einen Tag von 0 bis 24 Uhr aus – an den Zielen des internationalen Konsens: über 70 % im Zielbereich 70–180, unter 4 % unter 70, unter 1 % unter 54, unter 5 % über 250 und eine Schwankung (CV) von höchstens 36 %.",
          "Dazu kommen Insulin (Basal, Mahlzeiten, automatische Korrekturen und von Hand), Kohlenhydrate, die Phasen des Tages, die größten Hebel und der GMI der letzten 14 Tage.",
          c.nach_monaten ? `Die letzten ${esc(c.oben)} Tage stehen einzeln, ältere je Monat zum Aufklappen.` : "",
        ]);
      }
      const e = String(c.entity || "");
      if (c.attribut === "nacht" || e.endsWith("_morgenbericht")) {
        return this._hilfe("nacht", titel, [
          "Die Nacht wird nach dem Aufstehen ausgewertet – sobald das Schlaf-Signal endet (Handy abgesteckt bzw. Tracking gestoppt, 10 Minuten bestätigt) oder morgens eine Mahlzeit eingegeben wird, spätestens zur Zeit „Morgenbericht spätestens“.",
          `„Erkannt über“ sagt, woher Schlafbeginn und Aufstehen stammen: vom Schlaf-Signal${derzeit}, von der ersten Mahlzeiteneingabe, von der spätestens-Zeit oder von den Ersatzzeiten.`,
          "Bewertet werden Zeit im Ziel, Unterzucker und Hochs, mit den 4 Stunden vor dem Schlafen als möglicher Ursache: letzte Mahlzeit, Korrekturen, aktives Insulin, Sensorwechsel. Auch ein Kompressionstief (Liegen auf dem Sensor) wird erkannt.",
          "Einmal ausgewertet, bleibt die Nacht fest: Ein anderes Schlaf-Signal oder ein Neustart von Home Assistant rechnet sie nicht neu.",
          c.offen_nur_ohne ? "Die Nacht bleibt aufgeklappt, bis die erste Auswertung des Tages da ist." : "",
        ]);
      }
      if (e.endsWith("_verlauf")) {
        return this._hilfe("verlauf", titel, [
          "Die letzten 40 Auswertungen, neueste zuerst" + (c.nach_tagen ? " und nach Tagen geordnet: Tagesbericht oben, Nacht unten." : "."),
          "Antippen klappt eine Auswertung auf oder zu; aufgeklappte bleiben offen, auch wenn neue dazukommen.",
          "Jede Auswertung zeigt Verlauf, Bewertung, erkannte Ursachen und Tipps.",
          "Steht eine Auswertung doppelt da, lässt sie sich mit dem Dienst „Auswertung löschen“ (diabetes_live_auswertung.entfernen) entfernen – den Schlüssel liefert „Auswertungen eines Tages“. Sie entsteht danach nicht wieder.",
        ]);
      }
      if (e.endsWith("_heute") || c.hilfe === true) {
        return allgemein() + this._hilfe("heute", titel, [
          "Hier stehen die Auswertungen seit dem Aufstehen (Ende der Nacht laut Schlaf-Signal), die neueste oben aufgeklappt. Antippen klappt eine auf oder zu; aufgeklappte bleiben offen, auch wenn neue dazukommen.",
          "Eine Mahlzeit wird 4 Stunden danach ausgewertet oder sobald die nächste beginnt: Wert beim Essen und Trend, Spitze, Zeit bis wieder unter 140, Unterzucker danach, Bolus. Mahlzeiten ohne Eingabe erkennt die Auswertung am schnellen Anstieg (mindestens 60 mg/dL in 45 Minuten).",
          "Jede Auswertung hat Verlauf, Bewertung, erkannte Ursachen – etwa Mahlzeit spät eingegeben, Bolus von Hand gekürzt, Anstieg nach Hypo-KH, Sensorwechsel – und Tipps.",
          "Korrekturen von Hand stehen mit Uhrzeit, Menge, Wert und dem Verlauf danach; folgt ein Unterzucker, wird er dem Bolus zugeordnet.",
        ]);
      }
      return "";
    }

    _auswertungenHtml(liste, neuesteOffen, heute, tz, mitKopf) {
      let html = "";
      let erster = true;
      let ersterTag = true;
      for (const gruppe of ordnen(liste, this._cfg.nach_tagen)) {
        if (gruppe.tag) {
          html += `<div class="tag${ersterTag && !mitKopf ? " erste" : ""}">${esc(tagUeberschrift(gruppe.tag, heute))}</div>`;
          ersterTag = false;
        }
        for (const e of gruppe.eintraege) {
          html += this._eintragHtml(e, this._offen(schluessel(e), erster && neuesteOffen), esc(titel(e, tz)));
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
        return esc(tagTitel(e)) + (unter ? `<small class="unter">${esc(unter)}</small>` : "");
      };
      let html = "";
      einzeln.forEach((e, i) => {
        html += this._eintragHtml(e, this._offen(schluessel(e), i === 0 && neuesteOffen), zeile(e));
      });
      for (const g of monate) {
        const k = `monat|${g.monat}`;
        html += `<details class="monat"${this._offen(k, false) ? " open" : ""} data-k="${esc(k)}"><summary>`
          + `<ha-icon class="pfeil" icon="mdi:chevron-right"></ha-icon><ha-icon class="symbol" icon="mdi:calendar-month-outline"></ha-icon>`
          + `<span class="titel">${esc(monatName(g.monat))}<small class="unter">${esc(monatUnter(g))}</small></span>`
          + `</summary><div class="monat-inhalt">`;
        for (const e of g.eintraege) html += this._eintragHtml(e, this._offen(schluessel(e), false), zeile(e));
        html += "</div></details>";
      }
      return html;
    }

    _eintragHtml(e, offen, kopfHtml) {
      return `<details class="eintrag"${offen ? " open" : ""} data-k="${esc(schluessel(e))}"><summary>`
        + `<ha-icon class="pfeil" icon="mdi:chevron-right"></ha-icon>`
        + `<ha-icon class="symbol" icon="${esc(e.symbol || "mdi:circle-small")}"></ha-icon>`
        + `<span class="titel">${kopfHtml}</span></summary><div class="inhalt"></div></details>`;
    }

    async _inhalt(d) {
      const ziel = d.querySelector(":scope > .inhalt");
      if (!ziel || ziel.dataset.fertig) return;
      ziel.dataset.fertig = "1";
      const e = this._eintraege.get(d.dataset.k) || {};
      const text = e.inhalt || e.markdown || e.kurz || "";
      if (await markdownBereit()) {
        const md = document.createElement("ha-markdown");
        md.breaks = true;
        md.content = text;
        ziel.replaceChildren(md);
      } else {
        ziel.innerHTML = `<div class="roh">${esc(text)}</div>`;
      }
    }
  }

  customElements.define(TYP, DiabetesLiveListe);
  window.customCards = window.customCards || [];
  if (!window.customCards.some((c) => c.type === TYP)) {
    window.customCards.push({
      type: TYP,
      name: "Diabetes-Live: Auswertungen",
      description: "Auswertungen und Tagesberichte der peBs Diabetes-Live-Auswertung als aufklappbare Liste.",
      documentationURL: "https://github.com/bryce2071/peBs-diabetes-live-auswertung",
    });
  }
  console.info(`%c DIABETES-LIVE-LISTE %c ${VERSION} `, "color:#fff;background:#03a9f4", "color:#03a9f4");
})();
