// @vitest-environment happy-dom
// 072 D1: the shared rule map. Data only (which box on which applicant system
// asks for which profile answer), checked strictly before use, held by this
// browser with its ETag, and filled through the taught-box path — proved on
// a REAL saved Ashby page (test/real/ashby-a-2.html), whose "Where can we
// find samples of your code?" box Job Catcher left for the user before.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { ALLOWED_MEANINGS, rulesHere, systemFor, validateRuleMap } from "../src/autofill/rulesSchema.js";
import { RULES_KEY, createFillRules } from "../src/background/fillRules.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { createSession, ruleDecisionFor } from "../src/autofill/session.js";
import { answerKey } from "../src/autofill/classify/answers.js";
import { siteKey } from "../src/autofill/hosts.js";
import { collectFields } from "../src/autofill/scan.js";
import { meaningId, sourceOf, SOURCES } from "../src/autofill/fillRecord.js";
import SHIPPED from "../../backend/app/services/fill_rules/rules.json";

const here = dirname(fileURLToPath(import.meta.url));

const MAP = {
  schema: 1,
  version: "2026.12.11-1",
  enabled: true,
  systems: [{ id: "ashby", hosts: ["ashbyhq.com"], paths: [] }],
  fields: [
    {
      id: "ashby-code-samples",
      system: "ashby",
      match: { label: "where can we find samples of your code", kind: "text" },
      meaning: "github_url",
      override: false,
    },
  ],
  votes: [],
};
const clone = (o) => JSON.parse(JSON.stringify(o));
const edit = (fn) => {
  const m = clone(MAP);
  fn(m);
  return m;
};

describe("the rule map's shape (mirrors backend schema.py)", () => {
  it("the shipped rules.json is a good map", () => {
    const v = validateRuleMap(SHIPPED);
    expect(v.ok, v.error).toBe(true);
    expect(v.map.fields.length).toBeGreaterThan(0);
  });

  it("allows exactly the meanings the app allows", () => {
    const py = readFileSync(join(here, "../../backend/app/services/fill_rules/schema.py"), "utf8");
    const block = /ALLOWED_MEANINGS = frozenset\(\s*\{([\s\S]*?)\}\s*\)/.exec(py)[1];
    const server = new Set([...block.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]));
    expect([...ALLOWED_MEANINGS].sort()).toEqual([...server].sort());
  });

  const bad = {
    "an answer": edit((m) => (m.fields[0].answer = "https://x.example")),
    "a value": edit((m) => (m.fields[0].value = "x")),
    "a regex": edit((m) => (m.fields[0].match.re = "git.*hub")),
    "unknown top key": edit((m) => (m.code = "alert(1)")),
    "oversized label": edit((m) => (m.fields[0].match.label = "x".repeat(201))),
    "no label or name": edit((m) => (m.fields[0].match = { kind: "text" })),
    "no kind": edit((m) => (m.fields[0].match = { label: "x" })),
    "host with a path": edit((m) => (m.systems[0].hosts = ["ashbyhq.com/x"])),
    "host as a pattern": edit((m) => (m.systems[0].hosts = ["*.ashbyhq.com"])),
    "unknown system": edit((m) => (m.fields[0].system = "other")),
    "same id twice": edit((m) => m.fields.push(clone(m.fields[0]))),
    "too many rules": edit((m) => (m.fields = Array.from({ length: 2001 }, (_, i) => ({ ...m.fields[0], id: `r${i}` })))),
    "a string for a flag": edit((m) => (m.fields[0].override = "yes")),
  };
  for (const [name, map] of Object.entries(bad)) {
    it(`refuses ${name}`, () => expect(validateRuleMap(map).ok).toBe(false));
  }

  for (const meaning of ["authorized_to_work", "requires_sponsorship", "citizen", "over_18", "desired_salary", "salary_period", "sensitive_veteran", "conviction", "work_unrestricted"]) {
    it(`refuses a guarded meaning: ${meaning}`, () => expect(validateRuleMap(edit((m) => (m.fields[0].meaning = meaning))).ok).toBe(false));
  }

  it("ignores a newer schema instead of half-reading it", () => {
    const v = validateRuleMap(edit((m) => (m.schema = 2)));
    expect(v).toMatchObject({ ok: false, ignored: true });
  });

  it("a page's rules: its system by host suffix (and path), never another site's", () => {
    expect(systemFor("https://jobs.ashbyhq.com/acme/1/application", MAP.systems)?.id).toBe("ashby");
    expect(systemFor("https://ashbyhq.com.evil.example/x", MAP.systems)).toBe(null);
    expect(systemFor("https://notashbyhq.com/x", MAP.systems)).toBe(null);
    const withPath = [{ id: "acme", hosts: ["acme.example"], paths: ["/careers"] }];
    expect(systemFor("https://www.acme.example/careers/apply", withPath)?.id).toBe("acme");
    expect(systemFor("https://www.acme.example/shop", withPath)).toBe(null);
    expect(rulesHere(MAP, "https://jobs.ashbyhq.com/acme/1/application")).toEqual([
      { id: "ashby-code-samples", rule: true, fingerprint: { label: "where can we find samples of your code", kind: "text" }, profile_key: "github_url", override: false },
    ]);
    expect(rulesHere({ ...MAP, enabled: false }, "https://jobs.ashbyhq.com/a")).toEqual([]);
    expect(rulesHere(null, "https://jobs.ashbyhq.com/a")).toEqual([]);
  });
});

// ---- fetch, cache, kill switch -------------------------------------------------

function disk(start = {}) {
  const held = { ...start };
  return { held, get: async (k) => (k in held ? { [k]: structuredClone(held[k]) } : {}), set: async (items) => Object.assign(held, structuredClone(items)) };
}
const reply = (status, body, etag) => ({ status, ok: status >= 200 && status < 300, headers: { get: (h) => (/etag/i.test(h) ? etag : null) }, json: async () => body });

describe("the map held by this browser (background/fillRules.js)", () => {
  it("first run, nothing fetched: the map shipped inside Job Catcher", async () => {
    const r = createFillRules({ api: "https://app.example", fetch: vi.fn(), storage: disk(), defaults: SHIPPED });
    expect((await r.current()).fields.map((f) => f.id)).toEqual(SHIPPED.fields.map((f) => f.id));
  });

  it("sends its ETag back; a 304 keeps the map it holds", async () => {
    const storage = disk();
    const fetch = vi.fn().mockResolvedValueOnce(reply(200, MAP, '"e1"')).mockResolvedValueOnce(reply(304, null, '"e1"'));
    const r = createFillRules({ api: "https://app.example", fetch, storage, defaults: null });
    expect(await r.refresh()).toBe("fresh");
    expect(fetch.mock.calls[0][0]).toBe("https://app.example/v1/fill-rules");
    expect(fetch.mock.calls[0][1].headers).toEqual({});
    expect(await r.refresh()).toBe("unchanged");
    expect(fetch.mock.calls[1][1]).toMatchObject({ headers: { "If-None-Match": '"e1"' }, cache: "no-store" });
    expect((await r.current()).version).toBe(MAP.version);
  });

  it("a broken map (or a newer schema) never replaces the last good one", async () => {
    const storage = disk();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(reply(200, MAP, '"e1"'))
      .mockResolvedValueOnce(reply(200, edit((m) => (m.fields[0].meaning = "authorized_to_work")), '"e2"'))
      .mockResolvedValueOnce(reply(200, edit((m) => (m.schema = 2)), '"e3"'))
      .mockResolvedValueOnce(reply(500, null, ""));
    const r = createFillRules({ api: "https://app.example", fetch, storage, defaults: null });
    await r.refresh();
    expect(await r.refresh()).toBe("invalid");
    expect(await r.refresh()).toBe("invalid");
    expect(await r.refresh()).toBe("error");
    expect(storage.held[RULES_KEY].etag).toBe('"e1"');
    expect((await r.current()).fields[0].meaning).toBe("github_url");
  });

  it("turned off: nothing fills, not even the shipped map", async () => {
    const storage = disk();
    const fetch = vi.fn().mockResolvedValueOnce(reply(200, MAP, '"e1"')).mockResolvedValueOnce(reply(200, { ...MAP, enabled: false, systems: [], fields: [] }, '"off"'));
    const r = createFillRules({ api: "https://app.example", fetch, storage, defaults: SHIPPED });
    await r.refresh();
    expect(await r.refresh()).toBe("off");
    expect(await r.current()).toBe(null);
  });

  it("the bundle's word: off forgets at once; a new ETag asks again; the same one doesn't", async () => {
    const storage = disk();
    const fetch = vi.fn().mockResolvedValue(reply(200, MAP, '"e1"'));
    const r = createFillRules({ api: "https://app.example", fetch, storage, defaults: SHIPPED });
    expect(await r.onBundle({ etag: '"e1"', enabled: true })).toBe("fresh");
    expect(await r.onBundle({ etag: '"e1"', enabled: true })).toBe("same");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await r.onBundle({ etag: '"off"', enabled: false })).toBe("off");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await r.current()).toBe(null);
  });
});

// ---- a real page ------------------------------------------------------------------

const URL_ASHBY = "https://jobs.ashbyhq.com/bramblelabs/00000000-0000-4000-8000-000000000102/application";
const PERSON = { first_name: "Wren", last_name: "Calloway", phone: "(503) 555-0199", city: "Harborview", state: "OR", country: "United States", linkedin_url: "https://www.linkedin.com/in/wren-example", github_url: "https://github.example/wrencalloway", portfolio_url: "https://wren.example" };
const visible = (el) => !el.closest("[data-jec-hidden]");

function realPage(url = URL_ASHBY) {
  const doc = new DOMParser().parseFromString(readFileSync(join(here, "real", "ashby-a-2.html"), "utf8"), "text/html");
  Object.defineProperty(doc, "location", { value: new URL(url), configurable: true });
  return doc;
}

async function fill(doc, copyMore = {}) {
  const copy = { values: profileValues(PERSON, "wren@example.com", new Date("2026-12-11T12:00:00")), answers: [], taught: [], history: null, ...copyMore };
  const session = createSession({ doc, send: vi.fn(async () => ({})), visible });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame", "Date", "performance"] });
  try {
    let done = false;
    session.fillKnown(copy).finally(() => (done = true));
    for (let t = 0; !done && t < 480; t++) {
      await new Promise((r) => setImmediate(r)); // real work first (see votes-072)
      await vi.advanceTimersByTimeAsync(250);
    }
  } finally {
    vi.useRealTimers();
  }
  const box = collectFields(doc, { visible }).find((f) => /samples of your code/i.test(f.question));
  return { session, box, report: session.report() };
}

describe("a real Ashby page (test/real/ashby-a-2.html)", () => {
  it("the code-samples box takes the GitHub link from the rule (left for the user before)", async () => {
    const { session, box, report } = await fill(realPage(), { rules: MAP });
    expect(box.el.value).toBe(PERSON.github_url);
    expect(report.entries.find((e) => e.id === box.id)?.source).toBe("rule");
    // The fill record names the rule's profile key and source, never the words.
    const ruled = session.fillOutcomes().filter((b) => b.source === "rule");
    expect(ruled).toEqual([{ meaning: "github_url", widget: "text", source: "rule", outcome: "verified", reason_code: null, method: "set" }]);
    expect(SOURCES).toContain("rule");
    expect(sourceOf("rule", "text")).toBe("rule");
    expect(meaningId({ ruleKey: "not a key!", question: "", kind: "text" })).toBe("custom");
  });

  it("the shipped map does the same", async () => {
    const { box } = await fill(realPage(), { rules: SHIPPED });
    expect(box.el.value).toBe(PERSON.github_url);
  });

  it("no map, a map turned off, or another site: left as before", async () => {
    for (const [doc, rules] of [
      [realPage(), null],
      [realPage(), { ...MAP, enabled: false }],
      [realPage("https://apply.other-ats.example/bramblelabs/application"), MAP],
    ]) {
      const { box } = await fill(doc, { rules });
      expect(box.el.value).toBe("");
    }
  });

  it("the user's own answer for the question wins over the rule", async () => {
    const own = { question_key: "where can we find samples of your code", question_text: "Where can we find samples of your code?", answer: "https://code.wren.example" };
    const { box, report } = await fill(realPage(), { rules: MAP, answers: [own] });
    expect(box.el.value).toBe(own.answer);
    expect(report.entries.find((e) => e.id === box.id)?.source).not.toBe("rule");
  });

  it("a rule never fills over Job Catcher's own reading: counted as a conflict instead", async () => {
    const other = edit((m) => m.fields.push({ id: "ashby-linkedin", system: "ashby", match: { label: "linkedin profile", kind: "text" }, meaning: "portfolio_url" }));
    const doc = realPage();
    const { report } = await fill(doc, { rules: other });
    const linkedin = collectFields(doc, { visible }).find((f) => /^linkedin profile/i.test(f.question));
    expect(linkedin.el.value).toBe(PERSON.linkedin_url);
    expect(report.rule_conflicts).toBe(1);
  });

  it("a person with no GitHub link: nothing typed", async () => {
    const doc = realPage();
    const copy = { values: profileValues({ ...PERSON, github_url: null }, "wren@example.com", new Date("2026-12-11T12:00:00")), answers: [], taught: [], history: null, rules: MAP };
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible });
    await session.fillKnown(copy);
    const box = collectFields(doc, { visible }).find((f) => /samples of your code/i.test(f.question));
    expect(box.el.value).toBe("");
  });

  it("the panel's This box card: the user's own answer for this site beats the rule (review of #211)", async () => {
    const doc = realPage();
    const own = { question_key: answerKey("site", siteKey(URL_ASHBY), "where can we find samples of your code"), question_text: "Where can we find samples of your code?", answer: "https://code.mine.example" };
    const copy = { values: profileValues(PERSON, "wren@example.com", new Date("2026-12-11T12:00:00")), answers: [own], taught: [], history: null, rules: MAP };
    const fields = collectFields(doc, { visible });
    const box = fields.find((f) => /samples of your code/i.test(f.question));
    // A press fills the user's own answer…
    const { box: filled } = await fill(realPage(), { answers: [own], rules: MAP });
    expect(filled.el.value).toBe("https://code.mine.example");
    // …and the focus card agrees: no rule decision over it.
    expect(ruleDecisionFor(box, fields, copy, URL_ASHBY)).toBe(null);
    // Without the own answer, the card shows the rule's.
    expect(ruleDecisionFor(box, fields, { ...copy, answers: [] }, URL_ASHBY)).toMatchObject({ source: "rule", values: [PERSON.github_url] });
  });

  it("the This box card: a box the user taught here is never a rule's", () => {
    const doc = realPage();
    const fields = collectFields(doc, { visible });
    const box = fields.find((f) => /samples of your code/i.test(f.question));
    const taught = [{ site: siteKey(URL_ASHBY), fingerprint: { label: "where can we find samples of your code", kind: "text" }, profile_key: "portfolio_url", answer: null }];
    const copy = { values: profileValues(PERSON, "wren@example.com", new Date("2026-12-11T12:00:00")), answers: [], taught, history: null, rules: MAP };
    expect(ruleDecisionFor(box, fields, copy, URL_ASHBY)).toBe(null);
  });

  it("a weak ETag from the bundle is the same map (no fetch every minute)", async () => {
    const storage = disk({ [RULES_KEY]: { etag: '"e1"', fetched_at: 1, off: false, map: MAP } });
    const fetch = vi.fn();
    const r = createFillRules({ api: "https://app.example", fetch, storage, defaults: null });
    expect(await r.onBundle({ etag: 'W/"e1"', enabled: true })).toBe("same");
    const storage2 = disk({ [RULES_KEY]: { etag: 'W/"e1"', fetched_at: 1, off: false, map: MAP } });
    const r2 = createFillRules({ api: "https://app.example", fetch, storage: storage2, defaults: null });
    expect(await r2.onBundle({ etag: '"e1"', enabled: true })).toBe("same");
    expect(fetch).not.toHaveBeenCalled();
  });
});
