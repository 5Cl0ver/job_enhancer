// "Save this page for testing" (spec 053): a real application page, recorded
// so every Job Catcher fix can be proven on real markup.
//
// Two halves, both pure apart from what's passed in (unit-tested in
// test/recording.spec.js):
//
// - `snapshotHtml(doc, opts)` (in each frame): the page as it is rendered now
//   — what the user typed or picked written into the markup (value, checked,
//   selected), open shadow roots kept as declarative templates, boxes the page
//   hides marked `data-jec-hidden`, each box Job Catcher read marked
//   `data-jec-box`. Never a script, an event handler, a password, a file, an
//   image or a stylesheet link (a replay must never call the site); links keep
//   no query or fragment; hidden tokens and ids are dropped; and which choice
//   was picked on a self-identification, work-authorization or sponsorship
//   question is never kept (the choices are).
// - `scrub(recording, secrets)` (in the background, before anything leaves the
//   browser): percent-encoded text decoded, then every value from the user's
//   profile, answers, taught boxes, cover letter and résumé replaced by a
//   placeholder (phones by their digits, addresses with or without
//   abbreviations, salaries in their usual forms), then any other email
//   address and phone number. Returns how many were replaced, by kind.

import { holdsSsn, idBoxWords, isSsnValue, isSsnValueOf, scrubDeep as noSsnDeep, scrubHtml, scrubSsn } from "./classify/ssn.js";
import { namesASecret } from "./classify/secrets.js";
import { privateElement } from "./privateBox.js";

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
// Never recorded: code, things that load from the site, and the page's own noise.
const DROP = new Set(["script", "noscript", "link", "base", "object", "embed", "canvas", "video", "audio", "picture", "source", "track"]);
const RAW_TEXT = new Set(["style"]);
// Attributes that load something or run code.
const LOADS = new Set(["src", "srcset", "href", "action", "formaction", "poster", "data", "background", "ping", "integrity", "nonce"]);
// A hidden input with one of these names holds a session or a record id, never a page detail.
const TOKEN_NAME = /csrf|token|session|auth|nonce|key|sfdc|guid|uuid|(^|[\W_])id$|^id[\W_]|id$/i;
// A long run of letters and digits with no spaces: a token, whatever its name.
const OPAQUE = /^(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9+/=_.:~-]{20,}$/;

/**
 * Self-identification (EEO), work authorization and sponsorship: which choice
 * the user picked is theirs. Matched on the question's words.
 */
export const SENSITIVE_QUESTION =
  /gender|\bsex\b|pronoun|\brace\b|racial|ethnic|hispanic|latin[oax]|veteran|protected vet|military status|disabilit|self[- ]?identif|sexual orientation|transgender|lgbt|authori[sz]|eligib|right to work|legally (?:able|permitted)|sponsor|\bvisa\b|citizen|immigration|work permit|green card/i;

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A link with no query, fragment or session in its path (where tokens and names live). */
export function stripUrl(v) {
  return String(v ?? "")
    .replace(/[?#][\s\S]*$/, "")
    .replace(/;jsessionid=[^/]*/gi, "");
}

/** Is this element hidden by the page right now (display or visibility)? */
function hiddenBy(el) {
  try {
    const s = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
    if (!s) return "";
    if (s.display === "none") return "display";
    if (s.visibility === "hidden") return "visibility";
  } catch {
    /* a detached or foreign node */
  }
  return "";
}

/** The words a control is asked by, when the scan didn't keep it: its names and its group's legend. */
function ownWords(el) {
  const bits = [el.getAttribute?.("name"), el.getAttribute?.("id"), el.getAttribute?.("aria-label")];
  const group = el.closest?.("fieldset, [role=radiogroup], [role=group]");
  if (group) bits.push(group.querySelector?.("legend")?.textContent, group.getAttribute?.("aria-label"));
  return bits.filter(Boolean).join(" ");
}

/** The element's attributes as recorded (live values written in). */
function attrsOf(el, tag, box, secretChoice) {
  const out = [];
  const type = (el.getAttribute("type") || "").toLowerCase();
  const isInput = tag === "input";
  for (const a of Array.from(el.attributes || [])) {
    const name = a.name.toLowerCase();
    if (name.startsWith("on")) continue;
    if (name.startsWith("data-jec-")) continue; // our own marks are written below
    if (LOADS.has(name)) {
      // Kept as data, so a replay can see where a frame or link pointed (no query).
      if ((tag === "iframe" || tag === "frame") && name === "src") out.push(["data-jec-src", stripUrl(a.value)]);
      else if (tag === "a" && name === "href") out.push(["data-jec-href", stripUrl(a.value)]);
      else if (tag === "form" && name === "action") out.push(["data-jec-action", stripUrl(a.value)]);
      continue;
    }
    if (isInput && (name === "value" || name === "checked")) continue; // the live ones below
    if (tag === "option" && name === "selected") continue;
    if ((tag === "textarea" || isInput) && secretChoice && /^(aria-checked|aria-selected|data-value)$/.test(name)) continue;
    out.push([name, a.value]);
  }
  if (isInput) {
    if (type === "checkbox" || type === "radio") {
      if (el.checked && !secretChoice) out.push(["checked", ""]);
      if (el.getAttribute("value") != null) out.push(["value", el.getAttribute("value")]);
    } else if (type === "hidden") {
      const v = secretChoice ? "" : String(el.value ?? "");
      const id = `${el.getAttribute("name") || ""} ${el.getAttribute("id") || ""}`.trim();
      if (v) out.push(["value", TOKEN_NAME.test(id) || OPAQUE.test(v) || v.length > 64 ? "[TOKEN]" : v]);
    } else if (type !== "password" && type !== "file" && !secretChoice) {
      // Never a Social Security number, whatever the box is called (spec 092).
      const v = scrubSsn(String(el.value ?? ""));
      if (v) out.push(["value", v]);
    }
  }
  if (tag === "option" && el.selected && !secretChoice) out.push(["selected", ""]);
  // The head is never drawn: only the page's body is marked.
  const hidden = tag === "head" || el.closest?.("head") ? "" : hiddenBy(el);
  if (hidden) out.push(["data-jec-hidden", hidden]);
  if (box != null) out.push(["data-jec-box", String(box)]);
  return out;
}

/**
 * The document (or a shadow root) as recorded HTML.
 * @param {Document} doc
 * @param {{
 *   boxOf?: (el: Element) => number | null | undefined,
 *   questionOf?: (el: Element) => string | null | undefined,
 *   getShadow?: (el: Element) => ShadowRoot | null,
 * }} [opts]
 *   boxOf: the box's number in this frame's report; questionOf: the question
 *   Job Catcher read for a box (or one of its choices).
 */
export function snapshotHtml(doc, { boxOf = () => null, questionOf = () => null, getShadow = (el) => el.shadowRoot || null } = {}) {
  const parts = [];
  // Which choice was picked is dropped on these questions (text typed in them too).
  const secretChoice = (el, tag) => {
    if (tag !== "input" && tag !== "option" && tag !== "textarea") return false;
    const owner = tag === "option" ? el.closest?.("select") || el : el;
    const words = String(questionOf(owner) || questionOf(el) || ownWords(owner) || "");
    if (SENSITIVE_QUESTION.test(words)) return true;
    // An ID box ("Identification Number"), or any box that holds a Social
    // Security number (nine bare digits under an ID box's words too): what
    // was typed there is never recorded (spec 092).
    if (tag === "option") return false;
    if (idBoxWords(words)) return true;
    const type = (el.getAttribute?.("type") || "").toLowerCase();
    if (type === "checkbox" || type === "radio") return false;
    if (type === "hidden") {
      // A hidden box is the page's own, with no words: its name and id say
      // what it is ("applicant[ssn]"), and nine digits in it are never
      // recorded unless they say a phone or a ZIP (spec 093).
      const names = [el.getAttribute?.("name"), el.getAttribute?.("id")];
      return namesASecret(names) || isSsnValueOf(String(el.value ?? ""), [], null, { names });
    }
    // Spec 093: every word the box has (its name, its group, its
    // placeholder's drawing, three boxes side by side), and what it holds.
    if (privateElement(el, (x) => questionOf(x) || "")) return true;
    return isSsnValue(String(el.value ?? ""), words, el.getAttribute?.("placeholder"), el.getAttribute?.("aria-label"));
  };
  const walk = (node) => {
    for (const n of Array.from(node.childNodes || [])) one(n);
  };
  const one = (n) => {
    if (n.nodeType === 3) {
      const parent = n.parentNode?.nodeName?.toLowerCase();
      parts.push(RAW_TEXT.has(parent) ? n.data.replace(/<\/style/gi, "<\\/style") : esc(n.data));
      return;
    }
    if (n.nodeType !== 1) return; // comments, processing instructions
    const tag = n.localName || n.nodeName.toLowerCase();
    if (DROP.has(tag)) return;
    if (tag === "meta" && !n.hasAttribute("charset") && n.getAttribute("name") !== "viewport") return;
    const secret = secretChoice(n, tag);
    const attrs = attrsOf(n, tag, boxOf(n), secret);
    if (tag === "img") {
      // The picture's words only: alt and size keep the layout and its label.
      parts.push(`<img${attrs.map(([k, v]) => ` ${k}="${escAttr(v)}"`).join("")}>`);
      return;
    }
    parts.push(`<${tag}${attrs.map(([k, v]) => (v === "" && (k === "checked" || k === "selected") ? ` ${k}` : ` ${k}="${escAttr(v)}"`)).join("")}>`);
    if (VOID.has(tag)) return;
    const shadow = getShadow(n);
    if (shadow) {
      parts.push('<template shadowrootmode="open">');
      walk(shadow);
      parts.push("</template>");
    }
    if (tag === "textarea") parts.push(secret ? "" : esc(scrubSsn(n.value ?? "")));
    else if (tag === "template") walk(n.content || n);
    else walk(n);
    parts.push(`</${tag}>`);
  };
  const root = doc.documentElement || doc;
  if (doc.documentElement) {
    parts.push("<!doctype html>");
    one(root);
  } else {
    walk(root);
  }
  return parts.join("");
}

// ---- Personal details out --------------------------------------------------

// Answers anyone gives: never treated as the user's own words.
const GENERIC =
  /^(yes|no|y|n|n\/a|na|none|other|male|female|man|woman|true|false|mobile|cell|home|work|email|e-mail|phone|text|full[- ]?time|part[- ]?time|contract|remote|hybrid|on[- ]?site|in[- ]?person|i agree|agree|decline|decline to (?:answer|self[- ]?identify)|prefer not to (?:say|answer)|i don'?t wish to answer|not applicable|maybe|ok)$/i;
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Between two words of a value: spaces, or what a link or file name puts there.
const GAP = "[\\s+._-]+";
const edge = (s, re) => `${/^[A-Za-z0-9]/.test(s) ? "(?<![A-Za-z0-9])" : ""}${re}${/[A-Za-z0-9]$/.test(s) ? "(?![A-Za-z0-9])" : ""}`;

/**
 * A pattern for one value: case-insensitive (a file name "wren-calloway.pdf"
 * is still caught), whole words where it starts or ends with a letter or digit
 * ("Wren_Calloway" too: "_" isn't one), as typed or HTML-escaped. Privacy wins
 * over the page's text: a name that is also a common word is replaced there too.
 */
function patternFor(value) {
  const forms = new Set([value, escAttr(value), esc(value)]);
  return new RegExp([...forms].map((f) => edge(f, f.split(/\s+/).map(reEsc).join(GAP))).join("|"), "gi");
}

/** A phone by its last 10 digits: any separators, with or without +1 / 1 in front. */
function phonePattern(value) {
  const digits = String(value).replace(/\D/g, "");
  const core = digits.length > 10 ? digits.slice(-10) : digits;
  if (core.length < 7) return null;
  return new RegExp(`(?<!\\d)(?:\\+?\\s*1[\\s().-]*)?\\(?${core.split("").join("[\\s().-]*")}(?!\\d)`, "g");
}

const STREET = [
  ["street", "st"],
  ["avenue", "ave", "av"],
  ["road", "rd"],
  ["drive", "dr"],
  ["lane", "ln"],
  ["boulevard", "blvd"],
  ["court", "ct"],
  ["place", "pl"],
  ["terrace", "ter"],
  ["parkway", "pkwy"],
  ["highway", "hwy"],
  ["circle", "cir"],
  ["square", "sq"],
  ["trail", "trl"],
  ["way", "wy"],
  ["apartment", "apt"],
  ["suite", "ste"],
  ["unit", "#"],
  ["north", "n"],
  ["south", "s"],
  ["east", "e"],
  ["west", "w"],
  ["northeast", "ne"],
  ["northwest", "nw"],
  ["southeast", "se"],
  ["southwest", "sw"],
];
const STREET_FORMS = new Map(STREET.flatMap((forms) => forms.map((f) => [f, forms])));

/** An address line with or without its abbreviations ("12 Larkspur Lane" = "12 Larkspur Ln."). */
function addressPattern(value) {
  const words = String(value).trim().split(/[\s,]+/).filter(Boolean);
  if (!words.length) return null;
  const re = words
    .map((w) => {
      const forms = STREET_FORMS.get(w.toLowerCase().replace(/\.$/, ""));
      return forms ? `(?:${forms.map(reEsc).join("|")})\\.?` : reEsc(w);
    })
    .join("[\\s,.]+");
  return new RegExp(edge(value, re), "gi");
}

/** A yearly salary as people write it: 120000, 120,000, $120,000, 120k, $120K. */
function salaryForms(v) {
  const n = Number(String(v ?? "").replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n) || n < 100) return String(v ?? "").trim() ? [String(v).trim()] : [];
  const plain = String(Math.round(n));
  const commas = Math.round(n).toLocaleString("en-US");
  const forms = [plain, commas, `${commas}.00`];
  if (n >= 1000 && n % 1000 === 0) forms.push(`${n / 1000}k`, `${n / 1000}K`);
  return forms;
}

/** Paragraphs and sentences of a long text the user owns (a letter, a résumé), each long enough to be theirs. */
function piecesOf(text, min = 24) {
  const out = [];
  for (const para of String(text || "").split(/\r?\n+/)) {
    const p = para.trim();
    if (p.length >= min) out.push(p);
    for (const s of p.split(/(?<=[.!?])\s+/)) if (s.trim().length >= min && s.trim() !== p) out.push(s.trim());
  }
  return out;
}

/**
 * Every personal value Job Catcher knows, as [placeholder, value, pattern?]
 * triples, longest first (a full name before its first name).
 * @param {{profile?: object, email?: string, history?: object, answers?: {answer: string}[],
 *          taught?: {answer?: string}[], resumeText?: string, letterText?: string}} copy
 */
export function secretsOf(copy) {
  const p = copy?.profile || {};
  const h = copy?.history || {};
  const out = [];
  const add = (label, v, { min = 2, re = null } = {}) => {
    const s = String(v ?? "").trim();
    if (s.length < min || GENERIC.test(s)) return;
    out.push(re ? [label, s, re] : [label, s]);
  };
  // A saved answer: anything the user wrote, but never a plain choice or a short number.
  const answer = (v) => {
    const s = String(v ?? "").trim();
    if (/^[\d.,\s$%+-]*$/.test(s) && s.replace(/\D/g, "").length < 4) return;
    add("ANSWER", s);
  };
  add("FULL_NAME", [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(" "));
  add("FULL_NAME", [p.first_name, p.last_name].filter(Boolean).join(" "));
  if (p.preferred_name && p.last_name) add("FULL_NAME", `${p.preferred_name} ${p.last_name}`);
  add("FIRST_NAME", p.first_name);
  add("FIRST_NAME", p.preferred_name);
  add("MIDDLE_NAME", p.middle_name);
  add("LAST_NAME", p.last_name);
  add("LAST_NAME", p.preferred_last_name);
  // Names joined the way file names and user names write them:
  // "WrenCalloway", "CallowayWren", "wcalloway", "wrenc".
  const squash = (s) => String(s || "").replace(/[\s'.-]+/g, "");
  for (const first of [p.first_name, p.preferred_name].map(squash).filter(Boolean)) {
    for (const last of [p.last_name, p.preferred_last_name].map(squash).filter(Boolean)) {
      add("FULL_NAME", `${first}${last}`, { min: 4 });
      add("FULL_NAME", `${last}${first}`, { min: 4 });
      if (last.length >= 3) add("FULL_NAME", `${first[0]}${last}`, { min: 4 });
      if (first.length >= 3) add("FULL_NAME", `${first}${last[0]}`, { min: 4 });
    }
  }
  add("EMAIL", p.email);
  add("EMAIL", copy?.email);
  for (const ph of [p.phone, p.work_phone]) {
    const re = ph ? phonePattern(ph) : null;
    if (re) add("PHONE", ph, { min: 7, re });
  }
  for (const line of [p.address_line1, p.address_line2]) {
    const re = line ? addressPattern(line) : null;
    if (re) add("ADDRESS", line, { min: 3, re });
  }
  add("CITY", p.city, { min: 3 });
  add("POSTAL_CODE", p.postal_code, { min: 3 });
  add("LINK", p.linkedin_url, { min: 6 });
  add("LINK", p.github_url, { min: 6 });
  add("LINK", p.portfolio_url, { min: 6 });
  for (const s of salaryForms(p.desired_salary)) add("SALARY", s, { min: 3 });
  add("DATE", p.date_of_birth, { min: 6 });
  add("ANSWER", p.how_heard, { min: 3 });
  for (const w of h.work || []) {
    add("EMPLOYER", w.company);
    for (const d of [w.start, w.end, w.start_date, w.end_date]) add("DATE", d, { min: 6 });
  }
  for (const e of h.education || []) add("SCHOOL", e.school, { min: 3 });
  for (const a of copy?.answers || []) answer(a?.answer);
  for (const t of copy?.taught || []) answer(t?.answer);
  for (const piece of piecesOf(copy?.letterText)) add("LETTER", piece);
  for (const piece of piecesOf(copy?.resumeText)) add("RESUME", piece);
  const seen = new Set();
  return out
    .filter(([, v]) => {
      const k = v.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => b[1].length - a[1].length);
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// A phone number written with separators, or with +1 in front (a run of bare digits is too often an id).
const PHONE = /(?<![\w])(?:(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]?\d{4}|\+1\d{10})(?!\d)/g;
const PLACEHOLDER = /^\[[A-Z_]+\]$/;

/** Percent-encoded text as it reads ("wren%40example.com" → "wren@example.com"). */
function decodePercents(text) {
  return text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (m) => {
    try {
      return decodeURIComponent(m);
    } catch {
      return m;
    }
  });
}

// Each secret's patterns, built once.
const PATTERNS = new Map();
function patternsOf([, value, re]) {
  let list = PATTERNS.get(value);
  if (!list) {
    if (PATTERNS.size > 2000) PATTERNS.clear(); // another account's, or long ago
    list = re ? [re, patternFor(value)] : [patternFor(value)];
    PATTERNS.set(value, list);
  }
  return list;
}

/**
 * Plain text with every secret replaced. Every secret is matched on the SAME
 * text, and overlapping matches become one placeholder (the longest one's
 * label), so two saved values that share words never leave a piece behind
 * ("Referred by Jane" + "Jane Doe" in "Referred by Jane Doe" → one placeholder).
 */
function scrubPlain(text, secrets, counts) {
  const spans = [];
  for (const secret of secrets) {
    for (const re of patternsOf(secret)) {
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) if (m[0]) spans.push({ start: m.index, end: m.index + m[0].length, label: secret[0] });
    }
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  let out = "";
  let at = 0;
  for (let i = 0; i < spans.length; ) {
    let { start, end, label } = spans[i];
    let longest = end - start;
    let j = i + 1;
    for (; j < spans.length && spans[j].start < end; j++) {
      if (spans[j].end - spans[j].start > longest) {
        longest = spans[j].end - spans[j].start;
        label = spans[j].label;
      }
      end = Math.max(end, spans[j].end);
    }
    counts[label] = (counts[label] || 0) + 1;
    out += `${text.slice(at, start)}[${label}]`;
    at = end;
    i = j;
  }
  out += text.slice(at);
  const hit = (label) => {
    counts[label] = (counts[label] || 0) + 1;
    return `[${label}]`;
  };
  return out.replace(EMAIL, (m) => (PLACEHOLDER.test(m) ? m : hit("EMAIL"))).replace(PHONE, () => hit("PHONE"));
}

// A run of text with percent-escapes in it (a link's query, a data value).
// Never crosses a quote, a tag or a space, so it never spans two attributes.
const ENCODED = /[^\s"'<>]*%[0-9A-Fa-f]{2}[^\s"'<>]*/g;
const reEncode = (s) => s.replace(/[%<>"'&]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);

/**
 * A percent-encoded run: secrets are looked for in its decoded reading, but
 * the decoded text is never written back as it is. A run with nothing
 * personal stays exactly as it was ("100%25", "%3Cscript%3E"); a run with a
 * detail is written back scrubbed, with % < > " ' & encoded again, so it
 * stays inert wherever it sits in the page.
 */
function scrubEncoded(run, secrets, counts) {
  const decoded = decodePercents(run);
  const found = {};
  const clean = scrubPlain(decoded, secrets, found);
  if (clean === decoded) return run;
  for (const [k, n] of Object.entries(found)) counts[k] = (counts[k] || 0) + n;
  return reEncode(clean);
}

/** One text with every secret replaced; counts added to `counts`. */
export function scrubText(text, secrets, counts = {}) {
  const src = String(text ?? "");
  let out = "";
  let at = 0;
  for (const m of src.matchAll(ENCODED)) {
    out += scrubPlain(src.slice(at, m.index), secrets, counts) + scrubEncoded(m[0], secrets, counts);
    at = m.index + m[0].length;
  }
  return out + scrubPlain(src.slice(at), secrets, counts);
}

/** Every string in a value (objects, lists), scrubbed. */
function scrubDeep(v, secrets, counts) {
  if (typeof v === "string") return scrubText(v, secrets, counts);
  if (Array.isArray(v)) return v.map((x) => scrubDeep(x, secrets, counts));
  if (v && typeof v === "object") {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = scrubDeep(x, secrets, counts);
    return o;
  }
  return v;
}

/**
 * The recording with every personal detail replaced.
 * @returns {{recording: object, replaced: number, byKind: Record<string, number>}}
 */
export function scrub(recording, secrets) {
  const byKind = {};
  // The user's own details first; then anything shaped like a Social
  // Security number, whoever it belongs to (spec 092).
  const mine = scrubDeep(recording, secrets, byKind);
  // Spec 093: each page is also read as it READS, not only as it is
  // written (a number split over three tags, a label and its value in two
  // cells, nine digits standing alone in the text, a typed value).
  let out = noSsnDeep(mine);
  if (Array.isArray(out?.frames)) {
    const frames = out.frames.map((f) => {
      if (!f || typeof f.html !== "string") return f;
      const html = scrubHtml(f.html);
      return html === f.html ? f : { ...f, html };
    });
    if (frames.some((f, i) => f !== out.frames[i])) out = { ...out, frames };
  }
  if (out !== mine) byKind.ssn = (byKind.ssn || 0) + 1;
  const replaced = Object.values(byKind).reduce((a, b) => a + b, 0);
  return { recording: { ...out, replaced }, replaced, byKind };
}

/** Does a scrubbed recording still hold anything the rule knows (the last look before it is packed)? */
export function stillHoldsSsn(recording) {
  if (holdsSsn(recording)) return true;
  return (recording?.frames || []).some((f) => typeof f?.html === "string" && scrubHtml(f.html) !== f.html);
}

/** A web address with no query, fragment or session id (where tokens and names live). */
export function bareUrl(url) {
  try {
    const u = new URL(String(url || ""));
    // An inner frame with no address of its own (about:blank, its origin
    // "null"): none, never "nullblank" (spec 055).
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return stripUrl(`${u.origin}${u.pathname}`);
  } catch {
    return "";
  }
}

/** Plain words for the preview: "first name ×2, email ×1". */
export function kindsSaid(byKind) {
  const words = {
    FULL_NAME: "full name",
    FIRST_NAME: "first name",
    MIDDLE_NAME: "middle name",
    LAST_NAME: "last name",
    EMAIL: "email",
    PHONE: "phone",
    ADDRESS: "address",
    CITY: "city",
    POSTAL_CODE: "ZIP code",
    LINK: "link",
    SALARY: "salary",
    DATE: "date",
    EMPLOYER: "employer",
    SCHOOL: "school",
    ANSWER: "saved answer",
    LETTER: "cover letter line",
    RESUME: "résumé line",
  };
  return Object.entries(byKind)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${words[k] || k.toLowerCase()} ×${n}`);
}
