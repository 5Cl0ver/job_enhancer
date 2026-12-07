// The two question banks (spec 057, J1).
//   public:  public-bank.json — invented wordings in the real sites' markup,
//            run by CI (questions.spec.js).
//   private: test/real-private/question-bank.json — every box of the
//            Tester Bot's recorded pages, hand-labelled; git-ignored with the
//            recordings, scored only where they are.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inWorkdaySection } from "../../src/autofill/sections/workday.js";
import { boxPath, pageDoc, pageFields } from "./score-lib.js";

const here = dirname(fileURLToPath(import.meta.url));
export const PUBLIC_BANK = join(here, "public-bank.json");
export const PRIVATE_DIR = join(here, "..", "real-private");
export const PRIVATE_BANK = join(PRIVATE_DIR, "question-bank.json");

// ---- public -----------------------------------------------------------------

const URLS = {
  workday: "https://larkspur.wd1.myworkdayjobs.com/en-US/careers/job/apply",
  greenhouse: "https://job-boards.greenhouse.io/larkspur/jobs/4400000001",
  icims: "https://careers-larkspur.icims.com/jobs/1001/support-analyst/candidate",
  generic: "https://careers.example.com/apply",
};

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * One bank question as its site draws it (structures copied from the saved
 * pages in test/fixtures and test/bank: Workday's legend + "Select One"
 * button, Greenhouse's react-select, iCIMS' lone tick with its label after).
 */
export function itemHtml(item) {
  if (item.html) return item.html;
  const id = `q_${item.id.replace(/\W/g, "_")}`;
  const q = esc(item.question);
  const opts = item.options || [];
  const style = item.style || item.site;
  // Instructions tied to the box (spec 057 review): its own help line.
  const help = item.help ? `<p class="help-text" id="${id}-help">${esc(item.help)}</p>` : "";
  const described = item.help ? ` aria-describedby="${id}-help"` : "";
  if (item.kind === "combobox" && style === "workday") {
    return `<div data-automation-id="formField-${id}"><fieldset><legend><div data-automation-id="richText"><p><b>${q}*</b></p></div></legend><button aria-haspopup="listbox" type="button" name="${id}" id="primaryQuestionnaire--${id}">Select One</button><input type="text" class="hidden-value" value="" /></fieldset></div>`;
  }
  if (item.kind === "combobox") {
    return `<div class="field-wrapper"><div class="select"><div class="select__container"><label id="${id}-label" for="${id}" class="label select__label">${q}<span aria-hidden="true">*</span></label><div class="select-shell"><div><div class="select__control"><div class="select__value-container"><div class="select__placeholder" id="react-select-${id}-placeholder">Select...</div><div class="select__input-container"><input class="select__input" autocomplete="off" id="${id}" tabindex="0" type="text" aria-autocomplete="list" aria-expanded="false" aria-haspopup="true" aria-labelledby="${id}-label" aria-required="true" role="combobox"></div></div><div class="select__indicators"><button type="button" class="icon-button icon-button--sm" aria-label="Toggle flyout" tabindex="-1"></button></div></div></div></div></div></div></div>`;
  }
  if (item.kind === "select") {
    return `<div class="field"><label for="${id}">${q}</label>${help}<select id="${id}" name="${id}"${described} required><option value="">— Make a Selection —</option>${opts.map((o, i) => `<option value="${i + 1}">${esc(o)}</option>`).join("")}</select></div>`;
  }
  if (item.kind === "radio") {
    return `<fieldset><legend>${q}</legend>${help}${opts.map((o, i) => `<div><input type="radio" id="${id}_${i}" name="${id}" value="${esc(o)}"><label for="${id}_${i}">${esc(o)}</label></div>`).join("")}</fieldset>`;
  }
  if (item.kind === "checkbox") {
    return `<div class="iCIMS_TableRow"><div id="${id}_questionText" class="iCIMS_InfoField"><span><input type="checkbox" id="${id}" name="${id}" aria-required="true" value="1"></span><label id="${id}_label" for="${id}">${q}</label></div></div>`;
  }
  if (item.kind === "checkbox_list") {
    return `<fieldset><legend>${q}</legend>${opts.map((o, i) => `<div><input type="checkbox" id="${id}_${i}" name="${id}" value="${i}"><label for="${id}_${i}">${esc(o)}</label></div>`).join("")}</fieldset>`;
  }
  if (item.kind === "textarea") return `<div class="field"><label for="${id}">${q}</label><textarea id="${id}" name="${id}"></textarea></div>`;
  return `<div class="field"><label for="${id}">${q}</label>${help}<input type="text" id="${id}" name="${id}"${described}></div>`;
}

export function publicBank() {
  return JSON.parse(readFileSync(PUBLIC_BANK, "utf8")).items;
}

/** Each public question on a page of its own. */
export function publicDocFor() {
  const docs = new Map();
  return (item) => {
    if (!docs.has(item.id)) docs.set(item.id, pageDoc(`<!doctype html><html><body><form>${itemHtml(item)}</form></body></html>`, URLS[item.style || item.site] || URLS.generic));
    return docs.get(item.id);
  };
}

// ---- private ----------------------------------------------------------------

/** The applicant system a recorded page belongs to (never the employer). */
export function siteOf(host) {
  const h = String(host || "");
  if (/myworkday/.test(h)) return "workday";
  if (/adp\.com/.test(h)) return "adp";
  if (/icims/.test(h)) return "icims";
  if (/greenhouse/.test(h)) return "greenhouse";
  if (/successfactors/.test(h)) return "successfactors";
  if (/applytojob/.test(h)) return "jazzhr";
  if (/smartrecruiters/.test(h)) return "smartrecruiters";
  return "other";
}

const recordings = () =>
  existsSync(PRIVATE_DIR)
    ? readdirSync(PRIVATE_DIR)
        .filter((f) => /^\d{4}-\d{6}-.*\.json$/.test(f))
        .sort()
    : [];

export const hasPrivate = () => existsSync(PRIVATE_BANK);

export function privateBank() {
  return JSON.parse(readFileSync(PRIVATE_BANK, "utf8")).items;
}

/**
 * A recording hides the tester's own answers as "[ANSWER]", in option labels
 * too. A country option whose value is "US" was the United States: its words
 * put back, so a country list still offers it by name.
 */
const unhide = (html) => String(html || "").replace(/(<option\b[^>]*\bvalue="US"[^>]*>)\[ANSWER\]/g, "$1United States");

export function privateDocFor() {
  const docs = new Map();
  const recs = new Map();
  return (item) => {
    const k = `${item.file}#${item.frame}`;
    if (!docs.has(k)) {
      if (!recs.has(item.file)) recs.set(item.file, JSON.parse(readFileSync(join(PRIVATE_DIR, item.file), "utf8")));
      const fr = recs.get(item.file).frames[item.frame];
      docs.set(k, pageDoc(unhide(fr.html), fr.url));
    }
    return docs.get(k);
  };
}

/**
 * (Re)build the private bank from the recordings: one item per question
 * (site + question + kind, first seen), keeping every label already given.
 * New questions get meaning "?" (and "section"/"file" where plain) to label by hand.
 */
export function buildPrivate() {
  const old = hasPrivate() ? privateBank() : [];
  const labelOf = new Map(old.map((i) => [`${i.site}|${i.question}|${i.kind}`, i]));
  const items = [];
  const seen = new Set();
  for (const file of recordings()) {
    const rec = JSON.parse(readFileSync(join(PRIVATE_DIR, file), "utf8"));
    rec.frames.forEach((fr, frame) => {
      if (!fr.html) return;
      const doc = pageDoc(fr.html, fr.url);
      const site = siteOf(fr.host || fr.url);
      const nth = new Map();
      for (const f of pageFields(doc)) {
        const n = nth.get(`${f.question}|${f.kind}`) || 0;
        nth.set(`${f.question}|${f.kind}`, n + 1);
        const key = `${site}|${f.question}|${f.kind}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const was = labelOf.get(key);
        const plain = f.kind === "file" ? "file" : inWorkdaySection(f.el) ? "section" : "?";
        items.push({
          id: `${site}-${items.length + 1}`,
          site,
          file,
          frame,
          path: boxPath(f.el),
          nth: n,
          question: f.question,
          kind: f.kind,
          options: (f.options || []).map((o) => o.label).slice(0, 12),
          meaning: was?.meaning || plain,
          ...(was?.right ? { right: was.right } : {}),
          ...(was?.note ? { note: was.note } : {}),
        });
      }
    });
  }
  writeFileSync(PRIVATE_BANK, JSON.stringify({ _note: "PRIVATE (git-ignored): every question of the recorded pages, labelled by hand. Never commit.", items }, null, 1) + "\n");
  return items;
}
