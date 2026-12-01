/*
 * peBs Diabetes-Live-Auswertung – Karte „diabetes-live-liste“
 *
 * Zeigt die Auswertungen aus den Sensoren der Integration als aufklappbare Liste: der Pfeil in der
 * Akzentfarbe, etwas mehr Abstand zwischen den Einträgen, der Inhalt mit dem Markdown von Home Assistant.
 * Aufgeklappte Einträge bleiben offen, auch wenn neue Auswertungen dazukommen.
 *
 *   type: custom:diabetes-live-liste
 *   entity: sensor.diabetes_live_verlauf     # Pflicht
 *   attribut: auswertungen                   # Liste oder einzelne Auswertung (z. B. nacht am Morgenbericht)
 *   kopf: "Seit dem Aufstehen: {zusammenfassung}"   # optional, {name} = Attribut der Entität
 *   nach_tagen: true                         # nach Datum gruppieren (Tagesbericht oben, Nacht unten)
 *   offen: neueste                           # neueste | keine
 *   offen_nur_ohne: sensor.diabetes_live_heute     # neueste nur offen, solange diese Entität nichts hat
 *   leer: "Noch keine Auswertungen gespeichert."
 *
 * Wird von der Integration automatisch geladen.
 */

(() => {
  const VERSION = "1.1.1";
  const TYP = "diabetes-live-liste";
  const WOCHENTAGE = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  const gueltig = (d) => d instanceof Date && !Number.isNaN(d.getTime());

  /** YYYY-MM-DD in der Zeitzone tz */
  const isoTag = (datum, tz) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(datum);

  const tagVerschieben = (iso, tage) => {
    const [j, m, t] = iso.split("-").map(Number);
    return new Date(Date.UTC(j, m - 1, t + tage, 12)).toISOString().slice(0, 10);
  };

  /** „Heute, 01.12.2026“, „Gestern, …“ oder „Sonntag, 29.11.2026“ */
  const tagUeberschrift = (iso, heute) => {
    const [j, m, t] = String(iso).split("-").map(Number);
    if (!j || !m || !t) return String(iso);
    const datum = `${String(t).padStart(2, "0")}.${String(m).padStart(2, "0")}.${j}`;
    if (iso === heute) return `Heute, ${datum}`;
    if (iso === tagVerschieben(heute, -1)) return `Gestern, ${datum}`;
    return `${WOCHENTAGE[new Date(Date.UTC(j, m - 1, t, 12)).getUTCDay()]}, ${datum}`;
  };

  const zeit = (iso, tz) => {
    const d = new Date(iso || "");
    return gueltig(d) ? new Intl.DateTimeFormat("de-DE", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(d) : "";
  };

  const datumText = (iso, tz) => {
    const d = new Date(iso || "");
    return gueltig(d)
      ? new Intl.DateTimeFormat("de-DE", { timeZone: tz, day: "2-digit", month: "2-digit", year: "numeric" }).format(d)
      : "";
  };

  /** Zeile zum Antippen: „Mittagessen · 13:09–13:54 · ok“ oder „Tagesbericht 30.11.2026 · gut“ */
  const titel = (e, tz) => {
    const bewertung = e.bewertung ? ` · ${e.bewertung}` : "";
    if (e.art === "tag") return `Tagesbericht ${datumText(e.beginn, tz)}${bewertung}`;
    const von = zeit(e.beginn, tz);
    const bis = zeit(e.ende, tz);
    const zeitraum = von ? ` · ${von}${bis ? `–${bis}` : ""}` : "";
    return `${e.name || "Auswertung"}${zeitraum}${bewertung}`;
  };

  const schluessel = (e) => `${e.art || "?"}|${e.beginn || e.titel || ""}`;
  const tagVon = (e) => e.datum || String(e.beginn || "").slice(0, 10);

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
    .titel { min-width: 0; }
    .inhalt { padding: 4px 0 18px; }
    .roh { white-space: pre-wrap; }
  `;

  if (typeof HTMLElement === "undefined" || typeof customElements === "undefined" || customElements.get(TYP)) {
    if (typeof globalThis !== "undefined") {
      globalThis.diabetesLiveListe = { ordnen, titel, tagUeberschrift, tagVerschieben, isoTag, VERSION };
    }
    return;
  }

  class DiabetesLiveListe extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._gewaehlt = new Map(); // Schlüssel → offen, wie der Nutzer es zuletzt gewählt hat
      this._signatur = null;
      this._eintraege = new Map();
    }

    static getStubConfig() {
      return { entity: "sensor.diabetes_live_verlauf", nach_tagen: true };
    }

    setConfig(config) {
      if (!config || !config.entity) throw new Error("entity fehlt (z. B. sensor.diabetes_live_verlauf)");
      this._cfg = { attribut: "auswertungen", offen: "neueste", nach_tagen: false, ...config };
      this._signatur = null;
      if (this._hass) this._zeichnen();
    }

    set hass(hass) {
      this._hass = hass;
      this._zeichnen();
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

    _liste() {
      const st = this._hass.states[this._cfg.entity];
      if (!st) return { fehlt: true, liste: [], attr: {} };
      const roh = st.attributes[this._cfg.attribut];
      const liste = Array.isArray(roh) ? roh : roh && typeof roh === "object" ? [roh] : [];
      return { fehlt: false, liste: liste.filter((e) => e && typeof e === "object"), attr: st.attributes };
    }

    _neuesteOffen() {
      if (this._cfg.offen !== "neueste") return false;
      const ohne = this._cfg.offen_nur_ohne;
      if (!ohne) return true;
      const l = this._hass.states[ohne]?.attributes?.auswertungen;
      return !(Array.isArray(l) && l.length);
    }

    _zeichnen() {
      if (!this._cfg || !this._hass) return;
      const tz = this._hass.config?.time_zone || undefined;
      const { fehlt, liste, attr } = this._liste();
      const kopf = this._cfg.kopf ? String(this._cfg.kopf).replace(/\{(\w+)\}/g, (_, k) => attr[k] ?? "") : "";
      const neuesteOffen = this._neuesteOffen();
      const heute = isoTag(new Date(), tz);
      const signatur = JSON.stringify([liste, kopf, neuesteOffen, this._cfg.nach_tagen ? heute : ""]);
      if (signatur === this._signatur) return;
      this._signatur = signatur;
      this._anzahl = liste.length;
      this._eintraege = new Map(liste.map((e) => [schluessel(e), e]));

      let html = `<style>${STIL}</style><ha-card>`;
      if (fehlt) {
        html += `<div class="hinweis">${esc(this._cfg.entity)} gibt es nicht.</div>`;
      } else if (!liste.length) {
        html += `<div class="hinweis">${esc(this._cfg.leer || "Noch keine Auswertungen.")}</div>`;
      } else {
        if (kopf) html += `<div class="kopf">${esc(kopf)}</div>`;
        let erster = true;
        let ersterTag = true;
        for (const gruppe of ordnen(liste, this._cfg.nach_tagen)) {
          if (gruppe.tag) {
            html += `<div class="tag${ersterTag && !kopf ? " erste" : ""}">${esc(tagUeberschrift(gruppe.tag, heute))}</div>`;
            ersterTag = false;
          }
          for (const e of gruppe.eintraege) {
            const k = schluessel(e);
            const offen = this._gewaehlt.has(k) ? this._gewaehlt.get(k) : erster && neuesteOffen;
            erster = false;
            html += `<details class="eintrag"${offen ? " open" : ""} data-k="${esc(k)}"><summary>`
              + `<ha-icon class="pfeil" icon="mdi:chevron-right"></ha-icon>`
              + `<ha-icon class="symbol" icon="${esc(e.symbol || "mdi:circle-small")}"></ha-icon>`
              + `<span class="titel">${esc(titel(e, tz))}</span></summary><div class="inhalt"></div></details>`;
          }
        }
      }
      html += "</ha-card>";
      this.shadowRoot.innerHTML = html;

      for (const d of this.shadowRoot.querySelectorAll("details.eintrag")) {
        d.querySelector("summary").addEventListener("click", () => {
          setTimeout(() => this._gewaehlt.set(d.dataset.k, d.open), 0);
        });
        d.addEventListener("toggle", () => {
          if (d.open) this._inhalt(d);
        });
        if (d.open) this._inhalt(d);
      }
    }

    async _inhalt(d) {
      const ziel = d.querySelector(".inhalt");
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
      description: "Auswertungen der peBs Diabetes-Live-Auswertung als aufklappbare Liste.",
      documentationURL: "https://github.com/bryce2071/peBs-diabetes-live-auswertung",
    });
  }
  console.info(`%c DIABETES-LIVE-LISTE %c ${VERSION} `, "color:#fff;background:#03a9f4", "color:#03a9f4");
})();
