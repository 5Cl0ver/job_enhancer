// Spec 084 (T031, SC-001): the question bank on the NEW path, the one Job
// Catcher takes when the user's answer matcher is on. Per bank question:
// the local match (profile/match.js, the server's own index for a user with
// no wordings: test/fixtures/match-index.json), else the server's recorded
// answer (resolve_084.json, written by backend test_profile_matcher_bank.py),
// then values.js, the legacy layer (today's resolve(), D52) and the kept
// gate(), all through profile/resolveClient.js as the page runs them. The
// scorer (score-lib.js) then writes and judges the box exactly as it does
// for today's path. Nothing here changes how Job Catcher fills.
//
// The applicant is the bank's own (meanings.js), their legacy profile
// turned into the career profile's `fields` the way 083's import keeps it:
// one answer per catalog field whose legacy key the profile has, plus the
// derived ones (full name, location, citizen or resident, unrestricted, pay
// period). Every answer is confirmed (the store's owner confirmed them);
// nothing the profile doesn't say is made up.
import { readFileSync } from "node:fs";
import { createResolveClient } from "../../src/autofill/profile/resolveClient.js";
import { resolve } from "../../src/autofill/resolve.js";

const INDEX = JSON.parse(readFileSync(new URL("../fixtures/match-index.json", import.meta.url), "utf8")).index;
const RESOLVED = JSON.parse(readFileSync(new URL("./resolve_084.json", import.meta.url), "utf8"));
// Worked out by the server, never stored (083 D20): made below from what they come from.
const DERIVED = new Set(["contact.full_name", "address.location", "auth.citizen_or_resident", "auth.unrestricted", "pay.period", "exp.skills", "app.today_date", "age.years"]);

const yesNo = (v) => (v === true ? "Yes" : v === false ? "No" : null);
const entry = (value, value_text, source = "you") => ({ value, value_text, source, confirmed: true, scope: "everywhere", company_key: null });

/** The career profile's `fields` for a legacy profile (meanings.js shape). */
export function careerFields(p) {
  const out = {};
  for (const [key, f] of Object.entries(INDEX.fields)) {
    if (!f.legacy_key || DERIVED.has(key)) continue;
    const v = p[f.legacy_key];
    if (v == null || v === "") continue;
    if (f.type === "yes_no") {
      if (typeof v === "boolean") out[key] = entry(v, yesNo(v));
    } else if (f.type === "money") {
      const amount = Number(String(v).replace(/[^\d.]/g, ""));
      if (amount > 0) out[key] = entry({ amount, currency: "USD", period: "year" }, `${amount.toLocaleString("en-US")} USD a year`);
    } else if (typeof v === "string" || typeof v === "number") out[key] = entry(String(v), String(v));
  }
  const val = (k) => out[k]?.value;
  const name = [val("contact.first_name"), val("contact.last_name")].filter(Boolean).join(" ");
  if (name) out["contact.full_name"] = entry(name, name, "derived");
  const place = [val("address.city"), val("address.state")].filter(Boolean).join(", ");
  if (place) out["address.location"] = entry(place, place, "derived");
  if (val("auth.citizen") === true) out["auth.citizen_or_resident"] = entry(true, "Yes", "derived");
  const auth = val("auth.authorized");
  const sponsor = val("auth.sponsorship");
  const free = auth === false || sponsor === true ? false : auth === true && sponsor === false ? true : null;
  if (free != null) out["auth.unrestricted"] = entry(free, yesNo(free), "derived");
  if (out["pay.expected"]) out["pay.period"] = entry("Yearly", "Yearly", "derived");
  return out;
}

const missing = new Set();

/**
 * Boxes today's path answers right that the new path leaves for a reason
 * the spec itself gives, each looked at by hand: the bank id (`@applicant`
 * for a trick) → the reason the box is left with. Any other box left where
 * today's path is right counts against the new path.
 */
export const SPEC_LEAVES = {
  // "I am authorized to work in the United States for any employer": work
  // authorization or unrestricted work, within 0.05 of each other (D26 rule
  // 2), so the user picks in "Which is this?".
  "work_authorized-120": "unsure_match",
  // Applicant B needs sponsorship: whether they count as authorized depends
  // on the employer, so it's theirs (D51, the sponsorship note).
  "trick-119@B": "no_answer",
};

/** The results left for a reason in SPEC_LEAVES (`who`: the trick applicant). */
export function specLeaves(results, who = "") {
  return results.filter((r) => r.verdict === "left" && SPEC_LEAVES[who ? `${r.id}@${who}` : r.id] === r.why).map((r) => r.id);
}

/**
 * The new path for the scorer: `copy(copy, profile)` adds the career
 * profile to the fill's copy; `decide(field, copy, item)` is the decision
 * the page makes for the box (the server's word replayed for `item.id`).
 */
export const PATH_084 = {
  name: "084",
  copy(copy, profile) {
    return { ...copy, matcher: { mode: "on", index_etag: null, ai: "off" }, fields: careerFields(profile), job_fields: [], needs_confirm: [] };
  },
  async decide(field, copy, item) {
    const rec = RESOLVED.answers[item.id];
    if (!rec) missing.add(item.id);
    const said = rec || { field_key: null, decision: "fallback", layer: null, transform: null };
    const send = async (msg) => (msg?.type === "resolveQuestions" ? { ok: true, ai: "off", matches: msg.questions.map((q) => ({ id: q.id, score: 0, runner_up: null, ai: null, answer: null, ...said })) } : null);
    const client = createResolveClient({ send, index: INDEX, site: "bank.example", system: "generic", company: RESOLVED.company || null, ai: false });
    client.start([field]);
    await client.wait();
    return client.decide(field, copy, () => resolve(field, copy));
  },
  /** Bank ids the recording didn't have (a stale resolve_084.json). */
  missing: () => [...missing],
};
