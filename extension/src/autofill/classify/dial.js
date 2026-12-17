// 085-E round 2 (bunq, Recruitee): the country code a phone box's OWN
// separate code picker shows right now ("Country code: Netherlands +31"), read
// live from the page each time the phone's decision is made, so a picker Job
// Catcher just set to the profile's code counts, and one it couldn't set
// ("+31" still) keeps the US number out of the box (precedence.js gate).
// intl-tel-input has its own reader (scan.js `itiDialCode`).
// Reads the DOM only (no chrome.*): unit-tested in test/round2-085e.spec.js.

const CONTROLS = "input:not([type=hidden]), select, button, [role=combobox]";
const DIGITS = /\+\s?(\d{1,4})\b/;

const text = (n) => String(n?.textContent ?? "").replace(/\s+/g, " ").trim();

/** What a control shows: a list's chosen option, else its text, value or label. */
function shown(c) {
  if (c.tagName === "SELECT") {
    const o = c.options?.[c.selectedIndex];
    return [text(o), o?.value, c.getAttribute("aria-label")].filter(Boolean).join(" ");
  }
  return [text(c), c.value, c.getAttribute("aria-label"), c.getAttribute("title")].filter(Boolean).join(" ");
}

/**
 * The code (digits, "31") a separate code picker beside this phone box shows
 * now; null when none shows a code (no picker, one showing nothing yet, as
 * Dayforce's empty "Country dialing code": typed as before), or the box is
 * intl-tel-input's (read elsewhere). Only the box and its picker alone
 * count (3 levels up at most).
 * @param {Element|null|undefined} el
 * @returns {string|null}
 */
export function pickerDial(el) {
  if (!el || typeof el.closest !== "function" || el.closest(".iti")) return null;
  let box = el.parentElement;
  let named = null;
  for (let hop = 0; box && hop < 3; hop++, box = box.parentElement) {
    const controls = [...box.querySelectorAll(CONTROLS)];
    if (controls.length > 2) break; // more than the picker and the box: a form row, not the phone's own pair
    for (const c of controls) {
      // Only a picker (a button, a list), never another question's box.
      if (c === el || (c.tagName === "INPUT" && c.getAttribute("role") !== "combobox")) continue;
      const t = shown(c);
      if (t.length > 120) continue;
      const m = DIGITS.exec(t);
      if (m) return m[1];
      // react-phone-number-input (085-E round 3, Channable's Recruitee):
      // "Select country calling code: Netherlands", a country but no digits.
      if (named == null) named = namedDial(c);
    }
  }
  // The box's own "+31" in front (react-phone-number-input's international
  // box): the code it holds now, else the country its button names.
  return ownDial(el) ?? named;
}

/** Is this react-phone-number-input's box (it keeps the "+code" in front of what it holds)? */
function phoneInputBox(el) {
  try {
    return !!el && (/\bPhoneInputInput\b/.test(el.getAttribute?.("class") || "") || !!el.closest?.(".PhoneInput"));
  } catch {
    return false;
  }
}

/** Countries whose calling code is +1 (the only ones read by name). */
const PLUS_ONE = /^(the\s+)?(united states( of america)?|usa?|u\.s\.a?\.?|canada|puerto rico)$/i;
const CALLING = /\bcalling code\b\s*:?\s*(.+?)\s*$/i;

/**
 * The code a picker that names its country shows ("Select country calling
 * code: Netherlands"): "1" for a +1 country, "" for any other (a code is
 * shown that isn't read here: never typed over), null when it names none
 * ("International", or no "calling code" label at all).
 */
function namedDial(c) {
  const label = [c.getAttribute?.("aria-label"), c.getAttribute?.("title")].find((x) => CALLING.test(String(x || "")));
  let name = label ? CALLING.exec(label)[1] : "";
  if (!name && c.tagName === "SELECT" && /PhoneInputCountry/.test(c.className || "")) name = text(c.options?.[c.selectedIndex]);
  name = String(name || "").replace(/\(.*?\)/g, "").trim();
  if (!name || /^international$/i.test(name)) return null;
  return PLUS_ONE.test(name) ? "1" : "";
}

/**
 * The code a phone box holds in front of its own value now ("+31", "+1 503…"),
 * digits only; null when it holds none.
 * @param {Element|null|undefined} el
 */
export function ownDial(el) {
  if (!phoneInputBox(el)) return null;
  const m = /^\+\s?(\d{1,4})(?=$|[\s.()-])/.exec(String(el?.value ?? "").trim());
  return m ? m[1] : null;
}
