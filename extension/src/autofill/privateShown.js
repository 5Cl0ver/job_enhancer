// A page photo never shows a private box's text (spec 092). Apply with
// Claude's page photos and "Report a problem here" take a picture of the
// visible page; no text scrub can clean a picture. So right before a
// picture, every box that holds something private (a Social Security number
// whatever the box is called, or a box whose words ask for a secret) has its
// TEXT made invisible, and it is put back right after. Only how the text is
// drawn changes: the box's value is never touched, so the site and the user
// see no change.
//
// PURE but for the document handed in: unit-tested in test/ssn-092.spec.js.
import { secretField } from "./classify/secrets.js";
import { privateElement, privateText, typedBoxes } from "./privateBox.js";

const HIDE = [
  ["color", "transparent"],
  ["-webkit-text-fill-color", "transparent"],
  ["text-shadow", "none"],
  ["caret-color", "transparent"],
];
// Put back by itself if the picture's "done" never arrives.
const PUT_BACK_MS = 4000;

let hidden = []; // [element, [[property, value, priority]...]]
let timer = null;

const valueOf = (el) => {
  try {
    if (typeof el.value === "string") return el.value;
    if (el.isContentEditable) return String(el.textContent || "");
  } catch {
    /* a foreign element */
  }
  return "";
};

/**
 * The boxes whose text a picture must not show.
 * @param {Array<{el?: Element, question?: string}>} fields  the scanned boxes
 * @param {Document} doc
 * @param {(el: Element) => string} [questionOf]  a box's words, for a box the scan did not keep
 * @returns {Element[]} boxes, and elements whose own text shows a number
 */
export function privateBoxes(fields, doc, questionOf = () => "") {
  const out = new Set();
  for (const f of fields || []) {
    try {
      if (f?.el && secretField(f)) out.add(f.el);
    } catch {
      /* a box gone mid-way */
    }
  }
  // Spec 093: every typing box of the page, open shadow roots included,
  // asked with ALL of its words (its name, its group, its placeholder's
  // drawing), and whatever it holds: nine digits in a box nobody knows, a
  // part of a number typed in three boxes.
  for (const el of doc ? typedBoxes(doc) : []) {
    if (out.has(el)) continue;
    const v = valueOf(el);
    if (!v || v.length > 20000) continue;
    if (privateElement(el, questionOf)) out.add(el);
  }
  // ...and text the page itself prints (a review step showing what was typed).
  try {
    for (const el of doc ? privateText(doc) : []) out.add(el);
  } catch {
    /* a page that cannot be walked: its boxes are still hidden */
  }
  return [...out];
}

/** Put every hidden box's text back as it was drawn. */
export function showPrivate() {
  if (timer) clearTimeout(timer);
  timer = null;
  const n = hidden.length;
  for (const [el, was] of hidden) {
    for (const [prop, value, priority] of was) {
      try {
        if (value) el.style.setProperty(prop, value, priority);
        else el.style.removeProperty(prop);
      } catch {
        /* a box gone mid-way */
      }
    }
  }
  hidden = [];
  return n;
}

/**
 * Make the text of these boxes invisible until `showPrivate()`.
 * @returns {number} how many boxes (never what they hold)
 */
export function hidePrivate(boxes) {
  showPrivate();
  for (const el of boxes || []) {
    if (!el?.style?.setProperty) continue;
    const was = HIDE.map(([prop]) => [prop, el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]);
    for (const [prop, value] of HIDE) el.style.setProperty(prop, value, "important");
    hidden.push([el, was]);
  }
  if (hidden.length) timer = setTimeout(showPrivate, PUT_BACK_MS);
  return hidden.length;
}
