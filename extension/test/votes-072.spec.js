// @vitest-environment happy-dom
// 072 D4: shared meaning votes. A vote is hashes and ids only — never the
// question's words, its choices or the answer — never for a guarded meaning,
// never for "custom". A promoted vote fills a box Job Catcher couldn't read,
// proved on the REAL saved Ashby page (test/real/ashby-a-2.html).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { buildVote, buildVotes, optionsText, questionHashes, sha256Hex, voteFor } from "../src/autofill/votes.js";
import { SHARE_OFF_KEY, VOTES_KEY, createVoteQueue } from "../src/background/voteQueue.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { createSession } from "../src/autofill/session.js";
import { collectFields } from "../src/autofill/scan.js";
import { writeField } from "../src/autofill/widgets.js";

const here = dirname(fileURLToPath(import.meta.url));
const Q = "Where can we find samples of your code?";

describe("a vote is hashes and ids only", () => {
  it("never the question's words, its choices or a value", async () => {
    const v = await buildVote({ question: Q, options: ["Yes", "No"], kind: "radio", meaning: "github_url", polarity: 1, answer: "https://github.example/wren" }, "ashby");
    expect(Object.keys(v).sort()).toEqual(["kind", "label_sha", "meaning", "options_sha", "polarity", "system"]);
    expect(v.label_sha).toMatch(/^[0-9a-f]{64}$/);
    expect(v.options_sha).toMatch(/^[0-9a-f]{64}$/);
    const text = JSON.stringify(v);
    for (const word of ["samples", "code", "Yes", "github.example", "wren"]) expect(text).not.toContain(word);
    expect(v.label_sha).toBe(await sha256Hex("where can we find samples of your code"));
  });

  it("the choices' hash ignores order, case and placeholders; no choices is ''", async () => {
    expect(optionsText(["No", "yes", "Select..."])).toBe(optionsText([{ label: "YES" }, { label: "no" }]));
    expect((await questionHashes(Q, [])).options_sha).toBe("");
  });

  for (const meaning of ["authorized_to_work", "requires_sponsorship", "desired_salary", "citizen", "over_18", "sensitive_veteran", "custom", ""]) {
    it(`no vote for "${meaning || "nothing"}"`, async () => {
      expect(await buildVote({ question: Q, kind: "text", meaning, polarity: 1 }, "ashby")).toBe(null);
    });
  }

  it("no vote without a real question, system or direction", async () => {
    expect(await buildVote({ question: "?", kind: "text", meaning: "github_url", polarity: 1 }, "ashby")).toBe(null);
    expect(await buildVote({ question: Q, kind: "text", meaning: "github_url", polarity: 1 }, "Ashby HQ")).toBe(null);
    expect(await buildVote({ question: Q, kind: "text", meaning: "github_url", polarity: 2 }, "ashby")).toBe(null);
  });

  it("one per question and meaning; a no wins", async () => {
    const c = { question: Q, kind: "text", meaning: "github_url" };
    const out = await buildVotes([{ ...c, polarity: 1 }, { ...c, polarity: -1 }, { ...c, polarity: 1 }], "ashby");
    expect(out.map((v) => v.polarity)).toEqual([-1]);
  });
});

// ---- the queue -------------------------------------------------------------------

function disk(start = {}) {
  const held = { ...start };
  return {
    held,
    get: async (keys) => Object.fromEntries([].concat(keys).filter((k) => k in held).map((k) => [k, structuredClone(held[k])])),
    set: async (items) => Object.assign(held, structuredClone(items)),
  };
}
const vote = async (i, polarity = 1) => buildVote({ question: `${Q} ${i}`, kind: "text", meaning: "github_url", polarity }, "ashby");

describe("a promoted vote in the map names a known system (mirrors schema.py)", () => {
  it("the shipped map's systems are every applicant system Job Catcher names", async () => {
    const { APPLICANT_HOSTS } = await import("../src/autofill/hosts.js");
    const SHIPPED = (await import("../../backend/app/services/fill_rules/rules.json")).default;
    const ids = new Set(APPLICANT_HOSTS.map((h) => h.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")));
    expect(new Set(SHIPPED.systems.map((s) => s.id))).toEqual(ids);
  });

  it("refuses a vote for an unknown system; takes a known one or generic", async () => {
    const { validateRuleMap } = await import("../src/autofill/rulesSchema.js");
    const SHIPPED = (await import("../../backend/app/services/fill_rules/rules.json")).default;
    const v = { system: "madeup_ats", label_sha: "a".repeat(64), options_sha: "", kind: "text", meaning: "github_url" };
    expect(validateRuleMap({ ...SHIPPED, votes: [v] }).ok).toBe(false);
    expect(validateRuleMap({ ...SHIPPED, votes: [{ ...v, system: "lever" }] }).ok).toBe(true);
    expect(validateRuleMap({ ...SHIPPED, votes: [{ ...v, system: "generic" }] }).ok).toBe(true);
  });
});

describe("votes waiting on this browser (background/voteQueue.js)", () => {
  it("one account's votes are never sent with another's sign-in (review of #214)", async () => {
    const storage = disk();
    const post = vi.fn().mockResolvedValueOnce({ status: 401 }).mockResolvedValue({ status: 200 });
    const q = createVoteQueue({ storage, post });
    await q.add([await vote(1)], "a@example.com");
    expect(await q.flush("a@example.com")).toEqual({ sent: 0, left: 1 }); // A's sign-in expired
    // B signs in on this browser: A's waiting vote is dropped, never posted with B's token.
    expect(await q.flush("b@example.com")).toEqual({ sent: 0, left: 0 });
    expect(post).toHaveBeenCalledTimes(1);
    // B's own vote is B's.
    await q.add([await vote(2)], "b@example.com");
    expect(await q.flush("b@example.com")).toEqual({ sent: 1, left: 0 });
    expect(post.mock.calls[1][0]).toHaveLength(1);
  });

  it("no owner: nothing kept; drop() clears the queue; a broken stored queue never throws", async () => {
    const storage = disk();
    const q = createVoteQueue({ storage, post: vi.fn() });
    expect(await q.add([await vote(1)], null)).toBe(0);
    await q.add([await vote(1)], "a@example.com");
    await q.drop();
    expect((await q.read()).waiting).toEqual([]);
    const broken = createVoteQueue({ storage: disk({ [VOTES_KEY]: { owner: "a@example.com", waiting: "x", sent: 5 } }), post: vi.fn() });
    expect(await broken.add([await vote(3)], "a@example.com")).toBe(1);
    expect(await broken.flush(null)).toEqual({ sent: 0, left: 1 });
  });

  it("sent only signed in, 50 at a time, never twice", async () => {
    const storage = disk();
    const post = vi.fn(async () => ({ status: 200 }));
    const q = createVoteQueue({ storage, post });
    const votes = await Promise.all(Array.from({ length: 60 }, (_, i) => vote(i)));
    expect(await q.add(votes, "a@example.com")).toBe(60);
    expect(await q.flush(null)).toEqual({ sent: 0, left: 60 });
    expect(post).not.toHaveBeenCalled();
    expect(await q.flush("a@example.com")).toEqual({ sent: 60, left: 0 });
    expect(post.mock.calls.map((c) => c[0].length)).toEqual([50, 10]);
    expect(await q.add(votes, "a@example.com")).toBe(0); // already sent
  });

  it("waits on a sign-in problem; a refused piece is dropped", async () => {
    const storage = disk();
    const post = vi.fn().mockResolvedValueOnce({ status: 401 }).mockResolvedValueOnce({ status: 422 });
    const q = createVoteQueue({ storage, post });
    await q.add([await vote(1)], "a@example.com");
    expect(await q.flush("a@example.com")).toEqual({ sent: 0, left: 1 });
    expect(await q.flush("a@example.com")).toEqual({ sent: 0, left: 0 });
  });

  it("keeps nothing that isn't a well-formed vote", async () => {
    const q = createVoteQueue({ storage: disk(), post: vi.fn() });
    const good = await vote(1);
    expect(await q.add([{ ...good, question: Q }], "a@example.com")).toBe(1);
    const held = (await q.read()).waiting[0];
    expect(held).not.toHaveProperty("question");
    expect(await q.add([{ ...good, label_sha: Q }, { ...good, meaning: "authorized_to_work" }, { ...good, label_sha: "f".repeat(64), polarity: 3 }], "a@example.com")).toBe(1);
  });

  it("sharing turned off in Settings: nothing kept or sent", async () => {
    const storage = disk({ [SHARE_OFF_KEY]: true });
    const post = vi.fn();
    const q = createVoteQueue({ storage, post });
    expect(await q.add([await vote(1)], "a@example.com")).toBe(0);
    expect(await q.flush("a@example.com")).toEqual({ sent: 0, left: 0 });
    expect(post).not.toHaveBeenCalled();
    expect(storage.held[VOTES_KEY]).toBeUndefined();
  });
});

// ---- a real page -------------------------------------------------------------------

const URL_ASHBY = "https://jobs.ashbyhq.com/bramblelabs/00000000-0000-4000-8000-000000000102/application";
const PERSON = { first_name: "Wren", last_name: "Calloway", phone: "(503) 555-0199", city: "Harborview", state: "OR", country: "United States", linkedin_url: "https://www.linkedin.com/in/wren-example", github_url: "https://github.example/wrencalloway", portfolio_url: "https://wren.example" };
const visible = (el) => !el.closest("[data-jec-hidden]");
const values = () => profileValues(PERSON, "wren@example.com", new Date("2026-12-11T12:00:00"));

function realPage() {
  const doc = new DOMParser().parseFromString(readFileSync(join(here, "real", "ashby-a-2.html"), "utf8"), "text/html");
  Object.defineProperty(doc, "location", { value: new URL(URL_ASHBY), configurable: true });
  return doc;
}

async function fill(doc, session, copy) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame", "Date", "performance"] });
  try {
    let done = false;
    session.fillKnown(copy).finally(() => (done = true));
    // Real work (the question's crypto.subtle hash) gets its turn before each
    // fake step; on a busy CI machine the fake clock otherwise ran out the
    // fill's time budget before the hash was back (flaky on main, 083).
    for (let t = 0; !done && t < 480; t++) {
      await new Promise((r) => setImmediate(r));
      await vi.advanceTimersByTimeAsync(250);
    }
  } finally {
    vi.useRealTimers();
  }
}
const codeBox = (doc) => collectFields(doc, { visible }).find((f) => /samples of your code/i.test(f.question));
const mapWith = async (votes) => ({ schema: 1, version: "t", enabled: true, systems: [], fields: [], votes });

describe("a real Ashby page (test/real/ashby-a-2.html)", () => {
  it("a promoted vote fills the code-samples box with the GitHub link (left for the user before)", async () => {
    const doc = realPage();
    const v = { system: "ashby", label_sha: await sha256Hex("where can we find samples of your code"), options_sha: "", kind: "text", meaning: "github_url" };
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible });
    await fill(doc, session, { values: values(), answers: [], taught: [], history: null, rules: await mapWith([v]) });
    const box = codeBox(doc);
    expect(box.el.value).toBe(PERSON.github_url);
    expect(session.report().entries.find((e) => e.id === box.id)?.source).toBe("rule");
    expect(await voteFor(box, [v], "ashby")).toEqual(v);
  });

  it("a vote for another system, another kind, or a map turned off: left as before", async () => {
    const label_sha = await sha256Hex("where can we find samples of your code");
    for (const [votes, enabled] of [
      [[{ system: "lever", label_sha, options_sha: "", kind: "text", meaning: "github_url" }], true],
      [[{ system: "ashby", label_sha, options_sha: "", kind: "textarea", meaning: "github_url" }], true],
      [[{ system: "ashby", label_sha, options_sha: "", kind: "text", meaning: "github_url" }], false],
    ]) {
      const doc = realPage();
      const session = createSession({ doc, send: vi.fn(async () => ({})), visible });
      await fill(doc, session, { values: values(), answers: [], taught: [], history: null, rules: { ...(await mapWith(votes)), enabled } });
      expect(codeBox(doc).el.value).toBe("");
    }
  });

  it("the user typing their own GitHub link into it makes a +1 (hashes only)", async () => {
    const doc = realPage();
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible, userEdited: () => true });
    await fill(doc, session, { values: values(), answers: [], taught: [], history: null, rules: null });
    const box = codeBox(doc);
    expect(box.el.value).toBe("");
    await writeField(box, [PERSON.github_url]);
    session.typedAnswers(values());
    const votes = await buildVotes(session.voteCandidates(), "ashby");
    expect(votes).toEqual([{ system: "ashby", label_sha: await sha256Hex("where can we find samples of your code"), options_sha: "", kind: "text", meaning: "github_url", polarity: 1 }]);
    expect(JSON.stringify(votes)).not.toContain("github.example");
  });

  it("a vote's fill the user changed makes a −1; one left as it was a +1", async () => {
    const v = { system: "ashby", label_sha: await sha256Hex("where can we find samples of your code"), options_sha: "", kind: "text", meaning: "github_url" };
    for (const [change, polarity] of [
      [true, -1],
      [false, 1],
    ]) {
      const doc = realPage();
      let edited = false;
      const session = createSession({ doc, send: vi.fn(async () => ({})), visible, userEdited: () => edited });
      await fill(doc, session, { values: values(), answers: [], taught: [], history: null, rules: await mapWith([v]) });
      if (change) {
        codeBox(doc).el.value = "https://elsewhere.example/code";
        edited = true;
      }
      const votes = await buildVotes(session.voteCandidates(), "ashby");
      expect(votes.map((x) => [x.meaning, x.polarity])).toEqual([["github_url", polarity]]);
    }
  });
});
