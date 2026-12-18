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

// ---- The profile's own calling code (087 PR 5, T502) -----------------------
// A phone picker gets the profile's code, not only a US one: from the
// profile's phone country ("GB", "United Kingdom", "+44"), else the "+44" its
// number starts with, else its home country. A code that can't be told is
// none (the picker stays the user's: "Pick your phone's country code first").

/** ISO code → [calling code, the country's usual name]. */
const CALLING_CODES = {
  US: ["1", "United States"], CA: ["1", "Canada"], PR: ["1", "Puerto Rico"], GB: ["44", "United Kingdom"], IE: ["353", "Ireland"],
  DE: ["49", "Germany"], FR: ["33", "France"], ES: ["34", "Spain"], IT: ["39", "Italy"], NL: ["31", "Netherlands"],
  BE: ["32", "Belgium"], CH: ["41", "Switzerland"], AT: ["43", "Austria"], SE: ["46", "Sweden"], NO: ["47", "Norway"],
  DK: ["45", "Denmark"], FI: ["358", "Finland"], PL: ["48", "Poland"], PT: ["351", "Portugal"], CZ: ["420", "Czech Republic"],
  RO: ["40", "Romania"], GR: ["30", "Greece"], UA: ["380", "Ukraine"], TR: ["90", "Turkey"], IL: ["972", "Israel"],
  AE: ["971", "United Arab Emirates"], SA: ["966", "Saudi Arabia"], EG: ["20", "Egypt"], ZA: ["27", "South Africa"], NG: ["234", "Nigeria"],
  KE: ["254", "Kenya"], IN: ["91", "India"], PK: ["92", "Pakistan"], CN: ["86", "China"], HK: ["852", "Hong Kong"],
  TW: ["886", "Taiwan"], JP: ["81", "Japan"], KR: ["82", "South Korea"], SG: ["65", "Singapore"], MY: ["60", "Malaysia"],
  ID: ["62", "Indonesia"], PH: ["63", "Philippines"], TH: ["66", "Thailand"], VN: ["84", "Vietnam"], AU: ["61", "Australia"],
  NZ: ["64", "New Zealand"], MX: ["52", "Mexico"], BR: ["55", "Brazil"], AR: ["54", "Argentina"], CO: ["57", "Colombia"],
  CL: ["56", "Chile"], PE: ["51", "Peru"],
};
const NAMES = new Map(Object.entries(CALLING_CODES).map(([iso, [, name]]) => [name.toLowerCase(), iso]));
for (const [alias, iso] of [["usa", "US"], ["united states of america", "US"], ["u.s.", "US"], ["u.s.a.", "US"], ["uk", "GB"], ["great britain", "GB"], ["england", "GB"], ["the netherlands", "NL"], ["holland", "NL"], ["korea", "KR"], ["republic of korea", "KR"], ["czechia", "CZ"], ["uae", "AE"], ["deutschland", "DE"]]) NAMES.set(alias, iso);
const CODES = new Set(Object.values(CALLING_CODES).map(([code]) => code));

/** A country (ISO code, name, "+44", "44") → its ISO code, or "". */
export function countryIso(v) {
  const s = String(v ?? "").trim();
  if (!s) return "";
  if (/^[a-z]{2}$/i.test(s) && CALLING_CODES[s.toUpperCase()]) return s.toUpperCase();
  return NAMES.get(s.toLowerCase().replace(/\s*\(.*?\)\s*/g, "").trim()) || "";
}

/** The calling code ("44") a value names: "+44", "44", "GB", "United Kingdom (+44)"; "" when none. */
export function dialOf(v) {
  const s = String(v ?? "").trim();
  const plus = /\+\s?(\d{1,4})\b/.exec(s);
  if (plus) return plus[1];
  if (/^\d{1,4}$/.test(s) && CODES.has(s)) return s;
  const iso = countryIso(s);
  return iso ? CALLING_CODES[iso][0] : "";
}

/** The code a number written with "+" starts with ("+44 20 …" → "44"), only a known one; "" otherwise. */
export function numberDial(phone) {
  const s = String(phone ?? "").trim();
  if (!s.startsWith("+")) return "";
  const digits = s.replace(/\D/g, "");
  for (const n of [1, 2, 3]) if (CODES.has(digits.slice(0, n))) return digits.slice(0, n);
  return "";
}

/**
 * The profile's own calling code: its phone country, else the code its
 * number starts with, else its home country's. "" when none can be told.
 * @param {{phone_country?: string, phone?: string, country?: string}} p
 */
export function profileDial(p) {
  return dialOf(p?.phone_country) || numberDial(p?.phone) || dialOf(p?.country) || "";
}

/**
 * The ways a code picker words the profile's code, most exact first
 * ("United Kingdom (+44)", "United Kingdom", "+44 United Kingdom", "+44").
 * The bare "+44" counts only where one choice alone has it (matchOption).
 * @param {string} code digits
 * @param {string} [iso] the country, when known (two countries share "+1")
 */
export function dialForms(code, iso = "") {
  if (!code) return [];
  const name = (iso && CALLING_CODES[iso]?.[0] === code ? CALLING_CODES[iso][1] : "") || (Object.values(CALLING_CODES).filter(([c]) => c === code).length === 1 ? Object.values(CALLING_CODES).find(([c]) => c === code)[1] : "");
  return name ? [`${name} (+${code})`, name, `${name} +${code}`, `+${code} ${name}`, `+${code}`] : [`+${code}`];
}
