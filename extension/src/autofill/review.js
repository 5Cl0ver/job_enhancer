// An application's "Review your application" page (spec 056 B2): a summary
// with no boxes, so nothing is filled there — but an old draft's answers
// (a past name, an old salary) show on it. Read it, and list what differs
// from the profile as "check this". Read-only: nothing on the page changes.
//
// ADP Workforce Now's review step (selfReviewView): Personal Information rows
// each beside an icon (user, action-email, phone, home), then the Questions
// as label + answer pairs.
// PURE (DOM in, plain data out).

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const ICON_KEY = { user: "name", "action-email": "email", phone: "phone", home: "address" };
const LABEL = { name: "Name", email: "Email", phone: "Phone", address: "Address" };
// A pay question: "Desired salary", "Salary requirements", "Expected pay".
const PAY_QUESTION = /\b(salary|compensation|desired (pay|wage|rate)|expected (pay|wage|rate)|pay (expectation|requirement)s?)\b/i;

/**
 * The review page's rows, or null when this isn't one.
 * @param {Document} doc
 * @returns {null | {rows: Array<{key: string, label: string, value: string}>}}
 */
export function readReview(doc) {
  const view = doc.querySelector('[data-view-name="selfReviewView"]');
  if (!view) return null;
  const rows = [];
  for (const row of view.querySelectorAll(".self-review-content-personalInfo")) {
    const key = ICON_KEY[row.querySelector("sdf-icon")?.getAttribute("icon") || ""];
    const value = clean(row.querySelector("span")?.textContent);
    if (key && value) rows.push({ key, label: LABEL[key], value });
  }
  for (const q of view.querySelectorAll(".self-review-content-question")) {
    const label = clean(q.querySelector(".self-review-content-question-label")?.textContent).replace(/\s*\*$/, "");
    const value = clean(q.querySelector(".self-review-content-question-answer")?.textContent);
    if (!label) continue;
    rows.push({ key: PAY_QUESTION.test(label) ? "desired_salary" : "question", label, value });
  }
  return { rows };
}

const words = (s) =>
  ` ${clean(s)
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")} `;
const digits = (s) => String(s ?? "").replace(/\D/g, "");
// "+1 (503) 555-0142" and "503-555-0142" are one number.
const phoneDigits = (s) => {
  const d = digits(s);
  return d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
};
// Street words as addresses shorten them ("Street" / "St").
const STREET = { street: "st", avenue: "ave", road: "rd", drive: "dr", boulevard: "blvd", lane: "ln", court: "ct", place: "pl", apartment: "apt", suite: "ste", north: "n", south: "s", east: "e", west: "w", northeast: "ne", northwest: "nw", southeast: "se", southwest: "sw", highway: "hwy", parkway: "pkwy", terrace: "ter", circle: "cir" };
const street = (s) =>
  words(s)
    .split(" ")
    .map((w) => STREET[w] || w)
    .join(" ");
// "$60,000.00", "60000", "65k" → 60000 / 60000 / 65000; null when no amount.
function amount(s) {
  const m = String(s ?? "").replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(k)?\b/i);
  if (!m) return null;
  return Math.round(Number(m[1]) * (m[2] ? 1000 : 1));
}

/**
 * What on the review page differs from the profile. Only rows the profile has
 * an answer for; a blank ("-") answer isn't a different one. Each item is
 * read-only (`readonly`): the page's Edit changes it, never Job Catcher.
 * @param {{rows: Array<{key: string, label: string, value: string}>}} review
 * @param {Record<string, string[]>} values the profile's answers (Copy.values)
 * @returns {Array<{id: string, label: string, kind: string, value: string, want: string, readonly: true}>}
 */
export function reviewChecks(review, values = {}) {
  const one = (k) => clean((values[k] || [])[0]);
  const out = [];
  const add = (id, label, value, want) => out.push({ id: `review:${id}`, label, kind: "text", value, want, readonly: true });
  let phones = 0;
  let questions = 0;
  for (const row of review?.rows || []) {
    const v = row.value;
    if (!v || v === "-") continue;
    if (row.key === "name") {
      const want = one("full_name");
      if (want && words(v) !== words(want)) add("name", row.label, v, want);
    } else if (row.key === "email") {
      const want = one("email");
      if (want && v.toLowerCase() !== want.toLowerCase()) add("email", row.label, v, want);
    } else if (row.key === "phone") {
      const n = phones++;
      const want = one("phone");
      if (want && phoneDigits(v) !== phoneDigits(want)) add(`phone:${n}`, row.label, v, want);
    } else if (row.key === "address") {
      const want = addressWant(values);
      if (want && !addressAgrees(v, values)) add("address", row.label, v, want);
    } else if (row.key === "desired_salary") {
      const n = questions++;
      const want = one("desired_salary");
      const page = amount(v);
      if (want && page != null && amount(want) != null && page !== amount(want)) add(`q:${n}`, row.label, v, want);
    }
  }
  return out;
}

/** The profile's address as one line ("12 Elm St, Apt 3, Harborview, OR 97000"). */
function addressWant(values) {
  const one = (k) => clean((values[k] || [])[0]);
  const place = [one("state"), one("postal_code")].filter(Boolean).join(" ");
  return [one("address_line1"), one("city"), place].filter(Boolean).join(", ");
}

/**
 * Does the page's one-line address hold the profile's street, city, state
 * and ZIP? Anything else on it (a county, the country) is the page's own.
 */
function addressAgrees(text, values) {
  const page = street(text);
  const one = (k) => clean((values[k] || [])[0]);
  const line1 = one("address_line1");
  if (line1 && !page.includes(street(line1))) return false;
  const city = one("city");
  if (city && !page.includes(words(city))) return false;
  const zip = digits(one("postal_code")).slice(0, 5);
  if (zip && !digits(text).includes(zip)) return false;
  const states = (values.state || []).map(clean).filter(Boolean);
  if (states.length && !states.some((s) => page.includes(words(s)))) return false;
  return true;
}
