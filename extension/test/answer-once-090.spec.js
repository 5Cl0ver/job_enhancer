// Spec 090 US1, Job Catcher's part.
//
// - FR-101: a matcher fill from an answer the user typed on another site
//   says "Your answer on <site>" (its origin, read by Review's chip).
// - FR-106: every save that reaches the app lifts answer once's 5-minute
//   "no past questions" pause (profile saves, form answers, the learn
//   queue, custom answers).
// Made-up sites and answers only.
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { matchOrigin } from "../src/autofill/profile/resolveClient.js";
import { createProfileSaves } from "../src/background/profileSaves.js";
import { createAnswerOnce } from "../src/background/answerOnce.js";
import { chipFor, originOf } from "../panel/src/lib/sources.ts";

describe("Your answer on <site> (FR-101)", () => {
  const m = { layer: "user_wording", sites_seen: ["jobs.ashbyhq.com"], answer: { source: "you", updated_at: "2026-12-01T10:00:00" } };
  it("names the site it was answered on", () => {
    const o = matchOrigin(m, "boards.greenhouse.io");
    expect(o).toMatchObject({ kind: "your_answer", site: "jobs.ashbyhq.com" });
    expect(chipFor(originOf({ origin: o, source: "profile" }))).toMatch(/^Your answer on jobs\.ashbyhq\.com/);
  });
  it("not on the very site it was answered on, not for an imported answer, not for an attribute match", () => {
    expect(matchOrigin(m, "jobs.ashbyhq.com")).toBe(null);
    expect(matchOrigin({ ...m, answer: { source: "import" } }, "x.example")).toBe(null);
    expect(matchOrigin({ ...m, layer: "attribute" }, "x.example")).toBe(null);
  });
});

describe("a save lifts the no-past pause (FR-106)", () => {
  const ok = { ok: true, status: 200, json: async () => ({ results: [] }) };
  it.each([
    ["field", (s) => s.field("app.how_heard", { value: "Company website" })],
    ["form answers", (s) => s.forms({ items: [{ wording: "How did you hear?", kind: "text", value: "x" }] })],
    ["wording", (s) => s.wording({ text: "How did you hear?", field_key: "app.how_heard" })],
  ])("%s", async (_name, call) => {
    const onSaved = vi.fn();
    const s = createProfileSaves({ api: "https://api.example", token: async () => "t", fetch: async () => ok, onSaved });
    await call(s);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
  it("a refused save doesn't", async () => {
    const onSaved = vi.fn();
    const s = createProfileSaves({ api: "https://api.example", token: async () => "t", fetch: async () => ({ ok: false, status: 400, json: async () => ({}) }), onSaved });
    await s.field("x", {});
    expect(onSaved).not.toHaveBeenCalled();
  });
  it("forget() lifts the pause at once", async () => {
    let t = 0;
    const post = vi.fn(async () => ({ on: true, past: 0, boxes: [] }));
    const once = createAnswerOnce({ post, now: () => t });
    await once.ask([{ id: "a", question: "How did you hear?" }]);
    t = 1000;
    expect((await once.ask([{ id: "a", question: "How did you hear?" }])).reason).toBe("no_past");
    once.forget();
    await once.ask([{ id: "a", question: "How did you hear?" }]);
    expect(post).toHaveBeenCalledTimes(2);
  });
  it("the background calls it after custom answers, profile saves and the learn queue", () => {
    const bg = readFileSync(new URL("../src/background.entry.js", import.meta.url), "utf8");
    expect(bg).toMatch(/onSaved: \(\) => answerOnce\.forget\(\)/);
    expect(bg).toMatch(/if \(r\) answerOnce\.forget\(\);/);
    expect(bg).toMatch(/no 5-minute "no past" pause\)\.\s*answerOnce\.forget\(\);\s*return \{ saved: kept_now/);
  });
});

describe("Save for next time? (FR-108)", async () => {
  const { savesFor, shownFields } = await import("../src/autofill/profile/save.js");
  const index = { fields: { "auth.authorized": { label: "Authorized to work", sensitive: true } } };
  const typed = { site: "jobs.example-ats.com", typed: [{ field_key: "auth.authorized", wording: "Are you authorized to work in the US?", value: "Yes" }] };
  it("a first work-rights answer waits only for the one tap, marked first", () => {
    const { pending, entries } = savesFor(typed, { copy: { fields: {} }, index, owner: "me" });
    expect(entries).toEqual([]);
    expect(pending["auth.authorized"]).toMatchObject({ first: true, value: "Yes" });
    expect(shownFields(pending)["auth.authorized"]).toMatchObject({ first: true });
  });
  it("a different answer than the profile's is an update, not first", () => {
    const { pending } = savesFor(typed, { copy: { fields: { "auth.authorized": { value: false } } }, index, owner: "me" });
    expect(pending["auth.authorized"].first).toBeUndefined();
  });
});
