// Scan: every field on the page a person would fill, with the question it asks.
// DOM only (no chrome.* except the optional closed-shadow-root getter), so it
// runs under happy-dom in test/fill-engine.spec.js.
//
// Reaches into components that hide their insides (shadow DOM, open and — in
// the extension — closed). Frames are NOT walked: each frame runs its own copy
// of the script, and one press fills them all.
import { normalizeQuestion } from "./classify/answers.js";
import { AGREEMENT_OPTION, MARKETING } from "./classify/profileKeys.js";
import { applicantHost, isApplyUrl } from "./hosts.js";
import { isOnScreen } from "./visible.js";
import { uploadKind } from "./resolve.js";
import { KNOWN_BOX, PROMPT_BOX, dateGroups, inStandInList, isListTrigger, listHosts, pickerFormat, pickerLabel, reactDatepicker, select2Source, standIn, typedDate } from "./drivers/index.js";

// The widget drivers' shapes, where the rest of Job Catcher has always found them.
export { PROMPT_BOX, isListTrigger, standIn };

/** A shadow root, including closed ones where the extension API allows. */
export function shadowOf(el) {
  if (el.shadowRoot) return el.shadowRoot;
  try {
    return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el) || null;
  } catch {
    return null;
  }
}

/** Every element under `root`, in page order, descending into shadow roots. */
export function allElements(root, getShadow = shadowOf, out = []) {
  for (const el of root.querySelectorAll("*")) {
    out.push(el);
    const sr = getShadow(el);
    if (sr) allElements(sr, getShadow, out);
  }
  return out;
}

const clean = (s) =>
  String(s || "")
    .replace(/[ \s]+/g, " ")
    .replace(/\s*[*✱]\s*/g, " ")
    .replace(/\((required|optional)\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();

const CONTROL = "input, select, textarea, button, [role=combobox], [role=radio], [role=checkbox], [contenteditable=''], [contenteditable=true]";

// What holds a control's VALUE, never its question: a dropdown's shown
// choice (react-select's single-value, a combobox / listbox / textbox),
// something typed into (contenteditable), a button's caption, a file an
// upload card lists (Workday's: "Cover letter.pdf" is never the box's
// question, spec 037).
const VALUE_HOLDER = /single-?value|singleValue|__value-container/;
const LISTED_FILE = /file-upload-successful|file-upload-item/i;
function holdsValue(el) {
  const role = el.getAttribute?.("role") || "";
  if (/^(combobox|listbox|textbox|option)$/.test(role) || el.tagName === "BUTTON") return true;
  if (LISTED_FILE.test(el.getAttribute?.("data-automation-id") || "")) return true;
  if (el.hasAttribute?.("contenteditable") && el.getAttribute("contenteditable") !== "false") return true;
  return VALUE_HOLDER.test(el.getAttribute?.("class") || "");
}

// A box's helper and status words, never its question (0.55.1): a
// typeahead's "No location found… Loading", an upload's "Couldn't auto-read
// resume", an error line under the box. By the element's own class words.
const STATUS_CLASS = /^(dropdown-(results|no-results|loading-results)|loading|spinner|resume-upload-(failure|working|success)|error-?message|field-error|invalid-feedback|help-block)$/i;
// …and, for a group's question, its description ("Let the employer know…").
const HELP_CLASS = /^(description|help-?text|helper-?text|hint|form-text)$/i;
const ROLE_NOISE = /^(listbox|status|alert|progressbar|tooltip)$/;
// A box's value, never a question: a checkbox with no label reads "on".
const VALUE_WORD = /^(on|off|true|false|yes|no|[01])?$/i;

const CHOICE_INPUT = 'input[type="checkbox"], input[type="radio"]';

/** Is this <label> a radio's or checkbox's own (it holds one, or names one)? */
function choiceLabel(label) {
  if (label.querySelector?.(CHOICE_INPUT)) return true;
  const id = label.getAttribute?.("for");
  if (!id) return false;
  const root = label.getRootNode?.() || label.ownerDocument;
  return !!(root.getElementById?.(id) || label.ownerDocument?.getElementById?.(id))?.matches?.(CHOICE_INPUT);
}

/** `text` without `word` where it stands as whole words (never inside another word: "Now" in "Know"). */
function withoutWords(text, word) {
  const w = String(word || "").trim();
  if (!w) return text;
  const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${esc}(?=$|[^\\p{L}\\p{N}])`, "gu"), "$1 ");
}

/** Words a person doesn't read as the question: hidden, a status line, a list of suggestions. */
function noiseEl(el, help) {
  if (el.hidden || el.style?.display === "none" || el.style?.visibility === "hidden") return true;
  if (ROLE_NOISE.test(el.getAttribute?.("role") || "") || el.hasAttribute?.("aria-live")) return true;
  const words = String(el.getAttribute?.("class") || "").split(/\s+/);
  return words.some((w) => STATUS_CLASS.test(w) || (help && HELP_CLASS.test(w)));
}

/** The visible text of a node, leaving out controls and the values they
 *  hold (a select's options, a dropdown's chosen answer, typed text...),
 *  and hidden or status words. `help`: a description line is left out too. */
const SR_ONLY = /(^|\s)(sr-only|visually-?hidden|screen-?reader(-text|-only)?|show-for-sr|u-hidden-visually)(\s|$)/i;
const REQUIRED_WORD = /^\W*(this field is )?(required|mandatory)( field)?\W*$/i;
export function textOf(node, max = 1500, { help = false, choices = false } = {}) {
  let out = "";
  const walk = (n) => {
    for (const c of n.childNodes || []) {
      if (out.length > max) return; // a label is short: stop reading pages
      if (c.nodeType === 3) out += c.nodeValue + " ";
      else if (c.nodeType === 1) {
        const tag = c.tagName;
        if (/^(SCRIPT|STYLE|SELECT|OPTION|TEXTAREA|INPUT|SVG|TEMPLATE)$/.test(tag)) continue;
        if (c.getAttribute?.("aria-hidden") === "true") continue;
        if (holdsValue(c) || noiseEl(c, help)) continue;
        // (091 climb 2) A "Required" said only to screen readers beside the
        // star (Teamtailor: Phone<sup>*</sup><span class="sr-only">Required</span>)
        // is the star again, never a word of the question ("Phone Required").
        if (SR_ONLY.test(c.getAttribute?.("class") || "") && REQUIRED_WORD.test(c.textContent || "")) continue;
        // `choices`: a choice's own label (a radio's or checkbox's), left out whole.
        if (choices && tag === "LABEL" && choiceLabel(c)) continue;
        walk(c);
      }
    }
  };
  walk(node);
  return clean(out);
}

/** The text of the elements `ids` name — leaving out the control itself and
 *  what shows its value (MUI's Select names its own chosen-value element). */
function byIds(root, ids, self = null) {
  return clean(
    String(ids || "")
      .split(/\s+/)
      .map((id) => (id && (root.getElementById?.(id) || root.ownerDocument?.getElementById?.(id))) || null)
      .filter((n) => n && n !== self && !n.contains?.(self) && !self?.contains?.(n) && !holdsValue(n))
      .map(textOf)
      .join(" "),
  );
}

const esc = (s) => (globalThis.CSS?.escape ? globalThis.CSS.escape(s) : String(s).replace(/"/g, '\\"'));

/**
 * The question a control asks, as a person reads it: its label, aria label,
 * fieldset legend, the nearest text above it, then its placeholder.
 */
export function questionFor(el) {
  const root = el.getRootNode?.() || el.ownerDocument;
  if (el.id) {
    const label = root.querySelector?.(`label[for="${esc(el.id)}"]`);
    const t = label && textOf(label);
    // A label that names the whole group the box is in (Oracle's "Phone
    // Number" over its Country code + number pair, spec 044): the box's own
    // name says which part it is.
    if (t && label.id && el.closest?.(`[aria-labelledby~="${esc(label.id)}"]`)) {
      const own = byIds(root, el.getAttribute?.("aria-labelledby"), el) || clean(el.getAttribute?.("aria-label"));
      if (own) return own;
    }
    if (t) return t;
  }
  const wrap = el.closest?.("label");
  if (wrap) {
    const t = textOf(wrap);
    if (t) return t;
  }
  const lb = el.getAttribute?.("aria-labelledby");
  if (lb) {
    const t = byIds(root, lb, el);
    if (t) return t;
  }
  const al = clean(el.getAttribute?.("aria-label"));
  if (al && !/^(select|choose|open|toggle|clear)\b/i.test(al)) return al;
  // A floating label drawn right after its box: "<div><input><label>Email</label></div>"
  // (the box first in its wrapper, so a flat "label, input, label, input" list
  // never hands a box the NEXT field's label; an error or hint line never counts).
  const after = el.nextElementSibling;
  const cls = after?.getAttribute?.("class") || "";
  if (
    (after?.tagName === "LABEL" || /(^|[\s_-])(floating-?)?label\b/i.test(cls)) &&
    !/error|invalid|hint|help|count|message|feedback/i.test(cls) &&
    after?.getAttribute?.("role") !== "alert" &&
    !el.previousElementSibling &&
    (!after.htmlFor || after.htmlFor === el.id) &&
    !after.querySelector(CONTROL) &&
    !["radio", "checkbox"].includes(el.type)
  ) {
    const t = textOf(after);
    if (t) return t;
  }
  // Text right beside the control wins; text found further up (a page heading)
  // only when the control has no placeholder of its own.
  const placeholder = clean(el.getAttribute?.("placeholder"));
  const near = nearbyText(el, 4, true);
  if (!/[\p{L}\p{N}]/u.test(near.text)) near.text = ""; // ":" or "*" alone is no label
  if (near.text && (near.depth <= 1 || !placeholder)) return near.text;
  // Nothing beside it: a label in the wrapper that holds only this box
  // (Pinpoint's react-select "Country", its label beside the whole list, 085 E).
  return placeholder || near.text || clean(el.getAttribute?.("title")) || nearLabel(el) || blockQuestion(el);
}

/**
 * What a box's own HTML says about it. Spec 093: ALL of it, so a box that
 * only its name, its aria-label, its title, its test id, its placeholder's
 * drawing or its fieldset's legend calls a Social Security box is private
 * (classify/secrets.js secretField reads these).
 */
export function elementHints(el) {
  const attr = (n) => el.getAttribute?.(n) || "";
  let legend = "";
  try {
    const set = el.closest?.("fieldset");
    const first = set && [...set.children].find((c) => c.tagName === "LEGEND");
    legend = first ? clean(first.textContent).slice(0, 160) : "";
  } catch {
    legend = "";
  }
  return {
    autocomplete: attr("autocomplete"),
    type: attr("type").toLowerCase(),
    name: attr("name"),
    id: el.id || "",
    placeholder: attr("placeholder"),
    accept: attr("accept"),
    maxLength: Number(attr("maxlength")) || 0,
    // A short number box under "Enter the code" is a code box (spec 055).
    inputMode: attr("inputmode"),
    ariaLabel: attr("aria-label"),
    title: attr("title"),
    testId: attr("data-testid") || attr("data-test-id") || attr("data-automation-id") || attr("data-qa"),
    className: typeof el.className === "string" ? el.className.slice(0, 200) : "",
    pattern: attr("pattern"),
    legend,
  };
}

/**
 * The title of the box's OWN group (spec 020 review): its fieldset's legend, a
 * role=group/region's name (Workday's panels), or the nearest heading inside
 * the same form before it — never a heading outside the form (a job
 * description's "Preferred Qualifications" above an application).
 */
export function groupTitle(el) {
  const root = el.getRootNode?.() || el.ownerDocument;
  for (let n = el.parentElement; n; n = n.parentElement) {
    if (n.tagName === "FIELDSET") {
      const legend = [...n.children].find((c) => c.tagName === "LEGEND");
      if (legend && clean(legend.textContent)) return clean(legend.textContent).slice(0, 120);
    }
    const role = n.getAttribute?.("role");
    if (role === "group" || role === "region") {
      const named = clean(n.getAttribute("aria-label")) || (n.getAttribute("aria-labelledby") ? byIds(root, n.getAttribute("aria-labelledby"), el) : "");
      if (named) return named.slice(0, 120);
    }
    if (n.tagName === "FORM") break;
  }
  const form = el.closest?.("form");
  if (!form) return "";
  const before = [...form.querySelectorAll("h1, h2, h3, h4, h5, h6, [role=heading]")].filter(
    (h) => h.compareDocumentPosition(el) & 4, // the box comes after the heading
  );
  return before.length ? clean(before[before.length - 1].textContent).slice(0, 120) : "";
}

/**
 * Does the control have a name of its own — a label, aria name, placeholder,
 * or text right beside it — rather than a page heading further up? Only such
 * a question is learned for every site (spec 020): "Quick apply" over an
 * unlabelled box is no question.
 */
export function hasOwnQuestion(el) {
  const root = el.getRootNode?.() || el.ownerDocument;
  if (el.id && root.querySelector?.(`label[for="${esc(el.id)}"]`)) return true;
  if (el.closest?.("label") || el.getAttribute?.("aria-labelledby") || clean(el.getAttribute?.("aria-label"))) return true;
  if (clean(el.getAttribute?.("placeholder"))) return true;
  const near = nearbyText(el, 4, true);
  if (!near.text || !/[\p{L}\p{N}]/u.test(near.text) || near.depth > 1) return false;
  // A page or section heading, or the page's own title, isn't the box's question.
  const text = clean(near.text);
  if (text === clean(el.ownerDocument?.title)) return false;
  const headings = root.querySelectorAll?.("h1, h2, h3, h4, h5, h6, [role=heading], legend") || [];
  return ![...headings].some((h) => clean(h.textContent) === text);
}

/** The closest text above a control: a sibling heading/div before it. */
export function nearbyText(el, maxDepth = 4, withDepth = false) {
  const out = (text, depth) => (withDepth ? { text, depth } : text);
  let node = el;
  for (let depth = 0; node && depth < maxDepth; depth++, node = node.parentElement) {
    for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (holdsValue(sib)) continue; // a dropdown's shown choice: not the question
      if (sib.matches?.(CONTROL) || sib.querySelector?.(CONTROL)) return out("", depth);
      const t = textOf(sib);
      if (t) return out(t.length <= 300 ? t : "", depth);
    }
    const legend = node.tagName === "FIELDSET" && node.querySelector(":scope > legend");
    if (legend) return out(textOf(legend), depth);
  }
  return out("", maxDepth);
}

/**
 * The legend of a fieldset around the list's own (legend-less) fieldset
 * (spec 057: Workday's "If hired, do you intend to (select all that apply):"
 * sits on the outer fieldset, its CheckboxGroup fieldset inside has none) —
 * only while that fieldset holds no box but these choices. "" when none.
 * @param {Element[]} members
 */
function outerLegend(members) {
  const mine = new Set(members);
  for (let fs = members[0]?.closest?.("fieldset"); fs; fs = fs.parentElement?.closest?.("fieldset")) {
    const others = [...fs.querySelectorAll("input:not([type=hidden]), select, textarea, [role=combobox]")].some((el) => !mine.has(el));
    if (others) return "";
    const legend = [...fs.children].find((c) => c.tagName === "LEGEND");
    if (legend && textOf(legend)) return textOf(legend);
  }
  return "";
}

/**
 * A label of the group's own, above its choices inside its fieldset and
 * naming no box (080 B5: Ashby's "Interview Recording Consent", a <label
 * for> an id no box has, followed by a long note that made the question
 * read as "Unlabelled field"). Only while that fieldset holds no other
 * box. "" when none.
 */
function groupTitleLabel(members) {
  const fs = members[0].closest?.("fieldset");
  if (!fs || !members.every((m) => fs.contains(m))) return "";
  // Only a fieldset holding no box but these choices (outerLegend's rule): in
  // one holding two questions, the first title is never the second's (080
  // review: sponsorship's title read for work authorization).
  const mine = new Set(members);
  if ([...fs.querySelectorAll("input:not([type=hidden]), select, textarea, [role=combobox]")].some((el) => !mine.has(el))) return "";
  const root = fs.getRootNode?.() || fs.ownerDocument;
  for (const l of fs.querySelectorAll("label")) {
    // Above the first choice only, never a choice's own (around it or for it).
    if (!(l.compareDocumentPosition(members[0]) & 4)) break;
    const forId = l.getAttribute("for");
    if (forId ? root.getElementById?.(forId) : l.querySelector("input, select, textarea, button")) continue;
    const t = textOf(l);
    if (t.length >= 4 && t.length <= 300) return t;
  }
  return "";
}

/** The question for a group of choices (radios, checkboxes, buttons). */
const ICIMS_SELF_ID = { veteran: "Veteran status", disability: "Disability status", gender: "Gender", race: "Race", ethnicity: "Ethnicity" };

/**
 * A fieldset that is a section of the form, not this group's own box: it
 * holds another question's choices or more than a couple of other boxes
 * (085 E: Pinpoint's "3. Questions" fieldset around every Yes/No question,
 * whose legend named all eight). A fieldset holding this group and a box
 * beside it ("Custom" pronouns) is still the group's.
 */
function sectionFieldset(fs, members) {
  const mine = new Set(members);
  const name = members[0].getAttribute?.("name") || "";
  let others = 0;
  for (const el of fs.querySelectorAll("input:not([type=hidden]), select, textarea, [role=combobox]")) {
    if (mine.has(el)) continue;
    const t = (el.getAttribute("type") || "").toLowerCase();
    if ((t === "radio" || t === "checkbox") && (el.getAttribute("name") || "") !== name) return true;
    if (++others > 2) return true;
  }
  return false;
}

function groupQuestion(members, optionLabels) {
  const first = members[0];
  const fs = first.closest?.("fieldset");
  const legend = fs?.querySelector?.("legend");
  const legendText = legend ? textOf(legend) : "";
  // A section's legend over many questions is this group's only when nothing closer names it.
  const section = !!legendText && sectionFieldset(fs, members);
  if (legendText && !section) return legendText;
  const own = groupQuestionNear(members, optionLabels);
  return own || legendText;
}

/** A site's notice, not a question (089): "This job has application limits…", with no "?". */
const NOTICE = /\bapplication limits?\b/i;
export function isNotice(text) {
  const t = String(text || "");
  return NOTICE.test(t) && !t.includes("?");
}

// A help line by its class ("…question-description", "help-text", "field-hint").
const HELP_LINE = /(^|[\s_-])(description|help-?text|helper-?text|hint|instructions?)([\s_-]|$)/i;

/**
 * The words just above a group of choices (091). A help line under the
 * question ("*if open to relocation in order to accommodate, please select
 * Yes.", Ashby's description between the question and its Yes / No) is not
 * the question: the label above it is. Read as the question, that line made
 * "Are you able to work from our HQ 3 days per week?" a relocation question,
 * and it was answered "No". A help line with no question above it is still
 * all the group has.
 */
function questionAbove(box) {
  let help = "";
  for (let sib = box.previousElementSibling; sib; sib = sib.previousElementSibling) {
    if (holdsValue(sib)) continue;
    if (sib.matches?.(CONTROL) || sib.querySelector?.(CONTROL)) return help;
    const t = textOf(sib);
    if (!t) continue;
    if (!help && HELP_LINE.test(sib.getAttribute?.("class") || "")) {
      help = t.length <= 300 ? t : "";
      continue;
    }
    return t.length <= 300 ? t : help;
  }
  if (help) return help;
  const legend = box.tagName === "FIELDSET" && box.querySelector(":scope > legend");
  return legend ? textOf(legend) : "";
}

function groupQuestionNear(members, optionLabels) {
  const first = members[0];
  const outer = outerLegend(members);
  if (outer) return outer;
  const group = first.closest?.("[role=radiogroup], [role=group]");
  if (group) {
    const root = group.getRootNode?.() || group.ownerDocument;
    const t = clean(group.getAttribute("aria-label")) || byIds(root, group.getAttribute("aria-labelledby"));
    if (t) return t;
  }
  // iCIMS' self-identification groups (074 A4): named by their field only
  // ("icims_f_Veteran"), the question lost in a long notice above them.
  const icims = ICIMS_SELF_ID[/^icims_f_([a-z]+)$/i.exec(first.getAttribute?.("name") || "")?.[1]?.toLowerCase()];
  if (icims) return icims;
  const titled = groupTitleLabel(members);
  if (titled) return titled;
  // A list held by one hidden answer (JazzHR, 087 T503): the label naming it.
  const hiddenNamed = members[0].type === "checkbox" && hiddenAnswerBox(members[0]) ? hiddenAnswerLabel(members[0]) : "";
  if (hiddenNamed) return hiddenNamed;
  // The smallest box around every option, then upward: its own text minus the
  // option labels, or the text just above it.
  let box = first.parentElement;
  while (box && !members.every((m) => box.contains(m))) box = box.parentElement;
  for (let hop = 0; box && hop < 4; hop++, box = box.parentElement) {
    const above = questionAbove(box);
    if (above) return above;
    // Every choice's own label is left out whole (Lever's "Custom" pronoun
    // box beside the list too); an option of this group named some other way
    // is taken out as whole words only — never part of the question's words.
    let t = textOf(box, 1500, { help: true, choices: true });
    members.forEach((m, i) => {
      const own = m.closest?.("label") || (m.id && box.querySelector?.(`label[for="${esc(m.id)}"]`));
      if (!own) t = withoutWords(t, optionLabels[i]);
    });
    t = clean(t);
    if (t.length >= 4 && t.length <= 300) return t;
  }
  return "";
}

// On screen for a person, by rendering only (spec 017): never by aria-hidden
// or inert on an ancestor, which pop-up libraries set on the pop-up itself.
const isVisible = isOnScreen;

/** Radios and checkboxes are often drawn by a label while the input is hidden. */
function choiceVisible(el, visible) {
  if (visible(el)) return true;
  const label = el.closest("label") || (el.id && el.getRootNode().querySelector?.(`label[for="${esc(el.id)}"]`));
  return !!label && visible(label);
}

let nextId = 1;
const ids = new WeakMap();
/** A stable id per control, kept across scans (so Fix/Undo find it again). */
export function fieldId(el) {
  if (!ids.has(el)) ids.set(el, `f${nextId++}`);
  return ids.get(el);
}

// A question's own box: Workday's formField wrapper, a fieldset, a group.
const CHOICE_BOX = '[data-automation-id*="formField"], fieldset, [role=group]';
const TYPED_BOX = 'input:not([type=checkbox]):not([type=hidden]):not([type=submit]):not([type=button]), select, textarea, [role=combobox]';

/**
 * Is this box's "question" only the heading of the row or section it sits in
 * ("Work Experience 1", 081 A)? A group (fieldset, role=group) titled with
 * those exact words that also holds two or more other boxes to type in is a
 * row, not a question: the panel's "This box" card never asks it.
 */
export function rowHeadingOnly(field) {
  const q = clean(field?.question);
  const el = field?.el;
  if (!q || !el?.parentElement) return false;
  const own = new Set([el, ...(field.options || []).map((o) => o.el)]);
  for (let n = el.parentElement; n; n = n.parentElement) {
    if (!n.matches?.("fieldset, [role=group]")) continue;
    const legend = n.tagName === "FIELDSET" ? [...n.children].find((c) => c.tagName === "LEGEND") : null;
    const root = n.getRootNode?.() || n.ownerDocument;
    const title = clean(legend?.textContent || n.getAttribute("aria-label") || (n.getAttribute("aria-labelledby") ? byIds(root, n.getAttribute("aria-labelledby"), el) : ""));
    if (title !== q) continue;
    return [...n.querySelectorAll(TYPED_BOX)].filter((c) => !own.has(c)).length >= 2;
  }
  return false;
}

/**
 * Checkboxes that share a name only because each row of a repeated section
 * draws the same one (Workday's "I currently work here" in every Work
 * Experience row, 081 A): one lone box per row — never one list asked by the
 * first row's heading ("Work Experience 1") and spanning every row. Split
 * only when each sits in a row (group, fieldset) of its own that also holds
 * a box to type in.
 */
function splitRows(groups) {
  const out = [];
  for (const g of groups) {
    const rows = g.type === "checkbox" && g.members.length > 1 ? g.members.map((m) => m.closest?.("fieldset, [role=group]")) : null;
    if (rows?.every((r, i) => r && rows.indexOf(r) === i && r.querySelector(TYPED_BOX))) for (const m of g.members) out.push({ ...g, members: [m] });
    else out.push(g);
  }
  return out;
}

/**
 * The box a nameless checkbox shares with the other choices of its question
 * (spec 034): its closest question box, when that box holds two or more
 * checkboxes, nothing to type in, and a question of its own (a legend, a
 * group name, or a label for the box). Null for a checkbox on its own.
 *
 * Never a list with an agreement among its boxes (spec 034 review): each box
 * stays on its own, so the agreement is guarded by its own words. A list
 * with a self-ID answer among its boxes ("Yes, I have a disability") IS one
 * list, so the whole question is the user's (guardReason reads every option).
 */
function choiceBox(el) {
  const box = el.closest?.(CHOICE_BOX);
  const boxes = box ? [...box.querySelectorAll('input[type="checkbox"]')] : [];
  if (boxes.length < 2) return null;
  if (box.querySelector(TYPED_BOX)) return null;
  if (boxes.some((b) => AGREEMENT_OPTION.test(labelForOption(b)))) return null;
  const root = box.getRootNode?.() || box.ownerDocument;
  const legend = box.tagName === "FIELDSET" ? box.querySelector(":scope > legend") : box.querySelector("legend");
  const named =
    (legend && textOf(legend)) ||
    clean(box.getAttribute("aria-label")) ||
    (box.getAttribute("aria-labelledby") ? byIds(root, box.getAttribute("aria-labelledby")) : "") ||
    // Workday: "<label>Question</label>" (not any checkbox's own label) as the box's first text.
    [...box.querySelectorAll("label, [data-automation-id*=label], [data-automation-id*=Label]")].some(
      (l) => !l.querySelector('input[type="checkbox"]') && !(l.htmlFor && box.querySelector(`#${esc(l.htmlFor)}[type="checkbox"]`)) && textOf(l),
    ) ||
    // Its question on the fieldset around it ("…(select all that apply):", spec 057).
    !!outerLegend(boxes);
  return named ? box : null;
}

// A help line's class or id ("help-text", "field-hint", "description", "instructions").
const HELP_NAME = /help|hint|descri|instruction|note|assist/i;
const TYPED_CONTROL = 'input:not([type=hidden]):not([type=radio]):not([type=checkbox]), select, textarea, [role=combobox]';

/**
 * The instructions tied to a box (spec 057 review: "If you are on OPT or will
 * need H-1B sponsorship, select No."): what aria-describedby names, else a
 * help line in the part of the page that holds this box (or this list) alone.
 */
export function helpText(el) {
  const root = el.getRootNode?.() || el.ownerDocument;
  const ids = el.getAttribute?.("aria-describedby");
  const described = ids ? byIds(root, ids) : "";
  if (described) return described.slice(0, 500);
  const name = el.getAttribute?.("name") || "";
  let box = el.parentElement;
  for (let depth = 0; box && depth < 4; depth++, box = box.parentElement) {
    // Never past the box's own part of the page: another box or another list.
    if ([...box.querySelectorAll(TYPED_CONTROL)].some((x) => x !== el)) break;
    if ([...box.querySelectorAll('input[type="radio"], input[type="checkbox"]')].some((x) => x !== el && (x.getAttribute("name") || "") !== name)) break;
    const lines = [...box.querySelectorAll("*")].filter((n) => HELP_NAME.test(`${n.getAttribute("class") || ""} ${n.id || ""}`) && !n.querySelector(CHOICE_INPUT) && !n.matches(CHOICE_INPUT)).map((n) => textOf(n)).filter(Boolean);
    if (lines.length) return clean(lines.join(" ")).slice(0, 500);
  }
  return "";
}

/** Does the page say the box must be answered (required, aria-required, a "*" by its label)? */
export function isRequired(el) {
  if (el.required || el.getAttribute?.("aria-required") === "true") return true;
  const root = el.getRootNode?.() || el.ownerDocument;
  const label = (el.id && root.querySelector?.(`label[for="${esc(el.id)}"]`)) || el.closest?.("label");
  if (!label) return false;
  // Ant Design draws its "*" from the label's class (Dayforce, spec 041).
  return /[*✱]|\(required\)/i.test(label.textContent || "") || label.classList?.contains("ant-form-item-required");
}

const REQUIRED_MARK = /[*✱]|\(required\)/i;

/**
 * Does the page say a group of choices must be answered (069 C)? Any choice
 * marked required, or the group's own box (a fieldset, a radiogroup holding
 * only these choices) marked aria-required, or a "*" / "(required)" in its
 * legend or in what names it (aria-labelledby). Never a box around other
 * questions too: a section's "*" isn't this question's.
 */
export function groupRequired(members) {
  if (members.some(isRequired)) return true;
  const first = members[0];
  const own = (box) => !!box && [...box.querySelectorAll("input:not([type=hidden]), select, textarea")].every((x) => members.includes(x));
  for (const box of [first.closest?.("[role=radiogroup], [role=group]"), first.closest?.("fieldset")]) {
    if (!own(box)) continue;
    if (box.getAttribute("aria-required") === "true") return true;
    const legend = box.tagName === "FIELDSET" ? [...box.children].find((c) => c.tagName === "LEGEND") : null;
    if (legend && REQUIRED_MARK.test(legend.textContent || "")) return true;
    const root = box.getRootNode?.() || box.ownerDocument;
    const named = String(box.getAttribute("aria-labelledby") || "")
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => root.getElementById?.(id)?.textContent || "")
      .join(" ");
    if (REQUIRED_MARK.test(named)) return true;
  }
  return false;
}

/**
 * A dropdown's own search box (Ant Design's Select, spec 041), asking a
 * question of the form: in a form item, or in a form with its own label.
 * Never a site's search ("Search jobs", "City, state, or zip"), an Ant
 * AutoComplete (a typeahead, not a list of choices), or a header's picker.
 */
function searchDropdown(el) {
  if (el.getAttribute("role") !== "combobox" || el.closest?.("[role=search], header, nav, .ant-select-auto-complete")) return false;
  if (!el.closest?.(".ant-select, .rc-select")) return false;
  if (el.closest(".ant-form-item")) return true;
  const root = el.getRootNode?.() || el.ownerDocument;
  return !!el.closest("form") && !!el.id && !!root.querySelector?.(`label[for="${esc(el.id)}"]`);
}

/** Is a choice's name only its own label ("LinkedIn" named "LinkedIn")? */
function nameIsLabel(el, name) {
  const fold = (t) => String(t || "").replace(/\s+/g, " ").trim().toLowerCase();
  return !!fold(name) && fold(name) === fold(labelForOption(el));
}

function labelForOption(el) {
  return textOf(el.closest?.("label") || el) || questionFor(el) || clean(el.value);
}

// ---- A group's choices with no <label> of their own (spec 052) -------------
// "<p>Question?</p><input type=radio> Yes <input type=radio> No": each choice's
// words sit beside it. Taking "the text above" (questionFor) handed the No
// button the word "Yes" (SuccessFactors answered eligibility "No"). A choice
// is named by the words right after it (the usual way) or right before it —
// and when that can't be told, by nothing: a blank is never a wrong answer.

const INLINE = /^(SPAN|B|I|EM|STRONG|SMALL|FONT|U|ABBR|SUP|SUB|MARK|A|LABEL)$/;

/** A choice's own name: a <label> around it or for it, its aria name. */
function ownChoiceLabel(el) {
  const wrap = el.closest?.("label");
  const wrapped = wrap && textOf(wrap);
  if (wrapped) return wrapped;
  const root = el.getRootNode?.() || el.ownerDocument;
  if (el.id) {
    const label = root.querySelector?.(`label[for="${esc(el.id)}"]`);
    const t = label && textOf(label);
    if (t) return t;
  }
  const lb = el.getAttribute?.("aria-labelledby");
  const named = lb ? byIds(root, lb, el) : "";
  return named || clean(el.getAttribute?.("aria-label")) || drawnChoiceName(el, root);
}

/**
 * The name of the drawn choice a hidden radio or checkbox sits in (087 T503:
 * Rippling draws each choice as role=radio, named by aria-labelledby, with
 * its real input inside out of sight; the choices read as their values,
 * "true" / "false", and the question as the choices' own words). Only a
 * drawn choice holding this one input.
 */
function drawnChoiceName(el, root) {
  const drawn = el.closest?.('[role="radio"], [role="checkbox"], [role="option"], [role="menuitemradio"]');
  if (!drawn || drawn === el || drawn.querySelectorAll("input").length !== 1) return "";
  return byIds(root, drawn.getAttribute("aria-labelledby"), el) || clean(drawn.getAttribute("aria-label"));
}

/**
 * The words beside `node` on one side (`dir` 1: after, -1: before), up to the
 * next control. `inline`: only words on the same line (text, inline tags) —
 * a block (a paragraph holding the question) ends it.
 */
function besideWords(node, dir, inline) {
  let out = "";
  for (let n = dir > 0 ? node.nextSibling : node.previousSibling; n; n = dir > 0 ? n.nextSibling : n.previousSibling) {
    if (n.nodeType === 1) {
      if (n.matches?.(CONTROL) || n.querySelector?.(CONTROL)) break;
      if (n.tagName === "BR" || ((inline || clean(out)) && !INLINE.test(n.tagName))) {
        if (clean(out) || inline) break;
        continue;
      }
    }
    const t = n.nodeType === 3 ? n.nodeValue : n.nodeType === 1 ? textOf(n) : "";
    out = dir > 0 ? `${out} ${t}` : `${t} ${out}`;
  }
  return clean(out);
}

/** besideWords from the choice, or from a wrapper that holds only it (two levels up at most). */
function besideChoice(el, dir, inline) {
  let node = el;
  for (let hop = 0; node && hop < 3; hop++) {
    const t = besideWords(node, dir, inline);
    if (t) return t.length <= 120 ? t : "";
    const up = node.parentElement;
    if (!up || up.querySelectorAll(CONTROL).length !== 1) return "";
    node = up;
  }
  return "";
}

/**
 * Every choice's label in a group of radios or checkboxes: its own label, else
 * the words beside it — after each one, or before each one, never a mix, and
 * none at all when the page doesn't make it plain.
 */
export function groupChoiceLabels(members) {
  const own = members.map(ownChoiceLabel);
  if (own.every(Boolean)) return own;
  const last = members.length - 1;
  // The words at the ends count only on the same line: the question above the
  // first choice is never its label, nor the next question after the last.
  const after = members.map((m, i) => besideChoice(m, 1, i === last));
  const before = members.map((m, i) => besideChoice(m, -1, i === 0));
  const full = (side) => members.every((_, i) => own[i] || side[i]);
  const pick = full(after) && !full(before) ? after : full(before) && !full(after) ? before : null;
  // A value that is a word ("Yes"), never a code ("1", "on").
  const word = (el) => (/^[\p{L}][\p{L} '-]{1,40}$/u.test(String(el.value || "").trim()) && !/^(on|off)$/i.test(el.value.trim()) ? clean(el.value) : "");
  return members.map((m, i) => own[i] || (pick ? pick[i] : "") || word(m));
}

/**
 * @typedef {object} Field
 * @property {string} id
 * @property {"text"|"textarea"|"editable"|"select"|"combobox"|"radio"|"checkbox"|"checkbox_list"|"buttons"|"date"|"month"|"file"} kind
 * @property {Element} el         the control (for groups: the first option)
 * @property {Array<{el: Element, label: string, value?: string}>} [options]
 * @property {string} question
 * @property {string} key         normalizeQuestion(question)
 * @property {object} hints       autocomplete, type, name, id, placeholder, accept, maxLength
 * @property {Element} mark       what to outline
 */

// A drop zone or upload card, by its class or data-automation-id, any case
// (Workday's "attachments-FileUpload" and "file-upload-drop-zone"; spec 029).
// (Never a dropdown.)
const ZONE_NAME = /drop(?![\s_-]?down)|upload/i;
const DROP_NAME = /drop(?![\s_-]?down)/i;
const namedBy = (n, re) => re.test(n.getAttribute?.("data-automation-id") || "") || re.test(n.getAttribute?.("class") || "");
const isZone = (n) => n.tagName === "LABEL" || namedBy(n, ZONE_NAME);
const isDropZone = (n) => namedBy(n, DROP_NAME);
// A component that draws the drop zone itself (SmartRecruiters' spl-dropzone, 089).
const hostZone = (n) => !!n.tagName?.includes("-") && !!shadowOf(n) && ZONE_NAME.test(n.tagName);
// Workable's résumé box (069 C) says only "Import resume from" (Dropbox,
// Google Drive) and "or drag and drop here", its file input hidden inside.
const UPLOAD_WORDS =
  /\b(select|choose|browse|upload|attach|add) (a |your )?files?\b|\bupload\b|\bbrowse\b|\battach\b|drop (a |your )?files? here|\bdrag (and|&|n) drop\b|\bimport (your |a )?(r[ée]sum[ée]|cv)\b/i;

/**
 * The visible box a file input hides behind (spec 026, 029): a drop zone or
 * label around it, else the nearest container (up to 4 levels up) holding a
 * drop zone or a visible "Select files" / "Upload" button, never one shared
 * with another upload. Workday's hidden input may sit inside its drop zone or
 * beside it in the upload card: either way the drop zone is the box.
 */
export function uploadZone(el, visible = isVisible) {
  // Out of a component's shadow root to its host (089: SmartRecruiters draws
  // each box inside its own drop-zone component, the input hidden in it).
  const up = (n) => n.parentElement || n.parentNode?.host || null;
  const inShadow = !!el.getRootNode && el.getRootNode() !== el.ownerDocument;
  const files = (n) => {
    if (!inShadow) return n.querySelectorAll("input[type=file]").length;
    const all = allElements(n);
    const own = shadowOf(n);
    if (own) allElements(own, shadowOf, all);
    return all.filter((x) => x.matches?.("input[type=file]")).length;
  };
  let node = up(el);
  for (let depth = 0; node && depth < 4; depth++, node = up(node)) {
    if (files(node) > 1) break;
    if (isZone(node) || hostZone(node)) {
      // An upload card around the input: its own drop zone is the box.
      const drop = isDropZone(node) ? node : [...node.querySelectorAll("*")].find(isDropZone);
      return drop || node;
    }
    const drop = [...node.querySelectorAll("*")].find((n) => isDropZone(n) && visible(n));
    if (drop) return drop;
    const button = [...node.querySelectorAll("button, [role=button], a")].find(
      (b) => visible(b) && UPLOAD_WORDS.test(textOf(b) || b.getAttribute("aria-label") || ""),
    );
    if (button) return node;
  }
  return null;
}

/**
 * A hidden file box's own label, when it shows (089: an "Upload CV" label
 * for a hidden input). It makes the box count and is where it is marked,
 * but it is never the drop zone: the file still goes into the input itself.
 */
export function uploadLabel(el, visible = isVisible) {
  const id = el.id;
  const root = el.getRootNode?.();
  const label = id && root?.querySelector ? root.querySelector(`label[for="${esc(id)}"]`) : null;
  return label && visible(label) ? label : null;
}

const SWITCH_WORDS = /\b(select|choose|upload|attach)\b.*\b(files?|r[ée]sum[ée]|cv)\b/i;
const NOT_SWITCH = /indeed|linked\s?in|seek|import|profile data|do not|don't|later|without/i;

/**
 * The choice that switches a disabled upload box on (Taleo's "Select the
 * resume file to upload" radio, spec 044): a radio near the box, named for
 * uploading a file — never an import from another site, never "don't upload".
 */
export function uploadSwitch(input) {
  let node = input.parentElement;
  for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
    if (node.querySelectorAll("input[type=file]").length > 1) break;
    const radios = [...node.querySelectorAll('input[type="radio"]')].filter((r) => !r.disabled);
    const named = radios.filter((r) => {
      const t = [labelForOption(r), r.getAttribute("title") || ""].join(" ");
      return SWITCH_WORDS.test(t) && !NOT_SWITCH.test(t);
    });
    if (named.length === 1) return named[0];
    if (radios.length) break;
  }
  return null;
}

/**
 * Jobvite's own "Select ▾" / "Add Cover Letter" button for a file box (053):
 * Jobvite keeps each button's box in a hidden "Attachment Options" pop-up at
 * the end of the page, one pop-up per button, in the buttons' order. The
 * button (`attachment-label="Resume"`) says what the box is for, and shows
 * where it is. Null anywhere else, or when the pop-ups and buttons don't pair
 * up one to one (never a guess).
 */
export function jobviteButton(input) {
  const pop = input.closest?.(".jv-add-attachment[role=dialog]");
  if (!pop) return null;
  const doc = input.ownerDocument;
  const pops = [...doc.querySelectorAll(".jv-add-attachment[role=dialog]")].filter((p) => p.querySelectorAll("input[type=file]").length === 1);
  const buttons = [...doc.querySelectorAll("button[jv-add-attachment]")];
  const at = pops.indexOf(pop);
  if (at < 0 || pops.length !== buttons.length) return null;
  return buttons[at];
}

const REVEAL_WORDS = /^\s*(attach|upload)\b.*\b(r[ée]sum[ée]|cv|files?)\b/i;
const NOT_REVEAL = /paste|indeed|linked\s?in|dropbox|google|drive|one\s?drive|import|profile/i;

/**
 * The page's own "Attach resume" link that shows a hidden upload box (JazzHR
 * keeps its box in a display:none wrapper until it's pressed, 053): a link
 * that only switches the page (href "#"), in the box's own part of the page,
 * named for attaching a file — never a paste, an import from another site or
 * a button that opens the file picker. Null when the box shows by itself, or
 * the user already chose to paste the résumé there.
 */
export function uploadReveal(input, zone, visible = isVisible) {
  if (!zone || visible(input)) return null;
  if ([...zone.querySelectorAll("textarea")].some((t) => visible(t) && t.value.trim())) return null;
  const links = [...zone.querySelectorAll("a")].filter((a) => {
    const href = (a.getAttribute("href") || "").trim();
    if (!(href === "#" || /^javascript:/i.test(href)) || !visible(a) || a.querySelector("input")) return false;
    const t = textOf(a) || a.getAttribute("aria-label") || "";
    return REVEAL_WORDS.test(t) && !NOT_REVEAL.test(t);
  });
  return links.length === 1 ? links[0] : null;
}

/**
 * The text around an upload box that says what it's for, from the smallest
 * part of the page (up to 8 levels up) that holds this upload alone and has
 * words in it: Workday puts "Resume/CV" in the section heading above its
 * "Upload a file (5MB max)" label (spec 029).
 */
const DOC_WORDS = /r[ée]sum[ée]|\bcv\b|curriculum|cover[\s_-]*letter|transcript|portfolio|writing[\s_-]*sample|certific/i;
export function uploadArea(el, getShadow = shadowOf) {
  // Out of a component's shadow root to the part of the page that holds it
  // (SmartRecruiters draws each box inside its own drop-zone component, under
  // a "Resume" title outside it, spec 054).
  const up = (n) => n.parentElement || n.parentNode?.host || null;
  let node = up(el);
  for (let depth = 0; node && depth < 8; depth++, node = up(node)) {
    if (allElements(node, getShadow).filter((x) => x.matches("input[type=file]")).length > 1) break;
    const t = textOf(node, 600);
    if (DOC_WORDS.test(t)) return t.slice(0, 600);
  }
  return "";
}

// A dropdown a web component draws inside its own shadow root (spec 060 D,
// drivers/shadowList.js): the question is on the component itself — or on
// the component around it — never inside.
const listParts = new WeakSet(); // a drawn list's own boxes (its filter): never a question

/** What a shadow-root list asks: its component's label, as a person reads it. */
function listQuestion(el) {
  const hosts = listHosts(el);
  for (const host of hosts) {
    const root = host.getRootNode();
    const label = host.id ? root.querySelector?.(`label[for="${esc(host.id)}"]`) : null;
    const slotted = [...host.children].find((c) => /label/i.test(c.getAttribute("slot") || ""));
    const named =
      (label && textOf(label)) ||
      byIds(root, host.getAttribute("aria-labelledby"), host) ||
      (slotted && textOf(slotted)) ||
      clean(host.getAttribute("label-text") || host.getAttribute("label") || host.getAttribute("aria-label"));
    if (named) return named;
  }
  return hosts.length ? questionFor(hosts[hosts.length - 1]) : "";
}

/**
 * Every fillable field, in page order.
 * @param {Document|ShadowRoot} root
 * @param {{getShadow?: Function, visible?: (el: Element) => boolean, universal?: boolean}} [opts]
 *   `universal` (085 B1, the answer matcher's switch on): boxes drawn with
 *   ARIA roles alone, typed date boxes, dates in separate parts and boxes no
 *   driver can work are read too (anyBoxes below). Off: exactly as before.
 * @returns {Field[]}
 */
export function collectFields(root, opts = {}) {
  const getShadow = opts.getShadow || shadowOf;
  const visible = opts.visible || isVisible;
  const els = allElements(root, getShadow);
  const fields = [];
  const groups = new Map(); // radio/checkbox name (per root) -> members
  const buttonSets = new Map(); // parent -> pressable buttons
  const add = (f) => {
    f.key = normalizeQuestion(f.question);
    // A box in a marketing sign-up form of its own (073): never filled (classify/profileKeys.js fieldGuard).
    if (f.hints && signupForm(f.el)) f.hints.signup = true;
    if (f.kind === "text" && PHONEISH.test([f.hints.type, f.hints.name, f.hints.id, f.hints.autocomplete, f.question].join(" "))) {
      f.hints.dialCode = dialCodeBeside(f.el);
      // intl-tel-input's picker (085 E W5, Teamtailor): the code it shows,
      // "" when it can't be read (precedence.js gate).
      const iti = itiDialCode(f.el);
      if (iti != null) f.hints.itiDial = iti;
    }
    fields.push(f);
  };
  const hintsOf = (el) => ({
    ...elementHints(el),
    section: sectionHeading(el),
    group: groupTitle(el),
    help: helpText(el),
    required: isRequired(el),
  });

  // An upload box switched off until its "upload a résumé" choice is picked
  // (Taleo, spec 044): the box is listed, and writing it picks the choice
  // first (widgets.js); the choice itself is part of the box, not a question.
  const switches = new Map();
  for (const el of els) {
    if (el.tagName !== "INPUT" || el.type !== "file" || !el.disabled) continue;
    const sw = uploadSwitch(el);
    if (sw) switches.set(el, sw);
  }
  const switchOf = new Set(switches.values());

  // A list drawn inside a shadow root (spec 060 D): its own filter box is part of it.
  for (const el of els) {
    if (isListTrigger(el)) for (const part of el.getRootNode().querySelectorAll("input")) listParts.add(part);
  }

  for (const el of els) {
    const tag = el.tagName;
    if (switchOf.has(el)) continue;
    if ((el.disabled && !switches.has(el)) || el.getAttribute?.("aria-disabled") === "true") continue;

    if (tag === "INPUT") {
      if (listParts.has(el)) continue;
      const type = (el.getAttribute("type") || "text").toLowerCase();
      // A search box is a site search — except a dropdown's own search box
      // (Ant Design's Select, Dayforce, spec 041: type=search role=combobox).
      if (type === "search" && !searchDropdown(el)) continue;
      if (["hidden", "submit", "button", "reset", "image", "password", "range", "color"].includes(type)) continue;
      if (type === "radio" || type === "checkbox") {
        if (!choiceVisible(el, visible)) continue;
        // A library's hidden copy beside its drawn choice (Radix): the drawn one is the box (085 B1).
        if (opts.universal && ariaTwin(el)) continue;
        const name = el.getAttribute("name") || "";
        // Workday's checkboxes often have no shared name: the ones in one
        // question's box are one list (spec 034), never separate lone boxes.
        // Ashby's "select all that apply" lists (085-E round 2): each box
        // named by its own choice ("LinkedIn", "Glassdoor"), so no shared
        // name either: the question's box makes them one list too.
        // JazzHR's "How many years…?" (087 T503): each tick box its own name,
        // all held by one hidden answer the question's label names.
        const box = type === "checkbox" ? ((!name || nameIsLabel(el, name)) && choiceBox(el)) || hiddenAnswerBox(el) : null;
        const key = `${type}|${box ? `box:${fieldId(box)}` : name || fieldId(el)}`;
        if (!groups.has(key)) groups.set(key, { type, members: [], root: el.getRootNode() });
        groups.get(key).members.push(el);
        continue;
      }
      if (type === "file") {
        // Often hidden behind a drop zone or its own "Select files" button
        // (Workday): count it when it or its zone shows.
        // Jobvite: the box is in a hidden pop-up; its button is the box (053).
        const jv = jobviteButton(el);
        const zone = jv || uploadZone(el, visible);
        const shownLabel = !zone && !visible(el) ? uploadLabel(el, visible) : null;
        if (!visible(el) && !(zone && visible(zone)) && !shownLabel) continue;
        // A box the page shows only after its "Attach resume" link (JazzHR).
        const reveal = uploadReveal(el, zone, visible);
        // What the box is for is often only in a heading above its card.
        // `area`: the part of the page around it that names it ("Resume/CV"
        // over Workday's "Upload a file"); `zone`: where a drop goes.
        add({
          id: fieldId(el),
          kind: "file",
          el,
          mark: zone || shownLabel || el,
          zone,
          ...(switches.has(el) ? { switchOn: switches.get(el) } : {}),
          ...(reveal ? { reveal } : {}),
          question: jv ? clean(jv.getAttribute("attachment-label") || jv.getAttribute("aria-label") || textOf(jv)) : questionFor(el),
          hints: {
            ...hintsOf(el),
            context: nearbyText(zone || el, 8),
            area: jv ? "" : uploadArea(el),
            automation: el.getAttribute("data-automation-id") || "",
          },
        });
        continue;
      }
      // A read-only box that opens a list (SuccessFactors' drawn dropdowns,
      // spec 052) is a dropdown, picked by clicking; any other read-only box is no field.
      const listBox = el.readOnly && (el.getAttribute("role") === "combobox" || el.getAttribute("aria-haspopup") === "listbox");
      if (!visible(el) || (el.readOnly && !listBox) || inStandInList(el)) continue;
      // Workday's search prompt (a multiselect: "How Did You Hear About
      // Us?", spec 036): what counts is the pills it adds, never the text
      // typed in its search box (Workday clears that on blur).
      if (el.getAttribute("data-uxi-widget-type") === "selectinput" || el.closest(PROMPT_BOX)) {
        const q = comboQuestion(el);
        add({ id: fieldId(el), kind: "chips", single: true, el, mark: el.closest(PROMPT_BOX) || comboBox(el), question: q, hints: hintsOf(el) });
        continue;
      }
      const combo = listBox || el.getAttribute("role") === "combobox" || /^(list|both)$/.test(el.getAttribute("aria-autocomplete") || "");
      // A react-datepicker box (072 D2b) is a date, asked by the label beside its wrapper.
      const picker = !combo && reactDatepicker.detect(el);
      // Any other box that says its date format ("MM/DD/YYYY"), 085 B1: a date typed in that format.
      const typed = !combo && !picker && opts.universal && typedDate.detect(el);
      const kind = combo ? "combobox" : picker || typed || type === "date" ? "date" : type === "month" ? "month" : "text";
      const pickerQ = picker ? textOf(pickerLabel(el) || el.ownerDocument.createElement("i")) : "";
      add({ id: fieldId(el), kind, el, mark: kind === "combobox" ? comboBox(el) : el, question: pickerQ || questionFor(el), hints: hintsOf(el), ...(typed ? { typedDate: true, driverId: typedDate.id } : {}) });
      continue;
    }
    if (tag === "TEXTAREA") {
      if (!visible(el) || el.readOnly) continue;
      add({ id: fieldId(el), kind: "textarea", el, mark: el, question: questionFor(el), hints: hintsOf(el) });
      continue;
    }
    if (tag === "SELECT") {
      if (!visible(el) || standIn(el)) continue;
      const options = [...el.options].map((o) => ({ el: o, label: clean(o.textContent), value: o.value }));
      add({ id: fieldId(el), kind: "select", el, mark: el, options, question: questionFor(el), hints: hintsOf(el) });
      continue;
    }
    // A dropdown drawn as a button (Workday, many design systems).
    if (
      (tag === "BUTTON" && el.getAttribute("aria-haspopup") === "listbox") ||
      (el.getAttribute?.("role") === "combobox" && tag !== "INPUT" && !el.querySelector("input"))
    ) {
      if (!visible(el)) continue;
      add({
        id: fieldId(el),
        kind: "combobox",
        el,
        mark: el,
        question: comboQuestion(el),
        hints: hintsOf(el),
      });
      continue;
    }
    // A list drawn inside a shadow root (spec 060 D): named, marked and
    // hinted by the component the page holds it in.
    if (isListTrigger(el)) {
      if (!visible(el)) continue;
      const host = listHosts(el).pop();
      const hints = hintsOf(host);
      hints.required = hints.required || /^(|true|required)$/i.test(host.getAttribute("required") ?? "false");
      add({ id: fieldId(el), kind: "combobox", el, mark: host, question: listQuestion(el), hints });
      continue;
    }
    // (A drawn spin box, MUI's date sections, is no text box: anyBoxes lists it, 085 B1.)
    if (el.isContentEditable && el.getAttribute?.("contenteditable") != null && !el.parentElement?.closest("[contenteditable]") && !(opts.universal && el.getAttribute("role") === "spinbutton")) {
      if (!visible(el)) continue;
      add({ id: fieldId(el), kind: "editable", el, mark: el, question: questionFor(el), hints: hintsOf(el) });
      continue;
    }
    // Yes/No drawn as pressable buttons (Ashby and friends).
    if (tag === "BUTTON" && (el.hasAttribute("aria-pressed") || el.getAttribute("role") === "radio") && visible(el)) {
      const set = el.closest("[role=radiogroup], [role=group]") || el.parentElement;
      if (!buttonSets.has(set)) buttonSets.set(set, []);
      buttonSets.get(set).push(el);
    }
  }

  for (const { type, members } of splitRows(groups.values())) {
    const lone = type === "checkbox" && members.length === 1;
    const labels = lone ? members.map(labelForOption) : groupChoiceLabels(members);
    const options = members.map((el, i) => ({ el, label: labels[i], value: el.value }));
    if (lone) {
      const el = members[0];
      // A box with no words of its own says only its value ("on"): its
      // group's or the nearest question's words, else none (0.55.1).
      const own = questionFor(el) || options[0].label;
      const question = VALUE_WORD.test(own) ? hiddenAnswerLabel(el) || groupTitle(el) || nearbyText(el, 6) || "" : own;
      add({ id: fieldId(el), kind: "checkbox", el, mark: el.closest("label") || el, options, question, hints: hintsOf(el) });
      continue;
    }
    const kind = type === "radio" ? "radio" : "checkbox_list";
    const question = groupQuestion(members, options.map((o) => o.label));
    // Choices named only by a site's notice are no question (089).
    if (isNotice(question)) continue;
    let box = members[0].parentElement;
    while (box && !members.every((m) => box.contains(m))) box = box.parentElement;
    // Required when the group says so, not only its first choice (Workable's
    // "*" on the legend, 069 C).
    const hints = hintsOf(members[0]);
    hints.required = hints.required || groupRequired(members);
    add({ id: fieldId(members[0]), kind, el: members[0], mark: box || members[0], options, question, hints });
  }

  for (const [set, buttons] of buttonSets) {
    if (buttons.length < 2) continue;
    const options = buttons.map((el) => ({ el, label: textOf(el) }));
    const question = groupQuestion(buttons, options.map((o) => o.label));
    // Pressable buttons named only by a site's notice (089: Ashby's "This
    // job has application limits…") are no question: never a New question.
    if (isNotice(question)) continue;
    add({ id: fieldId(buttons[0]), kind: "buttons", el: buttons[0], mark: set, options, question, hints: {} });
  }

  // 085 B1: what no reading above took, read by its ARIA role; dates in parts joined.
  if (opts.universal) {
    anyBoxes(els, fields, { add, hintsOf, visible });
    joinDateParts(fields, add);
    for (const f of fields) f.universal = true;
  }

  // An upload box that doesn't say what it's for is the résumé's only when
  // it's the page's one such box (resolve.js isResumeUpload).
  // A box that clearly is the résumé's leaves none of the unclear ones to it.
  const files = fields.filter((f) => f.kind === "file");
  const kinds = files.map(uploadKind);
  const unclear = kinds.includes("resume") || kinds.includes("both") ? 99 : kinds.filter((k) => k === "unclear").length;
  for (const f of files) f.hints.unclearUploads = unclear;

  // Page order (groups were added last).
  const order = new Map(els.map((el, i) => [el, i]));
  return fields.sort((a, b) => (order.get(a.el) ?? 0) - (order.get(b.el) ?? 0));
}

// ---- Any box, never seen before (085 B1) ----------------------------------
// With the answer matcher's switch on (`universal`), a box is read the way a
// screen reader reads it (its role, its name, its group) whatever library
// drew it, after every reading above (which keeps each site's own handling):
//   - drawn radios (Headless UI's RadioGroup: role=radio, aria-checked) are
//     a group of choices ("buttons"), pressed and read back like Ashby's;
//   - drawn checkboxes and switches (Radix, Headless UI, Ant: role=checkbox /
//     switch, aria-checked) are tick boxes, or one list when a named group
//     holds several (never with an agreement among them);
//   - an always-open list (role=listbox, its role=option choices,
//     aria-selected) is a group of choices too;
//   - a box no driver can work (a read-only calendar box like flatpickr's, a
//     drawn spin box like MUI's date sections, a slider, a drawn text box)
//     is listed as "unknown": the user is told, it's never dropped, and its
//     shape (tag, role, which aria attributes it has: never its words or
//     value) goes in the fill record so drivers can be added for it.
// Only elements no reading above took (nor anything inside one).

const DRAWN_CHOICE = '[role="radio"], [role="checkbox"], [role="switch"]';

/** A hidden native choice beside (or inside) a drawn one: Radix's "bubble" input. */
function ariaTwin(el) {
  if (el.getAttribute("aria-hidden") !== "true") return false;
  return [el.previousElementSibling, el.nextElementSibling, el.parentElement].some((n) => n && n.tagName !== "INPUT" && n.matches?.(DRAWN_CHOICE));
}

// A list that is a pop-up's (a dropdown's menu, open while the page was
// read), never one always on show: by its classes, a known library's pop-up,
// a box that opens it, or a list drawn straight into the page's body.
const POPUP_CLASS = /menu|dropdown|popover|popup|popper|overlay/i;
const POPUP_AT = '[data-popper-placement], [role=combobox], [data-automation-activepopup="true"], [data-automation-id="activeListContainer"]';
function popupList(el) {
  if (el.parentElement?.tagName === "BODY" || el.closest?.(POPUP_AT)) return true;
  for (let n = el, hop = 0; n && hop < 6; n = n.parentElement, hop++) {
    if (POPUP_CLASS.test(n.getAttribute?.("class") || "")) return true;
  }
  const root = el.getRootNode?.() || el.ownerDocument;
  return !!el.id && !!root.querySelector?.(`[aria-controls~="${esc(el.id)}"], [aria-owns~="${esc(el.id)}"]`);
}

/** A read-only box a calendar library draws (flatpickr's default): it can't be typed in. */
function readonlyPicker(el) {
  if (!el.readOnly || (el.getAttribute("type") || "text").toLowerCase() !== "text") return false;
  // A read-only box that opens a list is a dropdown (read above).
  if (el.getAttribute("role") === "combobox" || el.getAttribute("aria-haspopup") === "listbox") return false;
  const words = `${el.getAttribute("class") || ""} ${el.getAttribute("name") || ""} ${el.id || ""} ${el.parentElement?.getAttribute?.("class") || ""}`;
  // (flatpickr spells it "pickr".)
  return !!pickerFormat(el) || /date|calendar|pickr?/i.test(words) || /^(dialog|grid)$/.test(el.getAttribute("aria-haspopup") || "");
}

const ROLE_CODE = { textbox: "tb", spinbutton: "sb", slider: "sl" };
const SHAPE_FLAGS = [
  ["aria-haspopup", "h"],
  ["aria-expanded", "e"],
  ["aria-valuenow", "v"],
  ["contenteditable", "c"],
];

/**
 * A widget's shape, as a short code for the fill record (a driver id,
 * fillRecord.js): "u_" + its tag (any custom element is "ce") + its role
 * ("ro": a read-only box) + a letter per aria attribute it HAS (h popup, e
 * expanded, v value, c editable, r read-only, g in a group of them). Never
 * a value, a label, an id or a class.
 */
export function shapeCode(el, box = el) {
  const tag = String(el.tagName || "").toLowerCase();
  const t = tag.includes("-") ? "ce" : tag.replace(/[^a-z0-9]/g, "").slice(0, 8) || "x";
  const role = ROLE_CODE[el.getAttribute?.("role")] || (tag === "input" ? "ro" : "x");
  const flags = SHAPE_FLAGS.filter(([a]) => el.hasAttribute?.(a)).map(([, f]) => f).join("") + (el.readOnly ? "r" : "") + (box !== el ? "g" : "");
  return `u_${t}_${role}${flags ? `_${flags}` : ""}`.slice(0, 24);
}

function anyBoxes(els, fields, { add, hintsOf, visible }) {
  const taken = new Set();
  for (const f of fields) for (const n of [f.el, f.mark, ...(f.options || []).map((o) => o.el)]) if (n) taken.add(n);
  const inside = (el) => {
    for (let n = el; n; n = n.parentElement) if (taken.has(n)) return true;
    return false;
  };
  const usable = (el) => !el.disabled && el.getAttribute("aria-disabled") !== "true" && visible(el) && !inside(el);
  const push = (map, key, el) => (map.get(key) || map.set(key, []).get(key)).push(el);
  const radios = new Map(); // group → drawn radios
  const ticks = new Map(); // group (or the box itself) → drawn checkboxes and switches
  const lists = [];
  const odd = new Map(); // the box around a widget no driver works → its pieces
  for (const el of els) {
    const tag = el.tagName;
    if (tag === "INPUT") {
      if (readonlyPicker(el) && usable(el)) push(odd, el, el);
      continue;
    }
    if (tag === "SELECT" || tag === "TEXTAREA") continue;
    const role = el.getAttribute?.("role") || "";
    if (!/^(radio|checkbox|switch|listbox|spinbutton|slider|textbox)$/.test(role) || !usable(el)) continue;
    if (role === "radio") push(radios, el.closest("[role=radiogroup], [role=group]") || el.parentElement, el);
    else if (role === "checkbox" || role === "switch") push(ticks, el.closest("[role=group], fieldset") || el, el);
    else if (role === "listbox") {
      if (!popupList(el)) lists.push(el);
    } else if (role === "textbox") {
      // (A drawn box you type in, contenteditable, is a text box above.)
      if (!el.isContentEditable && el.getAttribute("contenteditable") == null) push(odd, el, el);
    } else push(odd, el.closest("[role=group]") || el, el);
  }

  for (const [set, members] of radios) {
    if (members.length < 2) continue;
    // A choice with no name of its own is never guessed: the group isn't read.
    const labels = members.map((m) => ownChoiceLabel(m) || textOf(m));
    if (labels.some((l) => !l)) continue;
    const hints = hintsOf(set);
    hints.required = hints.required || set.getAttribute?.("aria-required") === "true";
    add({ id: fieldId(members[0]), kind: "buttons", el: members[0], mark: set, options: members.map((el, i) => ({ el, label: labels[i] })), question: groupQuestion(members, labels), hints });
  }

  for (const [group, members] of ticks) {
    const labels = members.map((m) => ownChoiceLabel(m) || textOf(m));
    const question = group !== members[0] && members.length >= 2 ? groupQuestion(members, labels) : "";
    // One list: a named group of named choices, nothing to type in it, no agreement among them.
    if (question && labels.every(Boolean) && !group.querySelector(TYPED_BOX) && !labels.some((l) => AGREEMENT_OPTION.test(l))) {
      add({ id: fieldId(members[0]), kind: "checkbox_list", el: members[0], mark: group, options: members.map((el, i) => ({ el, label: labels[i] })), question, hints: hintsOf(members[0]) });
      continue;
    }
    for (const el of members) {
      const own = questionFor(el) || ownChoiceLabel(el) || textOf(el);
      const q = VALUE_WORD.test(own) ? groupTitle(el) || nearbyText(el, 6) || "" : own;
      add({ id: fieldId(el), kind: "checkbox", el, mark: el.closest("label") || el, options: [{ el, label: own }], question: q, hints: hintsOf(el) });
    }
  }

  for (const list of lists) {
    const options = [...list.querySelectorAll("[role=option]")].filter((o) => o.closest("[role=listbox]") === list && visible(o) && o.getAttribute("aria-disabled") !== "true");
    const labels = options.map((o) => textOf(o));
    // A long list (countries, states) always on show is a dropdown's, not a question's choices.
    if (options.length < 2 || options.length > 30 || labels.some((l) => !l)) continue;
    const kind = list.getAttribute("aria-multiselectable") === "true" ? "checkbox_list" : "radio";
    add({ id: fieldId(options[0]), kind, el: options[0], mark: list, options: options.map((el, i) => ({ el, label: labels[i] })), question: questionFor(list) || groupQuestion(options, labels), hints: hintsOf(list) });
  }

  for (const [box, pieces] of odd) {
    const el = pieces[0];
    const question = (box === el ? questionFor(el) : questionFor(box) || groupTitle(el)) || labelAround(el);
    // A box with no question can't be shown to the user: not listed.
    if (!question || !/[\p{L}\p{N}]/u.test(question)) continue;
    const hints = hintsOf(el);
    hints.required = hints.required || box.getAttribute?.("aria-required") === "true";
    add({ id: fieldId(el), kind: "unknown", el, mark: box, pieces, question, hints, driverId: shapeCode(el, box) });
  }
}

/**
 * The label a library puts on the widget's own wrapper (Ant Design's Form.Item
 * labels its Slider's root, not the handle with role=slider): a label[for]
 * naming one of the 3 elements above it, while that one holds no other box.
 */
function labelAround(el) {
  const root = el.getRootNode?.() || el.ownerDocument;
  let n = el.parentElement;
  for (let hop = 0; n && hop < 3; hop++, n = n.parentElement) {
    if (n.matches?.("form, fieldset, body") || n.querySelectorAll(ONE_CONTROL).length > 1) return "";
    const label = n.id ? root.querySelector?.(`label[for="${esc(n.id)}"]`) : null;
    const t = label && !label.contains(el) ? textOf(label) : "";
    if (t) return t;
  }
  return "";
}

/** The question of a date asked in parts: its fieldset's legend or group's name, the question each part was read with, else the words above it. */
function dateGroupName(box, parts) {
  for (let n = box, hop = 0; n && hop < 3; n = n.parentElement, hop++) {
    if (n.tagName === "FIELDSET") {
      const legend = [...n.children].find((c) => c.tagName === "LEGEND");
      if (legend && textOf(legend)) return textOf(legend);
    }
    if (/^(group|radiogroup)$/.test(n.getAttribute?.("role") || "")) {
      const root = n.getRootNode?.() || n.ownerDocument;
      const named = clean(n.getAttribute("aria-label")) || byIds(root, n.getAttribute("aria-labelledby"));
      if (named) return named;
    }
    // Never past the date's own part of the page.
    if (n.querySelectorAll(TYPED_BOX).length > parts.length) break;
  }
  const asked = parts.map((p) => clean(p.question)).filter((q) => q && !DATE_PART.test(q));
  if (asked.length && asked.every((q) => q === asked[0])) return asked[0];
  return nearbyText(box, 3);
}

/** Month / day / year boxes that make one date: one date box (kind "date" with `parts`). */
function joinDateParts(fields, add) {
  const ordered = [...fields].sort((a, b) => (a.el === b.el ? 0 : a.el.compareDocumentPosition(b.el) & 4 ? -1 : 1));
  for (const g of dateGroups(ordered, dateGroupName)) {
    for (const f of g.fields) fields.splice(fields.indexOf(f), 1);
    const first = g.fields[0];
    const hints = { ...first.hints, required: g.fields.some((f) => f.hints?.required) };
    add({ id: fieldId(first.el), kind: "date", el: first.el, mark: g.box, parts: g.parts, question: g.question, hints, driverId: "split_date" });
  }
}

const PHONEISH = /\btel\b|phone|mobile|\bcell\b/i;
const DIAL_ONLY = /^\+\s?\d{1,4}$/;
const DIAL_WORDS = /country\s*code|dial(ing)?\s*code|\+\d{1,4}\b/i;

/**
 * Is a country dial code drawn beside this phone box — a "+1" in front of it,
 * a code picker in the same small group, or "+1" already in the box
 * (react-phone-number-input)? Then the box takes the national number only
 * (spec 016, research R8).
 */
export function dialCodeBeside(el) {
  if (DIAL_ONLY.test((el.value || "").trim())) return true;
  // intl-tel-input (085 E W5): its wrapper holds a whole country list, more
  // controls than the walk below allows, but the box is a phone with a code.
  if (itiDialCode(el) != null) return true;
  let box = el.parentElement;
  for (let hop = 0; box && hop < 3; hop++, box = box.parentElement) {
    const controls = [...box.querySelectorAll("input:not([type=hidden]), select, button, [role=combobox]")];
    if (controls.length > 3) break; // a whole form row, not the phone's own group
    for (const c of controls) {
      if (c === el) continue;
      const t = c.tagName === "SELECT" ? textOf(c.options[c.selectedIndex] || c) || c.value : textOf(c) || c.value || c.getAttribute("aria-label") || "";
      if (t.length <= 60 && DIAL_WORDS.test(t)) return true;
    }
    for (const s of box.children) {
      if (!s.matches(CONTROL) && !s.querySelector(CONTROL) && DIAL_ONLY.test(textOf(s))) return true;
    }
  }
  return false;
}

/**
 * The country code intl-tel-input shows for this phone box (085 E W5:
 * Teamtailor's "+46" picker), digits only ("46"); "" when the box sits in its
 * wrapper (`.iti`) but the code can't be read; null when it isn't one. Read
 * from the shown code (`.iti__selected-dial-code`), the picker button's
 * label or title ("selected Sweden (+46)"), or the chosen list item.
 */
export function itiDialCode(el) {
  const wrap = el?.closest?.(".iti");
  if (!wrap || !el.classList?.contains("iti__tel-input") && !wrap.querySelector(".iti__selected-country, .iti__selected-flag, .iti__flag-container, .iti__country-container")) return null;
  const digits = (t) => {
    const m = /\+\s?(\d{1,4})\b/.exec(String(t || ""));
    return m ? m[1] : "";
  };
  const shown = wrap.querySelector(".iti__selected-dial-code");
  if (shown && digits(textOf(shown))) return digits(textOf(shown));
  const button = wrap.querySelector(".iti__selected-country, .iti__selected-flag");
  for (const t of [button?.getAttribute("aria-label"), button?.getAttribute("title")]) if (digits(t)) return digits(t);
  const chosen = wrap.querySelector('.iti__country[aria-selected="true"][data-dial-code], .iti__country.iti__active[data-dial-code]');
  if (chosen && /^\d{1,4}$/.test(chosen.getAttribute("data-dial-code") || "")) return chosen.getAttribute("data-dial-code");
  // No country picked at all (Greenhouse: a globe, "Select country", the
  // country set by its own Country list): no code in front, typed as before.
  if (wrap.querySelector(".iti__globe") || /^\s*select country\s*$/i.test(button?.getAttribute("aria-label") || button?.getAttribute("title") || "")) return null;
  return "";
}

// Section titles only — never a question's own label (a legend, the hidden
// "notched outline" legend MUI draws inside every box).
const HEADING = "h1, h2, h3, h4, h5, h6, [role=heading], [class*=section-title], [class*=sectionTitle], [class*=section-header], [class*=SectionHeader]";
const TYPED = "input:not([type=radio]):not([type=checkbox]):not([type=hidden]):not([type=submit]):not([type=button]), select, textarea";

/** A section title that's really on the page (not inside something hidden from it). */
function titleText(h) {
  if (!h || h.closest?.("[aria-hidden=true]")) return "";
  return textOf(h);
}

/**
 * The heading of the section a box sits in ("Employment History", "Employer
 * 2", "Personal Information"): the nearest section title above it — a
 * previous sibling, or the last title inside one — within the box's own form,
 * or the legend of a group of several boxes to type in. A question's legend
 * (a radio group's, a box's own outline) is never a section.
 * (jobHistory.js only trusts a heading when the boxes under it prove it.)
 */
export function sectionHeading(el) {
  const cut = (t) => (t.length <= 80 ? t : "");
  for (let n = el, hop = 0; n && hop < 12; n = n.parentElement, hop++) {
    // The group the box is in, titled by its legend ("Employment History"),
    // before anything above that group (a form-wide "Apply Now" title).
    if (n !== el && n.tagName === "FIELDSET") {
      const legend = [...n.children].find((c) => c.tagName === "LEGEND");
      const t = legend && !legend.closest("[aria-hidden=true]") ? textOf(legend) : "";
      if (t && n.querySelectorAll(TYPED).length >= 3) return cut(t);
    }
    // A heading may sit outside the form itself (Paycom's step title):
    // jobHistory.js only trusts it when the boxes under it prove it.
    for (let sib = n.previousElementSibling, k = 0; sib && k < 15; sib = sib.previousElementSibling, k++) {
      const h = sib.matches?.(HEADING) ? sib : [...(sib.querySelectorAll?.(HEADING) || [])].pop();
      const t = titleText(h);
      if (t) return cut(t);
    }
  }
  return "";
}

/** The visible box of an input combobox: a known control wrapper, or its
 *  parent when that holds nothing else (never a whole form or its label). */
export function comboBox(el) {
  const known = el.closest?.(KNOWN_BOX);
  if (known) return known;
  const p = el.parentElement;
  if (p && !p.querySelector("label") && p.querySelectorAll("input, select, textarea, button").length <= 2) return p;
  return el;
}

/** A list button's name without what the button shows at its end ("Country United States" → "Country"). */
function withoutShown(named, el) {
  if (el.tagName === "INPUT") return named;
  const shown = textOf(el);
  if (!shown || shown.length >= named.length) return named;
  const rest = named.slice(0, named.length - shown.length);
  return named.endsWith(shown) && /[\p{L}\p{N}]/u.test(rest) && /\s$/.test(rest) ? clean(rest) : named;
}

function comboQuestion(el) {
  // select2 (072 D2c): the question is the hidden <select>'s, as the page labels it.
  const src = select2Source(el);
  const asked = src ? questionFor(src) : "";
  if (asked) return asked;
  // Workday: the field's legend / label sits on the formField wrapper.
  const ff = el.closest?.("[data-automation-id^=formField]");
  const own = ff?.querySelector?.("legend, label");
  if (own && textOf(own)) return textOf(own);
  // A name of its own (iCIMS: aria-label="School") before the legend of the
  // group around it ("Education (1)", spec 044): a group holds many boxes.
  const root = el.getRootNode?.() || el.ownerDocument;
  const named =
    (el.id && textOf(root.querySelector?.(`label[for="${esc(el.id)}"]`) || el.ownerDocument.createElement("i"))) ||
    byIds(root, el.getAttribute?.("aria-labelledby"), el) ||
    clean(el.getAttribute?.("aria-label"));
  // BambooHR names its list buttons "<question> <what it shows>" ("Country
  // United States", "State –Select–", 087 T503): the question only.
  if (named && !/^(select|choose|open|toggle|clear)\b/i.test(named)) return withoutShown(named, el);
  // A list button inside the question's own box (Greenhouse's "Select..."
  // lists, 072 D2b: label[for=question_…] names the role=group around the
  // button): that label, never the "Select..." the button shows.
  const around = boxLabel(el, root);
  if (around) return around;
  // A label right beside the list, in the wrapper that holds only it: nearer
  // than the legend of the group around it ("Work authorization" names a
  // section, never "Will you require visa sponsorship?", 072 D2c review).
  // (A date part's own "Month" / "Year" / "Day" is no question: the legend is.)
  const near = nearLabel(el);
  if (near && !(DATE_PART.test(near) && el.closest?.("fieldset")?.querySelector?.("legend"))) return near;
  const legend = el.closest?.("fieldset")?.querySelector?.("legend, label");
  return (legend && textOf(legend)) || questionFor(el);
}

/**
 * The question of a Yes / No pair of tick boxes whose answer the page keeps
 * in a hidden field (085 E: JazzHR's "Are you comfortable working 100%
 * onsite?" labels its hidden answer, then "Yes" and "No" boxes follow, each
 * read "Unlabelled field"): the label naming that hidden field, at most 3
 * levels up, in the part of the page that holds no other question. "" when none.
 */
/**
 * The box of a list of tick boxes whose ONE answer the page keeps in a hidden
 * field named by the question's label (087 T503: JazzHR's "How many years of
 * … experience?" over "0-2 years", "2-5 years", "5+ years", each box named on
 * its own and read as three questions "0-2 years"…). Three or more boxes,
 * none a bare Yes / No (that pair stays two named boxes, 085 E), nothing to
 * type in. Null otherwise.
 */
function hiddenAnswerBox(el) {
  if (!hiddenAnswerLabel(el)) return null;
  const root = el.getRootNode?.() || el.ownerDocument;
  let n = el.parentElement;
  for (let hop = 0; n && hop < 3; hop++, n = n.parentElement) {
    if (n.matches?.("form, fieldset, body")) return null;
    const label = [...n.children].find((c) => c.tagName === "LABEL" && root.getElementById?.(c.getAttribute("for") || "")?.type === "hidden");
    if (!label) continue;
    const boxes = [...n.querySelectorAll('input[type="checkbox"]')];
    if (boxes.length < 3 || n.querySelector(TYPED_BOX)) return null;
    if (boxes.some((b) => VALUE_WORD.test(clean(labelForOption(b))) || AGREEMENT_OPTION.test(labelForOption(b)))) return null;
    return n;
  }
  return null;
}

function hiddenAnswerLabel(el) {
  const root = el.getRootNode?.() || el.ownerDocument;
  let n = el.parentElement;
  for (let hop = 0; n && hop < 3; hop++, n = n.parentElement) {
    if (n.matches?.("form, fieldset, body")) return "";
    for (const label of [...n.children].filter((c) => c.tagName === "LABEL" && c.getAttribute("for"))) {
      const target = root.getElementById?.(label.getAttribute("for"));
      if (target?.tagName === "INPUT" && target.type === "hidden" && n.contains(target)) {
        const t = textOf(label);
        if (t.length >= 4 && t.length <= 300) return t;
      }
    }
  }
  return "";
}

/**
 * The question above a box's own block, however deep the box sits in it
 * (085 E: Rippling draws each custom question as "<div><p>Question</p></div>"
 * beside "<div data-testid=field>" with its list 6 levels down, so every one
 * read "Unlabelled field"). Only through wrappers that hold this one box, at
 * most 8 levels up; a long note above it (a certification) gives its first
 * paragraph, the question it asks. "" when none.
 */
function blockQuestion(el) {
  let node = el;
  for (let depth = 0; node && depth < 8; depth++, node = node.parentElement) {
    const parent = node.parentElement;
    if (!parent || parent.matches?.("form, fieldset, body")) return "";
    for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (holdsValue(sib)) continue;
      if (sib.matches?.(CONTROL) || sib.querySelector?.(CONTROL)) return "";
      const t = textOf(sib);
      if (!t || !/[\p{L}\p{N}]/u.test(t)) continue;
      if (t.length <= 300) return t;
      const first = sib.querySelector?.("p, h1, h2, h3, h4, h5, h6, label, legend");
      const ft = first ? textOf(first) : "";
      return ft.length >= 4 && ft.length <= 300 ? ft : "";
    }
    // The next wrapper up holds another box too: its text isn't this box's.
    const boxes = [...parent.querySelectorAll(ONE_CONTROL)].filter((c) => c !== el && !(c.tagName === "INPUT" && /^(hidden|file)$/i.test(c.getAttribute("type") || "")) && !hiddenSelect(c));
    if (boxes.some((c) => !el.contains(c) && !c.contains(el))) return "";
  }
  return "";
}

const ONE_CONTROL = 'input:not([type=hidden]), select, textarea, button, [role=combobox], [role=listbox], [role=radio], [role=checkbox], [contenteditable=""], [contenteditable=true]';

/**
 * The label naming a box at most 3 levels around a list's button (label[for]
 * its id, or its aria-labelledby) — only a box that holds this one control
 * and no question of its own: a section's heading names many questions,
 * never this one (072 D2b review).
 */
function boxLabel(el, root) {
  let n = el.parentElement;
  for (let hop = 0; n && hop < 3; hop++, n = n.parentElement) {
    if (n.matches?.("form, fieldset, body")) return "";
    if (n.querySelectorAll(ONE_CONTROL).length > 1 || n.querySelector("label, legend")) return "";
    const label = n.id ? root.querySelector?.(`label[for="${esc(n.id)}"]`) : null;
    const t = (label && !label.contains(el) && textOf(label)) || byIds(root, n.getAttribute?.("aria-labelledby"), n);
    if (t) return t;
  }
  return "";
}

const DATE_PART = /^\W*(month|year|day|mm|dd|yy|yyyy)\W*$/i;

/** A <select> the page doesn't render (display:none): a copy for small screens, never a second question. */
function hiddenSelect(el) {
  if (el.tagName !== "SELECT") return false;
  const style = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
  return !!style && style.display === "none";
}

/** A label (with no `for`, or for this box) in a wrapper around a list that holds only that list, at most 3 levels up. */
function nearLabel(el) {
  // A react-select sits 3 levels deep in its own boxes (Pinpoint's "Country",
  // 085 E): its label is beside the whole list, so the look starts there.
  const rs = el.closest?.('[class*="select__control"]')?.parentElement;
  let n = rs && rs.contains(el) ? rs.parentElement : el.parentElement;
  for (let hop = 0; n && hop < 3; hop++, n = n.parentElement) {
    // (The page's phone-sized copy of the list, a <select> it doesn't show, is no other box.)
    if (n.matches?.("fieldset, form, body") || [...n.querySelectorAll(ONE_CONTROL)].filter((c) => !hiddenSelect(c)).length > 1) return "";
    const label = [...n.children].find((c) => c.tagName === "LABEL" && !c.querySelector(ONE_CONTROL) && (!c.htmlFor || c.htmlFor === el.id));
    const t = label ? textOf(label) : "";
    if (t) return t;
  }
  return "";
}

/** A visible password box on the page (a sign-in or sign-up page). */
export function passwordShown(doc) {
  return passwordCount(doc) > 0;
}

function passwordCount(doc) {
  return [...(doc?.querySelectorAll?.('input[type="password"]') || [])].filter((el) => isVisible(el)).length;
}

const EMAILISH = /\be-?mail\b/i;
// The page says it's making an account (a sign-in page doesn't).
const CREATING = /\bcreate (an |your |a new )?account\b|\bsign[\s-]?up\b|\bregister\b|\bnew (user|account)\b/i;

/**
 * An applicant system's Create Account page (spec 034): on an application
 * host (Workday, Greenhouse…), an email box beside password boxes. Job
 * Catcher fills the email (and "confirm email") only — never a password.
 * A job board's sign-in page is never one (not an application host).
 */
export function isSignupPage(fields) {
  const doc = fields[0]?.el?.ownerDocument;
  if (!doc || !applicantHost(doc.defaultView?.location?.href || "")) return false;
  if (!passwordShown(doc)) return false;
  // A register-and-apply form (Taleo, iCIMS, SuccessFactors: name, phone,
  // city… beside a password) is an application: filled as usual (never the
  // password). Only a short Create Account page is sign-up only.
  if (fields.length >= 6) return false;
  // Creating an account: a password and its repeat, or a heading that says
  // so. A sign-in page (one password, even with a "Create Account" button
  // beside it) stays not a form.
  const creating =
    passwordCount(doc) >= 2 || [...doc.querySelectorAll("h1, h2, h3, [role=heading]")].some((n) => CREATING.test(n.textContent || ""));
  if (!creating) return false;
  return fields.some(emailBoxField);
}

const ALERT_WORDS = /job alerts?|subscribe|newsletter|sign[\s-]?up|notify me|talent (community|network)/i;

/** Job-alert / newsletter wording around a box: its form, else a few levels up. */
function nearSignup(el) {
  let node = el.closest?.("form");
  if (!node) {
    node = el.parentElement;
    for (let i = 0; node?.parentElement && i < 3; i++) node = node.parentElement;
  }
  return ALERT_WORDS.test(node ? textOf(node, 600) : "");
}

// A marketing sign-up form, by what it calls itself (its class, id, name,
// address or label) or by its heading (073: Stripe's footer
// "newsletter-signup__form", "Get industry insights and updates").
const SIGNUP_NAME = /newsletter|subscri(be|ption)|mailing[-_\s]?list|talent[-_\s]?(community|network|pool)|marketing[-_\s]?(opt|consent|signup|sign-up|form)/i;
const SIGNUP_HEADING = /\bnewsletters?\b|\bsubscribe\b|\bmailing list\b|\bjoin our talent (community|network|pool)\b|\bstay in (touch|the loop)\b|\binsights and updates\b/i;
// What a person types or picks in (not a tick box, a button or a hidden value).
const SIGNUP_CONTROL = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]):not([type="checkbox"]):not([type="radio"]), textarea, select';

/**
 * Is this box in a marketing sign-up form of its own (073)? A small form —
 * at most three boxes to type in, no file, no password — that calls itself a
 * newsletter / subscribe / mailing-list / talent-community form, or whose
 * heading says so (never one that also says apply). A form around the whole
 * page (ASP.NET's aspnetForm, PR #215 review) is judged by the box's own
 * part of it only — its footer, aside or section —, never the whole form:
 * the apply step's Email in <main> is never the footer newsletter's.
 */
function signupForm(el) {
  const form = el?.closest?.("form, [role='form']");
  if (!form) return false;
  const pageWide = !!form.querySelector(PAGE_PARTS);
  const part = pageWide ? el.closest(OWN_PART) : form;
  // (A part around the form itself is not the box's own part of it.)
  if (!part || (part !== form && part.contains(form))) return false;
  if (part.querySelector('input[type="file"], input[type="password"]')) return false;
  if (part.querySelectorAll(SIGNUP_CONTROL).length > 3) return false;
  const names = ["class", "id", "name", "action", "aria-label", "data-testid"].map((a) => part.getAttribute?.(a) || "").join(" ");
  if (SIGNUP_NAME.test(names)) return true;
  const heads = [...part.querySelectorAll("h1, h2, h3, h4, h5, h6, legend, [role='heading']")].map((h) => textOf(h, 200));
  // A label over the email box itself ("Get industry insights and updates from Stripe").
  const own = el.id ? [...part.querySelectorAll("label")].filter((l) => l.htmlFor === el.id).map((l) => textOf(l, 200)) : [];
  return [...heads, ...own].some((t) => (SIGNUP_HEADING.test(t) || MARKETING.test(t)) && !APPLYING.test(t));
}

// The page's own parts: a form holding one of them wraps the whole page.
const PAGE_PARTS = "main, header, footer, nav, aside, section, [role='main'], [role='contentinfo'], [role='complementary']";
// The part of a page-wide form a sign-up can be (never <main>).
const OWN_PART = "footer, aside, section, nav, header, [role='contentinfo'], [role='complementary']";
const APPLYING = /\bappl(y|ying|ication)\b/i;

// A list of filters ("Filter by", a "filters" area, Stripe's
// "open-roles-section__filter-chip"): a search page's, not a form's. One
// class name at a time — never a bare "filter" or Tailwind's "backdrop-filter".
const FILTER_CLASS = /^(filters|facets|search-?filters|filter-(chips?|bar|panel|list|group)s?|filters-[\w-]+)$|__(filters?|facets?)(-[\w-]*)?$|__filters?-/i;
const FILTER_WORDS = /^\s*(filter( by)?|sort( by)?|refine( by)?)\b/i;
const filterArea = (n) => [...(typeof n.className === "string" ? n.className.split(/\s+/) : []), n.id || ""].some((c) => c && FILTER_CLASS.test(c));

/** A search box: type=search and not a list's own search (Ant Design's selects are type=search comboboxes). */
function searchBox(f) {
  if (f?.hints?.type !== "search" || f.kind === "combobox") return false;
  const el = f.el;
  return !(el?.getAttribute?.("role") === "combobox" || el?.hasAttribute?.("aria-haspopup") || el?.hasAttribute?.("aria-autocomplete") || el?.hasAttribute?.("aria-controls"));
}

/**
 * Page furniture, not a form's box (073): a search box or a search page's
 * filters, a marketing sign-up, anything in the page's footer.
 */
export function pageFurniture(f) {
  const el = f?.el;
  if (f?.hints?.signup || MARKETING.test(f?.question || "")) return true;
  if (searchBox(f) || FILTER_WORDS.test(f?.question || "")) return true;
  if (!el?.closest) return false;
  if (el.closest("footer, [role='contentinfo'], [role='search']")) return true;
  let n = el.parentElement;
  for (let i = 0; n && i < 4; i++, n = n.parentElement) {
    if (n.matches?.("form, body")) break;
    if (filterArea(n)) return true;
  }
  return false;
}

/** A box for an email address. */
function emailBoxField(f) {
  return f.kind === "text" && (f.hints?.type === "email" || /\bemail\b/i.test(f.hints?.autocomplete || "") || EMAILISH.test(f.question || ""));
}

/** Does this page look like a job application (not a sign-in, a search, or a
 *  page that merely has an upload box)? Two fields the profile answers, at
 *  least one of them about the person (or a résumé upload), and no password —
 *  except an applicant system's Create Account page (spec 034). */
export function looksLikeApplication(fields, { isIdentity, isMapped }) {
  const root = fields[0]?.el?.ownerDocument;
  if (passwordShown(root)) return isSignupPage(fields);
  // A newsletter's email box or a search page's filters never make a page an application (073).
  const mapped = fields.filter((f) => !pageFurniture(f) && isMapped(f));
  if (mapped.length >= 2 && mapped.some(isIdentity)) return true;
  // A question-only step (Workday's "Application Questions", "Voluntary
  // Disclosures"…) on an application's own address.
  const href = root?.defaultView?.location?.href || "";
  return isApplyUrl(href) && fields.length >= 2;
}

// Address parts a site marks with autocomplete (a form about a person).
const PERSON_AUTOCOMPLETE = /\b(name|given-name|family-name|email|tel|tel-national|street-address|address-line1|postal-code|address-level[12])\b/i;

/**
 * Is there a form worth filling here (spec 016, research R2)? Decides whether
 * the side panel offers Autofill — never a guess about the address alone:
 * 3+ fillable fields; or 2+ fields the site marks with autocomplete, or on an
 * applicant system; or an application. A visible password box means a sign-in
 * page, unless it's one of the sign-up-and-apply forms with 6+ other fields,
 * or an applicant system's Create Account page (spec 034).
 */
// A gate's one box: a list or a set of choices (never a lone text box, a search or a sign-up email).
const GATE_KINDS = new Set(["select", "combobox", "radio"]);

export function hasFormHere(fields, { isApplication }) {
  const root = fields[0]?.el?.ownerDocument;
  if (!root) return false;
  if (passwordShown(root)) return fields.length >= 6 || isSignupPage(fields);
  // A careers search page (073: Stripe's "Filter by" lists, its search box,
  // a newsletter box and a country picker in its footer) is no form: only the
  // page's own boxes count — never its search and filters, a marketing
  // sign-up or the footer's.
  const own = fields.filter((f) => !pageFurniture(f));
  if (own.length >= 3) return true;
  if (own.filter((f) => PERSON_AUTOCOMPLETE.test(f.hints?.autocomplete || "")).length >= 2) return true;
  const onSystem = applicantHost(root.defaultView?.location?.href || "");
  if (own.length >= 2 && onSystem) return true;
  // A gate step on an applicant system's own application address: Jobvite's
  // "Data Consent" page asks only "Location of Residence and Language"
  // before the form (085 E). One box there is the application's first step.
  const href = root.defaultView?.location?.href || "";
  if (own.length === 1 && onSystem && isApplyUrl(href) && GATE_KINDS.has(own[0].kind)) return true;
  // iCIMS's "Enter Your Information" login step: one email box and nothing
  // else is a form to fill (spec 044) — never a job-alert or newsletter
  // sign-up. It's offered for a press only: it never counts as an
  // application, so a step filled by itself (keep filling) never fills it.
  if (onSystem?.name === "iCIMS" && fields.length === 1 && emailBoxField(fields[0]) && !nearSignup(fields[0].el)) return true;
  return isApplication();
}
