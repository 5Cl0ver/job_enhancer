// @vitest-environment happy-dom
// Spec 084 T029 (contracts/extension-messages.md section 5, contracts/api.md
// section 5, research D42): in `shadow` the page fills exactly as today,
// then one report per page goes to the background with no values, a
// cleaned wording only where the two paths disagree, and none for a
// sensitive field or a wording the app never sends. The background drops
// the report until PR 4's endpoint exists. Invented applicant only.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { cleanRecord } from "../src/autofill/fillRecord.js";
import { cleanQuestion } from "../src/autofill/profile/clean.js";
import { SHADOW_MAX, legacyWord, mayShare, rowOf, runShadow } from "../src/autofill/profile/shadow.js";
import { readIndex } from "../src/autofill/profile/matchIndex.js";
import { createSession } from "../src/autofill/session.js";

const here = dirname(fileURLToPath(import.meta.url));
const INDEX = JSON.parse(readFileSync(join(here, "fixtures", "match-index.json"), "utf8")).index;
const background = readFileSync(join(here, "..", "src", "background.entry.js"), "utf8");
const entry = readFileSync(join(here, "..", "src", "autofill.entry.js"), "utf8");

const EMAIL = "wren@example.com";
const PROFILE = { first_name: "Wren", last_name: "Calloway", city: "Harborview", state: "OR", country: "United States", authorized_to_work: true, requires_sponsorship: false, desired_salary: 91000 };
const FORM = `<form>
  <label for="fn">First name</label><input id="fn" type="text">
  <label for="em">Email</label><input id="em" type="email">
  <label for="ci">Town you live in</label><input id="ci" type="text">
  <label for="wa">Legally authorized to work in the United States</label>
  <select id="wa"><option value="">Select…</option><option>Yes</option><option>No</option></select>
  <label for="sh">Shoe size</label><input id="sh" type="text">
  <label for="pa">Your salary expectations</label><input id="pa" type="text">
  <label for="gd">What is your gender?</label>
  <select id="gd"><option value="">Select…</option><option>Woman</option><option>Man</option><option>Non-binary</option></select>
</form>`;
// The new matcher's word per question: it agrees on the town, and disagrees
// on the others (the shoe size a field today's path doesn't know; work
// authorization, pay and gender read as other fields).
const SERVER = {
  "Town you live in": { field_key: "address.city", layer: "near", score: 0.84, decision: "check" },
  "Legally authorized to work in the United States": { field_key: "auth.sponsorship", layer: "pattern", score: 0.91, decision: "fill" },
  "Shoe size": { field_key: "avail.start_date", layer: "near", score: 0.611, decision: "check" },
  "Your salary expectations": { field_key: "avail.start_date", layer: "near", score: 0.6, decision: "ask" },
  "What is your gender?": { field_key: "avail.start_date", layer: "near", score: 0.6, decision: "ask" },
};
const copy = { values: profileValues(PROFILE, EMAIL, new Date("2026-11-23T12:00:00")), answers: [], taught: [], matcher: { mode: "shadow", index_etag: '"e1"', ai: "off" }, fields: {}, job_fields: [], needs_confirm: [] };

function background_({ fail = false } = {}) {
  const sent = [];
  const send = vi.fn(async (msg) => {
    sent.push(msg);
    if (msg.type === "matcherShadow") return { ok: true, sent: false };
    if (fail) throw new Error("offline");
    return { ok: true, ai: "off", matches: msg.questions.map((q) => ({ id: q.id, transform: null, runner_up: null, ...(SERVER[q.text] || { decision: "fallback", field_key: null, layer: null, score: 0 }) })) };
  });
  return { send, sent };
}

async function filledToday() {
  const doc = new DOMParser().parseFromString(FORM, "text/html");
  const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: () => false });
  await session.fillKnown(copy);
  return { doc, session };
}
const valuesOf = (doc) => [...doc.querySelectorAll("input, select")].map((el) => el.value);

describe("shadow mode (D42)", () => {
  it("the page fills exactly as today, and the report changes nothing on it", async () => {
    const shadow = await filledToday();
    const plain = await filledToday();
    expect(valuesOf(shadow.doc)).toEqual(valuesOf(plain.doc));
    const before = valuesOf(shadow.doc);
    const bg = background_();
    await runShadow({ seen: shadow.session.legacyBoxes(), index: INDEX, send: bg.send, system: "generic", host: "jobs.example", version: "0.83.0" });
    expect(valuesOf(shadow.doc)).toEqual(before);
    const boxes = cleanRecord({ client_record_id: "fr_0123456789ab", host: "jobs.example", boxes: shadow.session.fillOutcomes() }).boxes;
    expect(boxes.some((b) => "match_layer" in b || "field_key" in b)).toBe(false);
  });

  it("one resolve call with the AI off, then one report", async () => {
    const { session } = await filledToday();
    const bg = background_();
    const report = await runShadow({ seen: session.legacyBoxes(), index: INDEX, send: bg.send, system: "generic", host: "jobs.example", version: "0.83.0" });
    const resolves = bg.sent.filter((m) => m.type === "resolveQuestions");
    expect(resolves).toHaveLength(1);
    expect(resolves[0].ai).toBe(false);
    const reports = bg.sent.filter((m) => m.type === "matcherShadow");
    expect(reports).toHaveLength(1);
    expect(reports[0].report).toBe(report);
    expect(report).toMatchObject({ system: "generic", host: "", extension_version: "0.83.0" });
    for (const row of report.boxes) expect(Object.keys(row).sort()).toEqual(["agree", "cleaned", "decision", "field_key", "kind", "layer", "legacy", "score"]);
  });

  it("never the page's company: a wording naming it is dropped, and the host isn't sent", async () => {
    const ready = readIndex(INDEX);
    const seen = { field: { id: "q1", kind: "text", question: "When could you start at Larkspur?" }, legacy: null };
    const m = { field_key: "avail.start_date", decision: "check", layer: "near", score: 0.6 };
    expect(rowOf(seen, m, ready, new Map(), "Larkspur Labs, Inc.").cleaned).toBe(null);
    expect(rowOf(seen, m, ready, new Map(), "Acme").cleaned).toBe(cleanQuestion(seen.field.question));
    const { session } = await filledToday();
    const bg = background_();
    const report = await runShadow({ seen: session.legacyBoxes(), index: INDEX, send: bg.send, system: "generic", host: "larkspur.wd5.myworkdayjobs.com", company: "Larkspur" });
    expect(report.host).toBe("");
    expect(JSON.stringify(report)).not.toMatch(/larkspur/i);
  });

  it("holds no value", async () => {
    const { session } = await filledToday();
    const bg = background_();
    const report = await runShadow({ seen: session.legacyBoxes(), index: INDEX, send: bg.send, system: "generic", host: "jobs.example" });
    const text = JSON.stringify(report);
    for (const v of ["Wren", EMAIL, "Harborview", "91000", "91,000", "Calloway"]) expect(text).not.toContain(v);
  });

  it("a cleaned wording only where the two paths disagree", async () => {
    const { session } = await filledToday();
    const bg = background_();
    const report = await runShadow({ seen: session.legacyBoxes(), index: INDEX, send: bg.send, system: "generic", host: "jobs.example" });
    const rows = new Map(session.legacyBoxes().map((s, i) => [s.field.question, report.boxes[i]]));
    expect(rows.get("Town you live in")).toMatchObject({ legacy: "city", field_key: "address.city", agree: true, cleaned: null });
    expect(rows.get("First name")).toMatchObject({ legacy: "first_name", field_key: "contact.first_name", agree: true, cleaned: null });
    expect(rows.get("Shoe size")).toMatchObject({ legacy: null, field_key: "avail.start_date", decision: "check", score: 0.61, agree: false, cleaned: cleanQuestion("Shoe size") });
    for (const row of report.boxes) if (row.agree) expect(row.cleaned).toBe(null);
  });

  it("never the wording of a sensitive field (either side) nor one the app never sends", async () => {
    const { session } = await filledToday();
    const bg = background_();
    const report = await runShadow({ seen: session.legacyBoxes(), index: INDEX, send: bg.send, system: "generic", host: "jobs.example" });
    const rows = new Map(session.legacyBoxes().map((s, i) => [s.field.question, report.boxes[i]]));
    // The exact catalog wording: both paths name work authorization.
    expect(rows.get("Legally authorized to work in the United States")).toMatchObject({ legacy: "authorized_to_work", field_key: "auth.authorized", agree: true, cleaned: null });
    // Disagreeing about a sensitive field, on either side: never the words.
    const ready = readIndex(INDEX);
    const byLegacy = new Map(Object.entries(INDEX.fields).flatMap(([k, f]) => [f.legacy_key, f.legacy_not_key].filter(Boolean).map((l) => [l, k])));
    const plain = { field: { id: "x", question: "Can you start work here", kind: "select", options: [{ label: "Yes" }, { label: "No" }] } };
    expect(rowOf({ ...plain, legacy: "authorized_to_work" }, { field_key: "auth.sponsorship", decision: "fill", layer: "pattern", score: 0.91 }, ready, byLegacy)).toMatchObject({ agree: false, cleaned: null });
    expect(rowOf({ ...plain, legacy: "authorized_to_work" }, { field_key: "avail.start_date", decision: "check", layer: "near", score: 0.7 }, ready, byLegacy)).toMatchObject({ agree: false, cleaned: null });
    expect(rowOf({ ...plain, legacy: null }, { field_key: "auth.sponsorship", decision: "check", layer: "near", score: 0.7 }, ready, byLegacy)).toMatchObject({ agree: false, cleaned: null });
    expect(rowOf({ ...plain, legacy: null }, { field_key: "avail.start_date", decision: "check", layer: "near", score: 0.7 }, ready, byLegacy).cleaned).toBe(cleanQuestion("Can you start work here"));
    // Pay and gender: the new path's exact catalog fields, today's path left them; personal questions, never sent.
    expect(rows.get("Your salary expectations")).toMatchObject({ agree: false, cleaned: null });
    expect(rows.get("What is your gender?")).toMatchObject({ agree: false, cleaned: null });
    expect(mayShare({ question: "What is your gender?", kind: "select", options: [{ label: "Woman" }, { label: "Man" }] })).toBe(false);
    expect(mayShare({ question: "Shoe size", kind: "text", options: [] })).toBe(true);
    expect(mayShare({ question: "", kind: "text" })).toBe(false);
  });

  it("agreement counts every legacy key of the field: a confirm-email box or a start date's part agrees", () => {
    const ready = readIndex(INDEX);
    const byLegacy = new Map();
    const box = (question) => ({ field: { id: "x", question, kind: "text", options: [] } });
    const fill = (field_key) => ({ field_key, decision: "fill", layer: "pattern", score: 0.93 });
    expect(rowOf({ ...box("Confirm email"), legacy: "email_confirm" }, fill("contact.email"), ready, byLegacy)).toMatchObject({ agree: true, cleaned: null });
    expect(rowOf({ ...box("Start month"), legacy: "start_date_month" }, fill("avail.start_date"), ready, byLegacy)).toMatchObject({ agree: true, cleaned: null });
    expect(rowOf({ ...box("Start month"), legacy: "email_confirm" }, fill("avail.start_date"), ready, byLegacy)).toMatchObject({ agree: false });
  });

  it("the legacy side is a key or a meaning, never a kept answer's words", () => {
    expect([legacyWord("first_name"), legacyWord("taught"), legacyWord("@m:lift_weight#50lb"), legacyWord("@how_heard"), legacyWord("site|what is your shoe size"), legacyWord("what is your shoe size"), legacyWord(null)]).toEqual([
      "first_name",
      "taught",
      "@m:lift_weight",
      "how_heard",
      "site",
      "learned",
      null,
    ]);
  });

  it("boxes the server didn't answer are left out; a failure is logged and ignored, nothing thrown", async () => {
    const { session } = await filledToday();
    const bg = background_({ fail: true });
    const report = await runShadow({ seen: session.legacyBoxes(), index: INDEX, send: bg.send, system: "generic", host: "jobs.example" });
    // Only the local (exact) matches are compared.
    expect(report.boxes.every((b) => ["catalog_example", "seed_wording", "user_wording", "shared_wording"].includes(b.layer))).toBe(true);
    expect(report.boxes.length).toBeLessThan(session.legacyBoxes().length);
    const log = vi.fn();
    const broken = vi.fn(async () => {
      throw new Error("worker gone");
    });
    expect(await runShadow({ seen: session.legacyBoxes(), index: INDEX, send: broken, log })).toBe(null);
    expect(log).toHaveBeenCalled();
  });

  it("a report holds at most 200 boxes", async () => {
    const seen = Array.from({ length: 230 }, (_, i) => ({ field: { id: `b${i}`, question: "Shoe size", kind: "text", options: [] }, legacy: null }));
    const bg = background_();
    const report = await runShadow({ seen, index: INDEX, send: bg.send });
    expect(report.boxes).toHaveLength(SHADOW_MAX);
  });

  it("runs only in shadow, after today's result is said, once per page; the background posts the report once (PR 4)", () => {
    const after = entry.slice(entry.indexOf('status({ phase: "done", filled: lastReport.filled'));
    expect(after.indexOf('if (matcherMode(copy) === "shadow") shadowAfter(copy);')).toBeGreaterThan(0);
    expect(entry).toMatch(/if \(shadowed\.has\(page\)\) return;/);
    const handler = background.slice(background.indexOf('msg.type === "matcherShadow"'), background.indexOf('msg.type === "sessionUpdate"'));
    // background/profileMatcher.js sendShadow: shadow mode only, the pass, one post, no queue, no retry.
    expect(handler).toMatch(/sendResponse\(await profileMatcher\.sendShadow\(msg\.report\)\)/);
    expect(handler).not.toMatch(/wakeFetch|signedApi|Queue|queue\./);
  });
});
