// Is this element a private box? (spec 093)
//
// The fill engine reads a page's boxes through the scan (scan.js) and asks
// secretField about each. Other readers walk the page by themselves: the
// page photo, the saved page, the memory of what the user typed. Before
// 093 each of them had a rule of its own, each with different holes (one
// read the label only, one the aria-label too, none the name or the group).
// This is the one way for all of them: an element is turned into the same
// kind of box the scan makes, with ALL of its words, and asked the same
// question.
//
// Fails CLOSED: an element that cannot be read is private.
import { secretField, secretValueIn } from "./classify/secrets.js";
import { hasSsnShape, idBoxWords, scrubOut } from "./classify/ssn.js";
import { elementHints, groupTitle, helpText, questionFor, sectionHeading } from "./scan.js";

const safe = (fn) => {
  try {
    return String(fn() || "");
  } catch {
    return "";
  }
};

const kindOf = (el) => {
  const tag = String(el.tagName || "").toUpperCase();
  if (tag === "TEXTAREA") return "textarea";
  if (tag === "INPUT") return "text";
  return "editable";
};

/** An element as the box the scan would make of it: its question and every hint. */
export function boxOf(el, questionOf = questionFor) {
  return {
    el,
    kind: kindOf(el),
    question: safe(() => questionOf(el)) || safe(() => questionFor(el)),
    hints: { ...elementHints(el), group: safe(() => groupTitle(el)), section: safe(() => sectionHeading(el)), help: safe(() => helpText(el)) },
  };
}

/**
 * What kind of secret this element holds or asks for ("" when none): by all
 * of its words, by its HTML, and by what it holds right now.
 */
export function privateElement(el, questionOf) {
  try {
    return secretField(boxOf(el, questionOf));
  } catch {
    return "private";
  }
}

/**
 * Is what the user typed in this box never remembered, not even for this
 * tab (spec 093)? A password box; a box any of whose words (label, name, id,
 * group, placeholder) asks for a secret; a box that holds a Social Security
 * number. A box that cannot be read is never remembered.
 */
export function privateEdit(el, value, questionOf = questionFor) {
  if (String(el?.getAttribute?.("type") || "").toLowerCase() === "password") return true;
  try {
    const box = boxOf(el, questionOf);
    return !!secretField(box) || secretValueIn(box, value);
  } catch {
    return true;
  }
}

// Boxes the user types in (a tick box or a file box holds no typed text).
const NOT_TYPED = /^(hidden|checkbox|radio|file|submit|button|reset|image|range|color)$/i;
const TYPED = 'input, textarea, [contenteditable]:not([contenteditable="false"])';

/** Every typing box under a root, open shadow roots included. */
export function typedBoxes(root, getShadow = (el) => el.shadowRoot || null) {
  const out = [];
  const visit = (node, depth) => {
    let all = [];
    try {
      all = Array.from(node.querySelectorAll?.("*") || []);
    } catch {
      all = [];
    }
    for (const el of all) {
      let typed = false;
      try {
        typed = el.matches?.(TYPED) && !(el.tagName === "INPUT" && NOT_TYPED.test(el.getAttribute("type") || ""));
      } catch {
        typed = false;
      }
      if (typed) out.push(el);
      const shadow = depth < 8 ? getShadow(el) : null;
      if (shadow) visit(shadow, depth + 1);
    }
  };
  visit(root, 0);
  return out;
}

const DIGITS4 = /(?:\d\D{0,3}){3}\d/;

/**
 * Elements whose own TEXT shows a Social Security number (a review step
 * that prints what was typed: "<dt>Social Security Number</dt><dd>...</dd>"):
 * the number's own element when the text is one by itself, and the value
 * beside a label that names an ID.
 */
export function privateText(root, getShadow = (el) => el.shadowRoot || null) {
  const out = new Set();
  const ownText = (el) => {
    let t = "";
    for (const n of el.childNodes || []) if (n.nodeType === 3) t += n.nodeValue;
    return t.trim();
  };
  const visit = (node, depth) => {
    let all = [];
    try {
      all = Array.from(node.querySelectorAll?.("*") || []);
    } catch {
      all = [];
    }
    for (const el of all) {
      const tag = el.tagName;
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEMPLATE") continue;
      const shadow = depth < 8 ? getShadow(el) : null;
      if (shadow) visit(shadow, depth + 1);
      const text = ownText(el);
      if (!text || text.length > 2000 || !/\d|[xX*#•●]{3}/.test(text)) continue;
      if (hasSsnShape(text) || scrubOut(text) !== text) {
        out.add(el);
        continue;
      }
      // "Social Security Number" in one cell, the value in the next.
      if (!DIGITS4.test(text) || text.length > 40) continue;
      const before = el.previousElementSibling || el.parentElement?.previousElementSibling;
      const label = before ? String(before.textContent || "").trim().slice(0, 200) : "";
      if (label && idBoxWords(label)) out.add(el);
    }
  };
  visit(root, 0);
  return [...out];
}
