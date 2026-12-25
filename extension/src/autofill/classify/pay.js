// Pay asked on an application vs the job's own pay (spec 052). PURE (no DOM):
// unit-tested in test/fill-answers-052.spec.js.
//
// The profile keeps one yearly pay expectation. It goes in only where it fits:
// never into a box that asks per hour or per month, never for a job paid by
// the hour, never outside the job's own range. Otherwise the box is the
// user's, with a short note that says why.

const HOURLY = /\bhour(ly)?\b|\/\s*h(ou)?r\b|\bper hr\b|\bhr\.? rate\b/i;
const MONTHLY = /\bmonth(ly)?\b|\/\s*mo\b|\bper mo\b/i;
const WEEKLY = /\bweek(ly)?\b|\/\s*wk\b/i;
const DAILY = /\bdaily\b|\bper day\b|\ba day\b|\/\s*day\b|\bday rate\b|\bper diem\b/i;

/** The pay unit a question asks in ("hourly" / "daily" / "monthly" / "weekly"), or "" (yearly or not said). */
export function askedUnit(question) {
  const q = String(question || "");
  if (HOURLY.test(q)) return "hourly";
  if (DAILY.test(q)) return "daily";
  if (MONTHLY.test(q)) return "monthly";
  if (WEEKLY.test(q)) return "weekly";
  return "";
}

/** The profile's pay is kept in US dollars (application_profile.desired_salary). */
export const PROFILE_CURRENCY = "USD";

// Currencies a question or a job names. "$" alone is the profile's dollars;
// "C$", "A$", "CA$"… are not.
const CURRENCIES = [
  ["CAD", /\bCAD\b|\bC\$|\bCA\$|canadian dollars?/i],
  ["AUD", /\bAUD\b|\bA\$|\bAU\$|australian dollars?/i],
  ["NZD", /\bNZD\b|\bNZ\$/i],
  ["EUR", /\bEUR\b|€|\beuros?\b/i],
  ["GBP", /\bGBP\b|£|\bpounds? sterling\b/i],
  ["INR", /\bINR\b|₹|\brupees?\b/i],
  ["JPY", /\bJPY\b|¥|\byen\b/i],
  ["CHF", /\bCHF\b|swiss francs?/i],
  ["MXN", /\bMXN\b|mexican pesos?/i],
  ["SGD", /\bSGD\b|\bS\$/i],
  ["USD", /\bUSD\b|\bUS\$|\bU\.S\. dollars?\b|\bus dollars?\b/i],
];

/** The currency a question asks in ("CAD"), or "" when it doesn't say. */
export function askedCurrency(question) {
  const q = String(question || "");
  return CURRENCIES.find(([, re]) => re.test(q))?.[0] || "";
}

/** A saved job's currency as a code ("cad" → "CAD"), "" when not known. */
function currencyOf(c) {
  const t = String(c || "").trim();
  return /^[a-z]{3}$/i.test(t) ? t.toUpperCase() : askedCurrency(t);
}

/** A pay amount: 95000, "95,000", "$90k" (90,000), "1.2M"; null when none. */
export function payAmount(v) {
  const m = /(\d[\d,]*(?:\.\d+)?)\s*([kKmM])?\b/.exec(String(v ?? ""));
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, "")) * (/k/i.test(m[2] || "") ? 1000 : /m/i.test(m[2] || "") ? 1_000_000 : 1);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const PERIODS = { hourly: "an hour", weekly: "a week", monthly: "a month", yearly: "a year" };

/** "hourly" / "weekly" / "monthly" / "yearly" from a saved job's period words, or "". */
function periodOf(p) {
  const t = String(p || "").toLowerCase();
  if (/hour/.test(t)) return "hourly";
  if (/week/.test(t)) return "weekly";
  if (/month/.test(t)) return "monthly";
  if (/year|annual/.test(t)) return "yearly";
  return "";
}

/**
 * The job's pay as the saved job has it: `{min, max, period}` where period is
 * "hourly", "weekly", "monthly" or "yearly". A job saved with no period but a
 * pay under 1,000 is paid by the hour ("$28–$38").
 */
export function jobPay(pay) {
  if (!pay) return null;
  const min = payAmount(pay.min);
  const max = payAmount(pay.max);
  if (!min && !max) return null;
  const period = periodOf(pay.period) || ((max || min) < 1000 ? "hourly" : "yearly");
  return { min, max, period, currency: currencyOf(pay.currency) };
}

const money = (n) => `$${Math.round(n).toLocaleString("en-US")}`;

/** "$28–$38 an hour", "$90,000–$110,000 a year", "from $4,000 a month". */
export function payText(pay) {
  const p = jobPay(pay);
  if (!p) return "";
  const unit = PERIODS[p.period];
  if (p.min && p.max && p.min !== p.max) return `${money(p.min)}–${money(p.max)} ${unit}`;
  if (p.min && p.max) return `${money(p.min)} ${unit}`;
  return p.min ? `from ${money(p.min)} ${unit}` : `up to ${money(p.max)} ${unit}`;
}

/**
 * Why the profile's yearly pay expectation must not go in this box, or null
 * when it fits. `expectation`: the profile's pay (a year); `pay`: the saved
 * job's ({min, max, period}), if known; `question`: the box's words.
 * @returns {{note: string} | null}
 */
export function payMismatch(expectation, pay, question) {
  const want = payAmount(expectation);
  if (!want) return null;
  const mine = `Your saved pay is ${money(want)} a year`;
  const unit = askedUnit(question);
  const by = { hourly: "by the hour", daily: "by the day", monthly: "by the month", weekly: "by the week" };
  if (unit) return { note: `It asks for pay ${by[unit]}. ${mine}.` };
  // Another currency than the profile's dollars (spec 053): never converted.
  const asked = askedCurrency(question);
  if (asked && asked !== PROFILE_CURRENCY) return { note: `It asks for pay in ${asked}. ${mine} (${PROFILE_CURRENCY}).` };
  const p = jobPay(pay);
  if (!p) return null;
  if (p.currency && p.currency !== PROFILE_CURRENCY) return { note: `This job pays in ${p.currency}. ${mine} (${PROFILE_CURRENCY}).` };
  // Paid by the hour, week or month: a yearly pay never goes in.
  if (p.period !== "yearly") return { note: `This job pays ${payText(p)}. ${mine}.` };
  if ((p.max && want > p.max) || (p.min && want < p.min)) return { note: `This job pays ${payText(p)}. ${mine}.` };
  return null;
}

/**
 * May the profile's yearly pay go in this box (spec 053)? Only when it
 * surely fits: the box doesn't ask per hour, week or month, AND the job's own
 * pay is known, by the year, with the expectation inside it. A job whose pay
 * isn't known here (no saved job linked, or none on its listing) is the
 * user's: a number typed on its own may be far off the role's pay (0.58.0
 * put 95,000 into a box for a $170,000 role). No pay saved: nothing to fill.
 * @returns {{fill: true} | {fill: false, note: string}}
 */
export function payDecision(expectation, pay, question) {
  const want = payAmount(expectation);
  if (!want) return { fill: false, note: "No pay saved in your profile." };
  const off = payMismatch(expectation, pay, question);
  if (off) return { fill: false, note: off.note };
  if (!jobPay(pay)) return { fill: false, note: `This job's pay isn't known here, so your saved pay (${money(want)} a year) isn't filled by itself.` };
  return { fill: true };
}
