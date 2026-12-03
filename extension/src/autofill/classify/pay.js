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

/** The pay unit a question asks in ("hourly" / "monthly" / "weekly"), or "" (yearly or not said). */
export function askedUnit(question) {
  const q = String(question || "");
  if (HOURLY.test(q)) return "hourly";
  if (MONTHLY.test(q)) return "monthly";
  if (WEEKLY.test(q)) return "weekly";
  return "";
}

const num = (v) => {
  const n = Number(String(v ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * The job's pay as the saved job has it: `{min, max, period}` where period is
 * "hourly" or "yearly". A job saved with no period but a pay under 1,000 is
 * paid by the hour ("$28–$38").
 */
export function jobPay(pay) {
  if (!pay) return null;
  const min = num(pay.min);
  const max = num(pay.max);
  if (!min && !max) return null;
  const hourly = pay.period === "hourly" || (pay.period !== "yearly" && (max || min) < 1000);
  return { min, max, period: hourly ? "hourly" : "yearly" };
}

const money = (n) => `$${Math.round(n).toLocaleString("en-US")}`;

/** "$28–$38 an hour", "$90,000–$110,000 a year", "from $50,000 a year". */
export function payText(pay) {
  const p = jobPay(pay);
  if (!p) return "";
  const unit = p.period === "hourly" ? "an hour" : "a year";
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
  const want = num(expectation);
  if (!want) return null;
  const mine = `Your saved pay is ${money(want)} a year`;
  const unit = askedUnit(question);
  if (unit) return { note: `It asks for pay ${unit === "hourly" ? "by the hour" : unit === "monthly" ? "by the month" : "by the week"}. ${mine}.` };
  const p = jobPay(pay);
  if (!p) return null;
  if (p.period === "hourly") return { note: `This job pays ${payText(p)}. ${mine}.` };
  if ((p.max && want > p.max) || (p.min && want < p.min)) return { note: `This job pays ${payText(p)}. ${mine}.` };
  return null;
}
