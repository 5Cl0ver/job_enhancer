// 091 climb 2 (Teamtailor: Detectify, Tibber, Storytel): a phone box with
// intl-tel-input's country picker that shows another country's code ("+46")
// was left with "Pick +1 in its list first, then fill again." Job Catcher now
// picks the profile's own country in that list itself, as a person does: it
// opens the picker, clicks the country's row, and the caller reads the code
// back (scan.js `itiDialCode`). A picker it can't set (no such row, several
// countries share the code and the profile's isn't known, a locked picker)
// is left as it is: the note still asks the user.
// Reads and clicks the DOM only (no chrome.*): unit-tested in test/climb2-091.spec.js.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function press(el) {
  const view = el.ownerDocument?.defaultView;
  const Mouse = view?.MouseEvent || MouseEvent;
  for (const type of ["mousedown", "mouseup", "click"]) el.dispatchEvent(new Mouse(type, { bubbles: true, cancelable: true, view }));
}

/** The picker's list (inside the box's wrapper, or the one it names when drawn at the end of the page). */
function listOf(wrap, button) {
  const doc = wrap.ownerDocument;
  for (const n of [button, ...wrap.querySelectorAll("[aria-controls], [aria-owns]")]) {
    const id = n?.getAttribute?.("aria-controls") || n?.getAttribute?.("aria-owns");
    const hit = id ? doc.getElementById(id) : null;
    if (hit?.querySelector?.(".iti__country")) return hit.classList.contains("iti__country-list") ? hit : hit.querySelector(".iti__country-list") || hit;
  }
  return wrap.querySelector(".iti__country-list") || doc.querySelector(".iti--container .iti__country-list");
}

/** The one row for this code: the profile's own country when several share it ("+1": us, ca…), else the only one. */
function rowFor(list, dial, iso) {
  const rows = [...(list?.querySelectorAll?.(`.iti__country[data-dial-code="${dial}"]`) || [])];
  // A "preferred" copy of a country at the top is the same country.
  const byCountry = new Map(rows.map((r) => [String(r.getAttribute("data-country-code") || "").toLowerCase(), r]));
  if (iso && byCountry.has(iso)) return byCountry.get(iso);
  return byCountry.size === 1 ? rows[0] : null;
}

/** The two-letter country a profile's country names, for the countries that share "+1"; "" otherwise. */
export function isoOfCountry(country) {
  const c = String(country || "").trim().toLowerCase().replace(/\./g, "");
  if (/^(the )?(united states( of america)?|usa?|us of a)$/.test(c)) return "us";
  if (c === "canada") return "ca";
  return "";
}

/**
 * Pick a country in intl-tel-input's picker beside this phone box.
 * @param {Element} el the phone box
 * @param {string} dial the calling code's digits ("1")
 * @param {string} [iso] the country's two letters ("us"), when known
 * @returns {Promise<boolean>} a row was clicked (the caller reads the code back)
 */
export async function pickItiCountry(el, dial, iso = "") {
  const wrap = el?.closest?.(".iti");
  if (!wrap || !/^\d{1,4}$/.test(String(dial || ""))) return false;
  const button = wrap.querySelector(".iti__selected-country, .iti__selected-flag");
  if (!button || button.disabled || button.getAttribute("aria-disabled") === "true" || el.disabled || el.readOnly) return false;
  const open = () => button.getAttribute("aria-expanded") === "true";
  // A list with no row for it: never opened at all.
  let list = listOf(wrap, button);
  if (list && list.querySelector(".iti__country") && !rowFor(list, dial, iso)) return false;
  if (!open()) press(button);
  let row = null;
  for (let i = 0; i < 10 && !row; i++) {
    await sleep(50);
    list = listOf(wrap, button);
    row = rowFor(list, dial, iso);
  }
  if (!row) {
    if (open()) press(button); // closed again: nothing is left hanging open
    return false;
  }
  row.dispatchEvent(new (el.ownerDocument?.defaultView?.MouseEvent || MouseEvent)("mouseover", { bubbles: true }));
  press(row);
  await sleep(50);
  if (open()) press(button);
  return true;
}
