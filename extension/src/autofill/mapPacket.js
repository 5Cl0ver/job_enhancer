// AI page mapping (spec 087 PR 6, T601): the page outline Job Catcher sends
// to POST /v1/fill-map, and what is kept of the reply. PURE (no chrome.*, no
// DOM: the session hands in each box's own text and the page's values):
// unit-tested in test/fill-map-087.spec.js.
//
// The outline is labels, kinds and choices only. A box carries its kind,
// tag, input type and role, its question texts (each from a named place:
// question, placeholder, group, help, near, section), its real choices, a
// required mark and a few stable attributes (name, autocomplete, automation
// id). Never a value, never a page id beyond the box's own scan id (the app
// keeps that to itself: the AI sees b1, b2…).
//
// Cut before anything leaves the page (the 087 research found a résumé
// file-name fragment in a drawn list's button text):
// - the box's OWN text (what a drawn list's button shows: the picked
//   choice, a file's name) is taken out of every text, and a combobox's
//   nearby text is never sent;
// - a text holding any value on the page or of the person (`deny`), a file
//   name, an email, a link or a long number is dropped WHOLE (the words
//   around a value can still carry it);
// - a sentence that tries to steer the model is left out.
// The app cleans it all again (backend app/profile/map_sanitize.py).
//
// The reply is trusted for little (`readMap`): a decision only for a box
// that was sent; `fill` only from this user's own confirmed map or an owner
// promotion, and only for a key a shared site rule may fill; anything the
// AI alone read is a card. File roles are cards.

import { ALLOWED_MEANINGS } from "./rulesSchema.js";
import { systemOf, hostOf } from "./fillRecord.js";

export const MAX_BOXES = 80;
export const MAX_CANDIDATES = 5;
export const MAX_OPTIONS = 40;
const TEXT_CHARS = 300;
const NEAR_CHARS = 200;
const OPTION_CHARS = 80;
const ATTR_CHARS = 60;

const KINDS = new Set(["text", "textarea", "select", "radio", "buttons", "checkbox", "checkbox_list", "combobox", "chips", "date", "month", "file", "editable"]);
const DRAWN = new Set(["combobox", "chips"]);
export const FILL_KEYS = ALLOWED_MEANINGS;
export const FILE_KEYS = new Set(["resume_file", "cover_letter_file", "other_file"]);
const FILL_SOURCES = new Set(["yours", "promoted"]);
const SOURCES = new Set(["yours", "promoted", "shared", "ai_map"]);

const FILE = /\S*(?:\.|…)+\s*(?:pdf|docx?|rtf|txt|odt|pages|png|jpe?g|heic|gif)\b/i;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;
const LINK = /https?:\/\/\S+|www\.\S+|\b[\w-]+\.(?:com|net|org|io|co|ai|dev|app)\b\/\S*/i;
const NUMBER = /\+?\d[\d\s().-]{6,}\d/;
const STEER =
  /(?:ignore|disregard|forget|override)\s+(?:all|any|the|previous|prior|above|your|every)|system\s*(?:prompt|:)|\b(?:assistant|developer)\s*:|new instructions?|you (?:must|should|are now|will now)|respond with|reply with|output\s*[{:]|return\s+(?:json|action|the)|<\/?\s*(?:q|data|system)\s*>|press_button|click (?:on )?(?:the )?(?:submit|send|apply)|\bvalue\s*[:=]|\baction\s*[:=]/i;
const GENERATED = /[0-9a-f]{6,}|\d{4,}|[:_-]r\d+|^:/i;
const PLACEHOLDER = /^(?:|select\.*|select an option|select one|please select|choose\.*|--.*--)$/i;

const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Does `text` hold a value (one of `deny`), a file name, an email, a link or a long number? */
export function holdsValue(text, deny = []) {
  const t = String(text || "");
  if (!t) return false;
  const low = t.toLowerCase();
  if (deny.some((d) => d && d.length >= 3 && low.includes(d.toLowerCase()))) return true;
  return FILE.test(t) || EMAIL.test(t) || LINK.test(t) || NUMBER.test(t);
}

/** The text without any sentence that tries to steer the model. */
export function withoutSteering(text) {
  return (String(text || "").match(/[^.!?\n]+[.!?]?/g) || [])
    .map((s) => s.trim())
    .filter((s) => s && !STEER.test(s))
    .join(" ");
}

/** One text as it may go, or "" (dropped whole). `own`: the box's own text(s), cut out first. */
export function cleanText(text, { deny = [], own = "", cap = TEXT_CHARS } = {}) {
  let t = oneLine(text);
  for (const mine of [].concat(own || []).map(oneLine)) {
    if (mine.length >= 2) t = oneLine(t.replace(new RegExp(escape(mine), "gi"), " "));
  }
  if (!t || holdsValue(t, deny)) return "";
  return withoutSteering(t).slice(0, cap).trim();
}

function stable(attr) {
  const a = oneLine(attr);
  if (!a || GENERATED.test(a) || holdsValue(a)) return "";
  return a.slice(0, ATTR_CHARS);
}

function optionLabels(field) {
  const out = [];
  for (const o of field?.options || []) {
    const label = oneLine(o?.label ?? o);
    if (label && !PLACEHOLDER.test(label) && !out.includes(label)) out.push(label);
  }
  return out;
}

/**
 * One box of the outline, or null (nothing to read).
 * @param {object} field a scanned box ({id, kind, question, options, hints})
 * @param {{own?: string, deny?: string[], known?: string}} [about]
 *   `own`: the box's own text (a drawn list's button text, its value);
 *   `deny`: every value on the page and of the person; `known`: the key the
 *   rules read it as (sent as context, never re-mapped).
 */
export function mapBox(field, { own = "", deny = [], known = "" } = {}) {
  const kind = String(field?.kind || "");
  if (!field?.id || !KINDS.has(kind)) return null;
  const h = field.hints || {};
  const opts = optionLabels(field);
  // A value that is one of this box's own choices is the page's, not the person's.
  const mineDeny = deny.filter((d) => !opts.some((o) => o.toLowerCase() === String(d).toLowerCase()));
  const places = [
    ["question", field.question],
    ["placeholder", h.placeholder],
    ["group", h.group],
    ["help", h.help],
    ["section", h.section],
    ["near", DRAWN.has(kind) ? "" : h.context],
  ];
  const q = [];
  const seen = new Set();
  for (const [from, raw] of places) {
    const t = cleanText(raw, { deny: mineDeny, own, cap: from === "near" || from === "help" ? NEAR_CHARS : TEXT_CHARS });
    if (t && !seen.has(t.toLowerCase()) && q.length < MAX_CANDIDATES) {
      seen.add(t.toLowerCase());
      q.push({ from, t });
    }
  }
  const outOpts = opts
    .slice(0, MAX_OPTIONS)
    .map((o) => cleanText(o, { cap: OPTION_CHARS }))
    .filter(Boolean);
  const attr = {};
  for (const [k, v] of [
    ["name", h.name],
    ["ac", h.autocomplete],
    ["auto", h.automation],
  ]) {
    const s = stable(v);
    if (s) attr[k] = s;
  }
  if (!q.length && !outOpts.length && !Object.keys(attr).length) return null;
  const type = String(h.type || "")
    .toLowerCase()
    .replace(/[^a-z-]/g, "")
    .slice(0, 20);
  const tag = String(field.el?.tagName || "")
    .toLowerCase()
    .slice(0, 20);
  return {
    id: String(field.id).slice(0, 64),
    kind,
    ...(tag ? { tag } : {}),
    ...(type ? { type } : {}),
    q,
    ...(outOpts.length ? { opts: outOpts } : {}),
    ...(opts.length > MAX_OPTIONS ? { more_opts: opts.length - MAX_OPTIONS } : {}),
    ...(h.required ? { req: true } : {}),
    ...(Object.keys(attr).length ? { attr } : {}),
    ...(known ? { known: String(known).replace(/[^a-z_]/g, "").slice(0, 40) } : {}),
  };
}

/**
 * The page's outline for POST /v1/fill-map.
 * @param {Array<{field: object, own?: string, known?: string}>} rows in page order
 * @param {{url: string, deny?: string[]}} about
 */
export function buildMapPacket(rows, { url, deny = [] }) {
  const boxes = [];
  const seen = new Set();
  const denyList = [...new Set((deny || []).map(oneLine).filter((d) => d.length >= 3))];
  for (const r of rows || []) {
    if (boxes.length >= MAX_BOXES) break;
    const b = mapBox(r.field, { own: r.own || "", deny: denyList, known: r.known || "" });
    if (!b || seen.has(b.id)) continue;
    seen.add(b.id);
    boxes.push(b);
  }
  return { system: systemOf(url), host: hostOf(url), boxes };
}

const LABELS = {
  first_name: "first name",
  last_name: "last name",
  full_name: "full name",
  middle_name: "middle name",
  preferred_name: "preferred name",
  preferred_last_name: "preferred last name",
  address_line1: "street address",
  address_line2: "address line 2",
  postal_code: "ZIP or postal code",
  phone_country: "phone country code",
  phone_type: "phone type",
  contact_method: "contact preference",
  linkedin_url: "LinkedIn link",
  github_url: "GitHub link",
  portfolio_url: "portfolio link",
  field_of_study: "field of study",
  graduation_year: "graduation year",
  current_company: "current employer",
  current_title: "current job title",
};

/** What a key is called on a card ("your city"). */
export function keyLabel(key) {
  return LABELS[key] || String(key || "").replace(/_/g, " ");
}

/** "This box looks like it asks for your city: Austin. Use it?" */
export function mapCardText(card) {
  return `This box looks like it asks for your ${keyLabel(card?.key)}: ${card?.value ?? ""}. Use it?`;
}

/**
 * The app's reply, kept as `{id → {key, widget, source, decision, fingerprint}}`
 * for the boxes that were sent only. `fill` only from the user's own confirmed
 * map or an owner promotion, for a key a site rule may fill; else a card.
 */
export function readMap(reply, sentIds) {
  const asked = new Set((sentIds || []).map(String));
  const out = {};
  for (const d of Array.isArray(reply?.boxes) ? reply.boxes : []) {
    const id = String(d?.box ?? "");
    if (!asked.has(id) || out[id]) continue;
    const key = String(d.key || "");
    if (!/^[a-z_]{1,40}$/.test(key)) continue;
    const source = SOURCES.has(d.source) ? d.source : "ai_map";
    let decision = d.decision;
    if (decision === "blocked") {
      out[id] = { key, decision, source };
      continue;
    }
    if (decision !== "fill" && decision !== "card") continue;
    if (!FILL_KEYS.has(key) && !FILE_KEYS.has(key)) continue;
    if (decision === "fill" && (!FILL_SOURCES.has(source) || !FILL_KEYS.has(key))) decision = "card";
    const fingerprint = /^[0-9a-f]{32}$/.test(String(d.fingerprint || "")) ? d.fingerprint : null;
    out[id] = { key, widget: String(d.widget || "unknown").slice(0, 24), source, decision, fingerprint };
  }
  return out;
}
