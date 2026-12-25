// @vitest-environment happy-dom
// Spec 091, Prove run (fresh live pages): "Are you willing to work from our
// office location 3 days per week?" was read as a profile field the profile
// keeps empty, and left as a bare "New question" — though the user had
// answered the office-days question on another site. A box whose profile
// field is empty still goes to answer once (its card, never a fill here);
// a self-identification box never does. Made-up applicant and page.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { createResolveClient } from "../src/autofill/profile/resolveClient.js";
import { createSession } from "../src/autofill/session.js";

const here = dirname(fileURLToPath(import.meta.url));
const INDEX = JSON.parse(readFileSync(join(here, "fixtures", "match-index.json"), "utf8")).index;
const parse = (html) => new DOMParser().parseFromString(html, "text/html");

const copy = {
  values: profileValues({ first_name: "Wren", last_name: "Calloway" }, "wren@example.com", new Date("2026-12-25T12:00:00")),
  answers: [],
  taught: [],
  matcher: { mode: "on", index_etag: '"e1"', ai: "off" },
  fields: {},
  job_fields: [],
  needs_confirm: [],
};

async function leftoversOf(html, pick) {
  const doc = parse(html);
  const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: () => false });
  const send = vi.fn(async (msg) => (msg.type === "resolveQuestions" ? { ok: true, ai: "off", matches: msg.questions.map((q) => ({ id: q.id, transform: null, runner_up: null, ai: null, answer: null, decision: "fallback", ...pick(q.text) })) } : null));
  const decider = createResolveClient({ send, index: INDEX, site: "job-boards.greenhouse.io", system: "greenhouse", company: "Larkspur" });
  const { leftovers } = await session.fillKnown(copy, { decider });
  return { leftovers: leftovers.map((f) => f.question), need: session.report().need_you };
}

const YN = (id) => `<select id="${id}"><option value="">Select…</option><option>Yes</option><option>No</option></select>`;

describe("a box read as a profile field the profile keeps empty", () => {
  it("goes to answer once (the earlier answer's card), and is still listed for the user", async () => {
    const q = "We work under a hybrid in-office model. Are you willing to work from our office location 3 days per week?";
    const { leftovers, need } = await leftoversOf(`<form><label for="o">${q}</label>${YN("o")}</form>`, () => ({ field_key: "avail.remote", layer: "pattern", score: 0.9, decision: "fill" }));
    expect(need.some((n) => n.label === q)).toBe(true);
    expect(leftovers).toContain(q);
  });

  it("a self-identification box with no answer is never sent anywhere", async () => {
    const q = "I identify my ethnicity as";
    const { leftovers } = await leftoversOf(`<form><label for="r">${q}</label><select id="r"><option value="">Select…</option><option>Asian</option><option>White</option></select></form>`, () => ({ field_key: "selfid.race", layer: "pattern", score: 0.9, decision: "fill" }));
    expect(leftovers).not.toContain(q);
  });
});
