// Spec 084 T025 (contracts/extension-messages.md sections 3.1, 3.2 and 6):
// the background's match index and resolve calls, with a fake server and a
// fake storage. Invented questions and answers only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ATTR_MAX, CACHE_KEY, CACHE_MAX, CACHE_MS, INDEX_KEY, RESOLVE_MS, SHADOW_MS, cacheKeyOf, createProfileMatcher, questionOut, shadowOut } from "../src/background/profileMatcher.js";

/** chrome.storage.local as a plain object. */
function disk(start = {}) {
  const held = structuredClone(start);
  return {
    held,
    get: async (k) => (k in held ? { [k]: structuredClone(held[k]) } : {}),
    set: async (o) => Object.assign(held, structuredClone(o)),
    remove: async (k) => [].concat(k).forEach((x) => delete held[x]),
  };
}

const INDEX = { version: 1, wordings: { "first name": ["contact.first_name", "catalog_example"] }, fields: {}, type_compat: { types: {}, fields: {} }, option_sets: {} };
const reply = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (h) => headers[h] ?? null }, json: async () => body });

/** A fake server: GET match-index and POST resolve, each call recorded. */
function server({ etag = '"e1"', index = INDEX, resolve = null } = {}) {
  const calls = [];
  const fetch = vi.fn(async (url, opts = {}) => {
    calls.push({ url, opts, body: opts.body ? JSON.parse(opts.body) : null });
    if (url.endsWith("/v1/profile/match-index")) {
      if (opts.headers?.["If-None-Match"] === etag) return reply(304, null, { ETag: etag });
      return reply(200, index, { ETag: etag });
    }
    if (url.endsWith("/v1/profile/resolve")) {
      const body = JSON.parse(opts.body);
      if (resolve) return resolve(body, opts);
      return reply(200, {
        ai: "off",
        matches: body.questions.map((q) => ({ id: q.id, field_key: "contact.first_name", layer: "pattern", score: 0.93, decision: "fill", transform: null, runner_up: null, ai: null, answer: { field_key: "contact.first_name", value: "Marisol Quintero-Vale", value_text: "Marisol Quintero-Vale" } })),
      });
    }
    return reply(404, null);
  });
  return { fetch, calls };
}

function make({ mode = "on", etag = '"e1"', storage = disk(), srv = server({ etag }), signedIn = true, now } = {}) {
  const state = { matcher: { mode, index_etag: etag, ai: "off" } };
  const pm = createProfileMatcher({
    api: "https://api.example",
    token: async () => (signedIn ? "jcx_pass" : null),
    fetch: srv.fetch,
    storage,
    matcher: async () => state.matcher,
    ...(now ? { now } : {}),
  });
  return { pm, storage, srv, state };
}

const Q = (id, text = "Preferred first name", more = {}) => ({ id, text, options: [], kind: "text", attrs: {}, ...more });

afterEach(() => vi.useRealTimers());

describe("getMatchIndex: the index and its ETag (contracts 3.1)", () => {
  it("is never fetched while the user's mode is off", async () => {
    const { pm, srv } = make({ mode: "off" });
    expect(await pm.getMatchIndex()).toEqual({ ok: false, why: "off" });
    expect(srv.fetch).not.toHaveBeenCalled();
  });

  it("is fetched once, kept in je_match_index with its ETag, and read from there while the bundle says the same ETag", async () => {
    const { pm, storage, srv } = make();
    expect(await pm.getMatchIndex()).toEqual({ ok: true, index: INDEX });
    expect(storage.held[INDEX_KEY]).toEqual({ etag: '"e1"', index: INDEX });
    expect(srv.calls[0].opts.headers["If-None-Match"]).toBeUndefined();
    expect(await pm.getMatchIndex()).toEqual({ ok: true, index: INDEX });
    expect(srv.fetch).toHaveBeenCalledTimes(1);
  });

  it("a new ETag in the bundle fetches again with If-None-Match, keeps the new index and clears the resolve cache", async () => {
    const storage = disk({ [INDEX_KEY]: { etag: '"e0"', index: { ...INDEX, wordings: {} } }, [CACHE_KEY]: { etag: '"e0"', entries: { abc: { field_key: "x", at: Date.now() } } } });
    const { pm, srv } = make({ storage });
    expect((await pm.getMatchIndex()).index).toEqual(INDEX);
    expect(srv.calls[0].opts.headers["If-None-Match"]).toBe('"e0"');
    expect(storage.held[INDEX_KEY].etag).toBe('"e1"');
    expect(storage.held[CACHE_KEY]).toBeUndefined();
  });

  it("a 304 keeps the held index", async () => {
    const storage = disk({ [INDEX_KEY]: { etag: '"e1"', index: INDEX } });
    const { pm, state, srv } = make({ storage });
    state.matcher = { mode: "on", index_etag: '"e1-quoted-otherwise"', ai: "off" };
    expect(await pm.getMatchIndex()).toEqual({ ok: true, index: INDEX });
    expect(srv.calls[0].opts.headers["If-None-Match"]).toBe('"e1"');
  });

  it("callers at the same moment share one fetch", async () => {
    const { pm, srv } = make();
    const all = await Promise.all([pm.getMatchIndex(), pm.getMatchIndex(), pm.getMatchIndex()]);
    expect(all.every((r) => r.ok)).toBe(true);
    expect(srv.fetch).toHaveBeenCalledTimes(1);
  });

  it("signed out and offline say so", async () => {
    expect(await make({ signedIn: false }).pm.getMatchIndex()).toEqual({ ok: false, why: "signed_out" });
    const down = { fetch: vi.fn(async () => Promise.reject(new Error("net"))), calls: [] };
    expect(await make({ srv: down }).pm.getMatchIndex()).toEqual({ ok: false, why: "offline" });
  });

  it("shadow mode reads the index too (its local match runs beside the legacy fill)", async () => {
    expect((await make({ mode: "shadow" }).pm.getMatchIndex()).ok).toBe(true);
  });
});

describe("resolveQuestions: the server's matches (contracts 3.2)", () => {
  it("sends the boxes with the page's company, the tab's saved job and its company key", async () => {
    const { pm, srv } = make();
    const job = { saved_job_id: "0b6a3a9e-5d1c-4f43-9a35-0d7c2e1f4b11", company_key: "Larkspur Freight " };
    const out = await pm.resolveQuestions({ type: "resolveQuestions", ai: true, system: "greenhouse", site: "boards.greenhouse.io", company: "Larkspur Freight", questions: [Q("b1")] }, job);
    expect(out.ok).toBe(true);
    const body = srv.calls[0].body;
    expect(body).toMatchObject({ company: "Larkspur Freight", saved_job_id: job.saved_job_id, company_key: "larkspur freight", ai: true });
    expect(body.questions[0]).toMatchObject({ id: "b1", text: "Preferred first name", kind: "text", site: "boards.greenhouse.io", system: "greenhouse" });
  });

  it("with no saved job, the company key is the page's company, lowercased; shadow sends ai false", async () => {
    const { pm, srv } = make({ mode: "shadow" });
    await pm.resolveQuestions({ ai: false, company: "Larkspur", questions: [Q("b1")] });
    expect(srv.calls[0].body).toMatchObject({ company: "Larkspur", saved_job_id: null, company_key: "larkspur", ai: false });
  });

  it("sends only the five attributes, each cut to 200 characters, never placeholder or help text", async () => {
    const q = questionOut({ id: "b1", text: "Email", kind: "text", options: [], attrs: { autocomplete: "email", type: "email", name: "x".repeat(300), id: "q_1", automation: "email-input", placeholder: "jo@example.com", help: "We never share it" }, placeholder: "jo@example.com" });
    expect(Object.keys(q.attrs).sort()).toEqual(["autocomplete", "automation", "id", "name", "type"]);
    expect(q.attrs.name).toHaveLength(ATTR_MAX);
    expect(JSON.stringify(q)).not.toContain("jo@example.com");
    expect(JSON.stringify(q)).not.toContain("never share");
  });

  it("goes in calls of 100", async () => {
    const { pm, srv } = make();
    const qs = Array.from({ length: 250 }, (_, i) => Q(`b${i}`, `Question number ${i} about tools`));
    const out = await pm.resolveQuestions({ questions: qs });
    expect(srv.calls.map((c) => c.body.questions.length)).toEqual([100, 100, 50]);
    expect(out.matches).toHaveLength(250);
  });

  it("stops each call after 8 seconds: the boxes go to the legacy layer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const hang = { fetch: vi.fn((url, opts) => new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))), calls: [] };
    const { pm } = make({ srv: hang });
    const pending = pm.resolveQuestions({ questions: [Q("b1")] });
    while (!hang.fetch.mock.calls.length) await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(RESOLVE_MS - 1);
    let done = false;
    pending.then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(await pending).toEqual({ ok: false, why: "timeout" });
  });

  it("a server error or no connection is a failure the frame can read", async () => {
    const bad = server({ resolve: () => reply(500, null) });
    expect(await make({ srv: bad }).pm.resolveQuestions({ questions: [Q("b1")] })).toEqual({ ok: false, why: "error" });
    const down = { fetch: vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))), calls: [] };
    expect(await make({ srv: down }).pm.resolveQuestions({ questions: [Q("b1")] })).toEqual({ ok: false, why: "offline" });
  });
});

describe("je_resolve_cache: 24 hours, 2,000 entries, no values (data-model 6)", () => {
  it("an answer is kept without its value; the next page's same question costs no call and comes back with no answer", async () => {
    const { pm, storage, srv } = make();
    const first = await pm.resolveQuestions({ questions: [Q("b1")] });
    expect(first.matches[0].answer.value).toBe("Marisol Quintero-Vale");
    const again = await pm.resolveQuestions({ questions: [Q("b9")] });
    expect(srv.calls.filter((c) => c.url.endsWith("/resolve"))).toHaveLength(1);
    expect(again.matches).toEqual([{ id: "b9", field_key: "contact.first_name", decision: "fill", layer: "pattern", score: 0.93, transform: null, runner_up: null, ai: null, sites_seen: null, answer: null, cached: true }]);
    expect(Object.keys(storage.held[CACHE_KEY].entries)).toHaveLength(1);
  });

  it("no profile value is ever in either new storage key", async () => {
    const { pm, storage } = make();
    await pm.getMatchIndex();
    await pm.resolveQuestions({ questions: [Q("b1"), Q("b2", "Legal first name")] });
    const kept = JSON.stringify({ i: storage.held[INDEX_KEY], c: storage.held[CACHE_KEY] });
    expect(kept).not.toContain("Marisol");
    expect(kept).not.toContain("value");
  });

  it("an entry older than 24 hours is asked again", async () => {
    let t = 1_000_000;
    const { pm, srv } = make({ now: () => t });
    await pm.resolveQuestions({ questions: [Q("b1")] });
    t += CACHE_MS + 1;
    await pm.resolveQuestions({ questions: [Q("b1")] });
    expect(srv.calls.filter((c) => c.url.endsWith("/resolve"))).toHaveLength(2);
  });

  it("holds at most 2,000 entries, the oldest dropped first", async () => {
    let t = 1_000_000;
    const { pm, storage } = make({ now: () => t++ });
    const qs = Array.from({ length: CACHE_MAX + 50 }, (_, i) => Q(`b${i}`, `Distinct question ${i}`));
    for (let i = 0; i < qs.length; i += 100) await pm.resolveQuestions({ questions: qs.slice(i, i + 100) });
    const entries = storage.held[CACHE_KEY].entries;
    expect(Object.keys(entries)).toHaveLength(CACHE_MAX);
    expect(entries[await cacheKeyOf(questionOut(qs[0]))]).toBeUndefined();
    expect(entries[await cacheKeyOf(questionOut(qs.at(-1)))]).toBeDefined();
  });

  it("a new index ETag reads none of the old answers (cleared when the index changes)", async () => {
    const { pm, srv, state } = make();
    await pm.resolveQuestions({ questions: [Q("b1")] });
    state.matcher = { ...state.matcher, index_etag: '"e2"' };
    await pm.resolveQuestions({ questions: [Q("b1")] });
    expect(srv.calls.filter((c) => c.url.endsWith("/resolve"))).toHaveLength(2);
  });

  it("is cleared on sign-out, with the index", async () => {
    const { pm, storage } = make();
    await pm.getMatchIndex();
    await pm.resolveQuestions({ questions: [Q("b1")] });
    await pm.wipe();
    expect(storage.held[INDEX_KEY]).toBeUndefined();
    expect(storage.held[CACHE_KEY]).toBeUndefined();
  });

  it("a box the AI didn't get to this time, or asked without the AI, is never kept", async () => {
    const srv = server({
      resolve: (body) => reply(200, { ai: "busy", matches: body.questions.map((q) => ({ id: q.id, field_key: null, layer: null, score: 0, decision: "fallback", ai: q.id === "b1" ? "busy" : null, answer: null })) }),
    });
    const { pm, storage } = make({ srv });
    await pm.resolveQuestions({ ai: true, questions: [Q("b1")] });
    await pm.resolveQuestions({ ai: false, questions: [Q("b2", "Another question")] });
    expect(storage.held[CACHE_KEY]).toBeUndefined();
  });

  it("a `fallback` made while the AI was off (or its key refused) is asked again once the AI is on", async () => {
    const srv = server({
      resolve: (body) => reply(200, { ai: "off", matches: body.questions.map((q) => ({ id: q.id, field_key: null, layer: null, score: 0, decision: "fallback", ai: q.id === "r1" ? "refused" : null, answer: null })) }),
    });
    const { pm, state } = make({ srv });
    await pm.resolveQuestions({ ai: true, questions: [Q("b1", "Odd question")] });
    await pm.resolveQuestions({ ai: true, questions: [Q("b2", "Odd question")] });
    // Kept while the AI stays off: the same answer.
    expect(srv.calls.filter((c) => c.url.endsWith("/resolve"))).toHaveLength(1);
    state.matcher = { ...state.matcher, ai: "on" };
    await pm.resolveQuestions({ ai: true, questions: [Q("b3", "Odd question")] });
    expect(srv.calls.filter((c) => c.url.endsWith("/resolve"))).toHaveLength(2);
    // A key the AI refused: never kept.
    await pm.resolveQuestions({ ai: true, questions: [Q("r1", "Another odd one")] });
    await pm.resolveQuestions({ ai: true, questions: [Q("r1", "Another odd one")] });
    expect(srv.calls.filter((c) => c.url.endsWith("/resolve"))).toHaveLength(4);
  });

  it("the same question on another company's page is asked again (the strict rules read the company)", async () => {
    const { pm, srv } = make();
    await pm.resolveQuestions({ company: null, questions: [Q("b1")] });
    await pm.resolveQuestions({ company: "Larkspur", questions: [Q("b1")] });
    await pm.resolveQuestions({ company: " larkspur ", questions: [Q("b1")] });
    expect(srv.calls.filter((c) => c.url.endsWith("/resolve"))).toHaveLength(2);
  });

  it("the key changes with the kind, the options, the system and the attributes, not with case or spacing", async () => {
    const base = questionOut({ id: "a", text: "Are you over 18?", kind: "radio", options: ["Yes", "No"], attrs: { name: "q1" } }, { system: "lever" });
    const same = questionOut({ id: "b", text: "  are you OVER 18 ", kind: "radio", options: ["No", "Yes"], attrs: { name: "q1" } }, { system: "lever" });
    const k = await cacheKeyOf(base);
    expect(await cacheKeyOf(same)).toBe(k);
    expect(await cacheKeyOf({ ...base, kind: "select" })).not.toBe(k);
    expect(await cacheKeyOf({ ...base, options: ["Yes", "No", "Maybe"] })).not.toBe(k);
    expect(await cacheKeyOf({ ...base, system: "workday" })).not.toBe(k);
    expect(await cacheKeyOf({ ...base, attrs: { name: "q2" } })).not.toBe(k);
    expect(k).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe("sendShadow: one report per page to the app (contracts 3.5, api.md 5)", () => {
  const REPORT = {
    system: "greenhouse",
    host: "boards.greenhouse.example",
    extension_version: "0.83.0",
    boxes: [
      { kind: "text", legacy: "first_name", field_key: "contact.first_name", decision: "fill", layer: "catalog_example", score: 0.97, agree: true, cleaned: null },
      { kind: "radio", legacy: null, field_key: "avail.relocate", decision: "fill", layer: "pattern", score: 0.93, agree: false, cleaned: "open relocat austin tx" },
    ],
  };
  const shadowServer = (status = 204) => {
    const calls = [];
    const fetch = vi.fn(async (url, opts = {}) => {
      calls.push({ url, opts, body: opts.body ? JSON.parse(opts.body) : null });
      return reply(status, null);
    });
    return { fetch, calls };
  };

  it("posts the report once, as it is, with the pass, while the user's mode is shadow", async () => {
    const srv = shadowServer();
    const { pm } = make({ mode: "shadow", srv });
    expect(await pm.sendShadow(REPORT)).toEqual({ ok: true, sent: true });
    expect(srv.calls).toHaveLength(1);
    const [call] = srv.calls;
    expect(call.url).toBe("https://api.example/v1/profile/matcher-shadow");
    expect(call.opts.method).toBe("POST");
    expect(call.opts.headers.Authorization).toBe("Bearer jcx_pass");
    expect(call.body).toEqual(REPORT);
  });

  it("sends nothing unless the mode is shadow, or signed out", async () => {
    for (const mode of ["off", "on", undefined]) {
      const srv = shadowServer();
      const { pm } = make({ mode, srv });
      expect(await pm.sendShadow(REPORT)).toEqual({ ok: true, sent: false, why: "not_shadow" });
      expect(srv.fetch).not.toHaveBeenCalled();
    }
    const srv = shadowServer();
    const { pm } = make({ mode: "shadow", srv, signedIn: false });
    expect(await pm.sendShadow(REPORT)).toEqual({ ok: true, sent: false, why: "signed_out" });
    expect(srv.fetch).not.toHaveBeenCalled();
  });

  it("a refused or failed post is said once, never queued or tried again", async () => {
    for (const status of [409, 422, 500]) {
      const srv = shadowServer(status);
      const { pm, storage } = make({ mode: "shadow", srv });
      expect(await pm.sendShadow(REPORT)).toEqual({ ok: true, sent: false, why: "error" });
      expect(srv.fetch).toHaveBeenCalledTimes(1);
      expect(Object.keys(storage.held)).toEqual([]);
    }
    const down = { fetch: vi.fn(async () => Promise.reject(new TypeError("offline"))) };
    const { pm } = make({ mode: "shadow", srv: down });
    expect(await pm.sendShadow(REPORT)).toEqual({ ok: true, sent: false, why: "offline" });
    expect(down.fetch).toHaveBeenCalledTimes(1);
  });

  it("is stopped after its time limit", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn((url, opts) => new Promise((_, rej) => opts.signal.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")))));
    const { pm } = make({ mode: "shadow", srv: { fetch } });
    const out = pm.sendShadow(REPORT);
    await vi.advanceTimersByTimeAsync(SHADOW_MS + 1);
    expect(await out).toEqual({ ok: true, sent: false, why: "timeout" });
  });

  it("SECURITY: only the listed keys leave the browser, every box cut to them, at most 200 boxes", async () => {
    const odd = {
      ...REPORT,
      url: "https://boards.greenhouse.example/acme/jobs/1",
      company: "Acme",
      boxes: [{ ...REPORT.boxes[0], value: "Marisol Quintero-Vale", question: "What is your first name?" }, ...Array.from({ length: 230 }, () => REPORT.boxes[1])],
    };
    const out = shadowOut(odd);
    expect(Object.keys(out).sort()).toEqual(["boxes", "extension_version", "host", "system"]);
    expect(out.boxes).toHaveLength(200);
    expect(Object.keys(out.boxes[0]).sort()).toEqual(["agree", "cleaned", "decision", "field_key", "kind", "layer", "legacy", "score"]);
    expect(JSON.stringify(out)).not.toMatch(/Marisol|Acme|first name\?/);
    expect(shadowOut(null)).toBe(null);
    expect(shadowOut({ ...REPORT, boxes: [] })).toBe(null);
    const srv = shadowServer();
    const { pm } = make({ mode: "shadow", srv });
    expect(await pm.sendShadow({ boxes: "nope" })).toEqual({ ok: true, sent: false, why: "empty" });
    expect(srv.fetch).not.toHaveBeenCalled();
  });
});
