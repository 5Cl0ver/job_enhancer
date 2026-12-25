// @vitest-environment happy-dom
// Spec 091 FR-304 (T301): "How did you hear about us?" answered on another
// site comes back as a card, in any wording and on any kind of box. Never a
// fill (where a job was found is each job's own), and never a bare
// "isn't known here" with nothing to press. Made-up applicant and pages.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { createResolveClient } from "../src/autofill/profile/resolveClient.js";
import { createSession } from "../src/autofill/session.js";
import { heardCard } from "../src/autofill/resolve.js";

const here = dirname(fileURLToPath(import.meta.url));
const INDEX = JSON.parse(readFileSync(join(here, "fixtures", "match-index.json"), "utf8")).index;
const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const EMAIL = "wren@example.com";

const copyOf = (over = {}) => ({
  values: profileValues({ first_name: "Wren", last_name: "Calloway" }, EMAIL, new Date("2026-12-24T12:00:00")),
  answers: [],
  taught: [],
  matcher: { mode: "on", index_etag: '"e1"', ai: "off" },
  fields: {},
  job_fields: [],
  needs_confirm: [],
  ...over,
});

const SAID = { value: "Company website", value_text: "Company website", source: "form", confirmed: true };

/** The app names the field and hands the user's own answer back (as /resolve does). */
function background(match) {
  return vi.fn(async (msg) => {
    if (msg.type !== "resolveQuestions") return null;
    return { ok: true, ai: "off", matches: msg.questions.map((q) => ({ id: q.id, transform: null, runner_up: null, ai: null, answer: null, decision: "fallback", ...(/hear|find out/i.test(q.text) ? match : {}) })) };
  });
}

async function fill(html, match = { field_key: "app.how_heard", layer: "pattern", score: 0.9, decision: "fill", answer: SAID, sites_seen: ["jobs.lever.co"] }) {
  const doc = parse(html);
  const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: () => false });
  const decider = createResolveClient({ send: background(match), index: INDEX, site: "job-boards.greenhouse.io", system: "greenhouse", company: "Larkspur" });
  // The bundle's copy of the profile holds it too (a wording the index reads by itself gets it from there).
  await session.fillKnown(copyOf(match.answer ? { fields: { "app.how_heard": match.answer } } : {}), { decider });
  const report = session.report();
  return { doc, report, need: report.need_you.find((n) => /hear|find out/i.test(n.label)) };
}

describe("how did you hear: a card from the matcher's answer", () => {
  it("a list: the box stays empty, the row offers the list's own choice for it", async () => {
    const { doc, need } = await fill(`<form><label for="h">Where did you first hear about Larkspur?</label>
      <select id="h"><option value="">Select…</option><option>Job board</option><option>Company Website</option><option>Referral</option></select></form>`);
    expect(doc.querySelector("#h").value).toBe("");
    expect(need).toBeTruthy();
    expect(need.hint).toMatchObject({ how: "kept", answer: "Company Website" });
  });

  it("a text box: the earlier answer is offered as it was typed", async () => {
    const { doc, need } = await fill(`<form><label for="h">How did you hear about this position?</label><input id="h" type="text"></form>`);
    expect(doc.querySelector("#h").value).toBe("");
    expect(need.hint).toMatchObject({ how: "kept", answer: "Company website" });
  });

  it("a list with no choice for it: never a wrong pick; the earlier answer is said beside the box", async () => {
    const { doc, need } = await fill(`<form><label for="h">How did you find out about us?</label>
      <select id="h"><option value="">Select…</option><option>Billboard</option><option>Radio</option></select></form>`);
    expect(doc.querySelector("#h").value).toBe("");
    expect(need.hint).toBeUndefined();
    expect(need.earlier).toBe("Company website");
  });

  it("no earlier answer: today's row, nothing invented", async () => {
    const { need } = await fill(`<form><label for="h">How did you hear about us?</label><input id="h" type="text"></form>`, { field_key: "app.how_heard", layer: "pattern", score: 0.9, decision: "fill", answer: null });
    expect(need).toBeTruthy();
    expect(need.hint).toBeUndefined();
  });

  it("heardCard never fills", () => {
    const field = { kind: "text", question: "How did you hear about us?", options: [] };
    expect(heardCard(field, "LinkedIn", {})).toMatchObject({ skip: "unknown", key: "how_heard", hint: { how: "kept", answer: "LinkedIn" } });
    expect(heardCard(field, "", {})).toMatchObject({ skip: "unknown", key: "how_heard" });
    expect(heardCard(field, "", {}).hint).toBeUndefined();
  });
});
