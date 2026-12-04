// "Save this page for testing" (spec 053): a real application page, recorded
// so every Job Catcher fix can be proven on real markup.
//
// Two halves, both pure apart from what's passed in (unit-tested in
// test/recording.spec.js):
//
// - `snapshotHtml(doc, boxOf)` (in each frame): the page as it is rendered now
//   — what the user typed or picked written into the markup (value, checked,
//   selected), open shadow roots kept as declarative templates, boxes the page
//   hides marked `data-jec-hidden`, each box Job Catcher read marked
//   `data-jec-box`. Never a script, an event handler, a password, a file, an
//   image or a stylesheet link (a replay must never call the site).
// - `scrub(recording, secrets)` (in the background, before anything leaves the
//   browser): every value from the user's profile, answers and résumé replaced
//   by a placeholder (exact matches), then any other email address and phone
//   number. Returns how many were replaced, by kind, for the user's preview.

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
// Never recorded: code, things that load from the site, and the page's own noise.
const DROP = new Set(["script", "noscript", "link", "base", "object", "embed", "canvas", "video", "audio", "picture", "source", "track"]);
const RAW_TEXT = new Set(["style"]);
// Attributes that load something or run code.
const LOADS = new Set(["src", "srcset", "href", "action", "formaction", "poster", "data", "background", "ping", "integrity", "nonce"]);
const TOKEN_MAX = 64; // a hidden input's value longer than this is a session token, not a page detail

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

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

/** The element's attributes as recorded (live values written in). */
function attrsOf(el, tag, box) {
  const out = [];
  const type = (el.getAttribute("type") || "").toLowerCase();
  const isInput = tag === "input";
  for (const a of Array.from(el.attributes || [])) {
    const name = a.name.toLowerCase();
    if (name.startsWith("on")) continue;
    if (name.startsWith("data-jec-")) continue; // our own marks are written below
    if (LOADS.has(name)) {
      // Kept as data, so a replay can see where a frame or link pointed.
      if ((tag === "iframe" || tag === "frame") && name === "src") out.push(["data-jec-src", a.value]);
      else if (tag === "a" && name === "href") out.push(["data-jec-href", a.value]);
      else if (tag === "form" && name === "action") out.push(["data-jec-action", a.value]);
      continue;
    }
    if (isInput && (name === "value" || name === "checked")) continue; // the live ones below
    if (tag === "option" && name === "selected") continue;
    out.push([name, a.value]);
  }
  if (isInput) {
    if (type === "checkbox" || type === "radio") {
      if (el.checked) out.push(["checked", ""]);
      if (el.getAttribute("value") != null) out.push(["value", el.getAttribute("value")]);
    } else if (type !== "password" && type !== "file") {
      let v = String(el.value ?? "");
      if (type === "hidden" && v.length > TOKEN_MAX) v = "[LONG]";
      if (v) out.push(["value", v]);
    }
  }
  if (tag === "option" && el.selected) out.push(["selected", ""]);
  // The head is never drawn: only the page's body is marked.
  const hidden = tag === "head" || el.closest?.("head") ? "" : hiddenBy(el);
  if (hidden) out.push(["data-jec-hidden", hidden]);
  if (box != null) out.push(["data-jec-box", String(box)]);
  return out;
}

/**
 * The document (or a shadow root) as recorded HTML.
 * @param {Document} doc
 * @param {(el: Element) => number | null | undefined} [boxOf] the box's number in this frame's report
 * @param {(el: Element) => ShadowRoot | null} [getShadow]
 */
export function snapshotHtml(doc, boxOf = () => null, getShadow = (el) => el.shadowRoot || null) {
  const parts = [];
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
    const attrs = attrsOf(n, tag, boxOf(n));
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
    if (tag === "textarea") parts.push(esc(n.value ?? ""));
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

const CHOICE_WORDS = /^(yes|no|n\/a|none|other|male|female|true|false|mobile|cell|home|email|e-mail)$/i;

/**
 * Every personal value Job Catcher knows, as [placeholder, value] pairs,
 * longest first (a full name before its first name).
 * @param {{profile?: object, email?: string, history?: object, answers?: {answer: string}[], resumeText?: string}} copy
 */
export function secretsOf(copy) {
  const p = copy?.profile || {};
  const h = copy?.history || {};
  const pairs = [];
  const add = (label, v, min = 2) => {
    const s = String(v ?? "").trim();
    if (s.length >= min && !CHOICE_WORDS.test(s)) pairs.push([label, s]);
  };
  add("FULL_NAME", [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(" "));
  add("FULL_NAME", [p.first_name, p.last_name].filter(Boolean).join(" "));
  if (p.preferred_name && p.last_name) add("FULL_NAME", `${p.preferred_name} ${p.last_name}`);
  add("FIRST_NAME", p.first_name);
  add("FIRST_NAME", p.preferred_name);
  add("MIDDLE_NAME", p.middle_name);
  add("LAST_NAME", p.last_name);
  add("LAST_NAME", p.preferred_last_name);
  add("EMAIL", p.email);
  add("EMAIL", copy?.email);
  add("PHONE", p.phone, 7);
  add("ADDRESS", p.address_line1, 4);
  add("ADDRESS", p.address_line2, 3);
  add("CITY", p.city, 3);
  add("POSTAL_CODE", p.postal_code, 3);
  add("LINK", p.linkedin_url, 6);
  add("LINK", p.github_url, 6);
  add("LINK", p.portfolio_url, 6);
  add("SALARY", p.desired_salary, 3);
  add("DATE", p.date_of_birth, 6);
  for (const w of h.work || []) {
    add("EMPLOYER", w.company, 2);
    for (const d of [w.start, w.end, w.start_date, w.end_date]) add("DATE", d, 6);
  }
  for (const e of h.education || []) add("SCHOOL", e.school, 3);
  // A saved answer can be anything the user wrote: long ones are theirs.
  for (const a of copy?.answers || []) add("ANSWER", a?.answer, 12);
  // The résumé's own lines (their wording of their jobs, their summary).
  for (const line of String(copy?.resumeText || "").split(/\r?\n/)) add("RESUME", line, 24);
  const seen = new Set();
  return pairs
    .filter(([, v]) => {
      const k = v.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => b[1].length - a[1].length);
}

const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A pattern for one value: case-insensitive (a file name "wren-calloway.pdf"
 * is still caught), whole words where it starts or ends with a letter or digit
 * ("Wren_Calloway" too: "_" isn't one), as typed or HTML-escaped. Privacy wins
 * over the page's text: a name that is also a common word is replaced there too.
 */
function patternFor(value) {
  const forms = new Set([value, escAttr(value), esc(value)]);
  const alts = [...forms].map((f) => {
    const body = reEsc(f).replace(/\s+/g, "\\s+");
    return `${/^[A-Za-z0-9]/.test(f) ? "(?<![A-Za-z0-9])" : ""}${body}${/[A-Za-z0-9]$/.test(f) ? "(?![A-Za-z0-9])" : ""}`;
  });
  return new RegExp(alts.join("|"), "gi");
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// A phone number written with separators (a run of bare digits is too often an id).
const PHONE = /(?<![\w])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?![\w])/g;
const PLACEHOLDER = /^\[[A-Z_]+\]$/;

/** One text with every secret replaced; counts added to `counts`. */
export function scrubText(text, secrets, counts = {}) {
  let out = String(text ?? "");
  const hit = (label) => {
    counts[label] = (counts[label] || 0) + 1;
    return `[${label}]`;
  };
  for (const [label, value] of secrets) {
    // A phone also as its bare digits ("5551234567").
    out = out.replace(patternFor(value), () => hit(label));
    if (label === "PHONE") {
      const digits = value.replace(/\D/g, "");
      if (digits.length >= 7) out = out.replace(new RegExp(`(?<!\\d)${digits}(?!\\d)`, "g"), () => hit(label));
    }
  }
  out = out.replace(EMAIL, (m) => (PLACEHOLDER.test(m) ? m : hit("EMAIL")));
  out = out.replace(PHONE, () => hit("PHONE"));
  return out;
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
  const out = scrubDeep(recording, secrets, byKind);
  const replaced = Object.values(byKind).reduce((a, b) => a + b, 0);
  return { recording: { ...out, replaced }, replaced, byKind };
}

/** A web address with no query or fragment (where tokens and names live). */
export function bareUrl(url) {
  try {
    const u = new URL(String(url || ""));
    return `${u.origin}${u.pathname}`;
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
    RESUME: "résumé line",
  };
  return Object.entries(byKind)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${words[k] || k.toLowerCase()} ×${n}`);
}
