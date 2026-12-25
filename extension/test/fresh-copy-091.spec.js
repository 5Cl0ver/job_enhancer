// Spec 091 FR-107 (T107): a press never fills from a stale copy of the
// profile. A link removed from the profile is gone from the very next press
// (it was still filled for up to a minute), and a sleeping server never holds
// the press. Invented answers only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRESH_MS, FRESH_WAIT_MS, createAutofillCopy } from "../src/background/autofillCopy.js";

let local;
const area = (store) => ({
  get: async (k) => (k === null ? { ...store } : Object.fromEntries([].concat(k).filter((x) => x in store).map((x) => [x, structuredClone(store[x])]))),
  remove: async (k) => [].concat(k).forEach((x) => delete store[x]),
  set: async (o) => Object.assign(store, structuredClone(o)),
});
beforeEach(() => {
  local = {};
  globalThis.chrome = { storage: { local: area(local), session: area({}) } };
  vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
});
afterEach(() => vi.useRealTimers());

const LINK = "https://www.linkedin.example/in/wren-qa";
const bundle = (version, linkedin) => ({
  changed: true,
  version,
  email: "wren@example.com",
  profile: { first_name: "Wren", linkedin_url: linkedin },
  answers: [],
  taught: [],
  years_experience: 4,
  matcher: { mode: "off", index_etag: null, ai: "off" },
});

function make(answer) {
  const urls = [];
  const wakeFetch = async (url) => {
    urls.push(url);
    return answer(urls.length);
  };
  return { copy: createAutofillCopy({ api: "https://api.example", token: async () => "jcx_pass", wakeFetch, toB64: () => "" }), urls };
}
const ok = (body) => ({ ok: true, status: 200, json: async () => body, headers: { get: () => null } });

describe("a press checks a copy older than a few seconds (091 FR-107)", () => {
  it("the link removed from the profile is not filled 5 s later... once the copy is 10 s old it is checked first", async () => {
    const { copy, urls } = make((n) => ok(n === 1 ? bundle("v1", LINK) : bundle("v2", null)));
    await copy.refresh();
    expect((await copy.get()).copy.profile.linkedin_url).toBe(LINK);
    expect(urls).toHaveLength(1); // fresh: no check, no wait
    // The user removes the link in the app. 11 s after the copy was fetched they press.
    await vi.advanceTimersByTimeAsync(FRESH_MS + 1000);
    const got = await copy.get();
    expect(urls).toHaveLength(2);
    expect(got.copy.profile.linkedin_url ?? null).toBeNull();
  });

  it("70 s later too (as before), and never an old value", async () => {
    const { copy } = make((n) => ok(n === 1 ? bundle("v1", LINK) : bundle("v2", null)));
    await copy.refresh();
    await vi.advanceTimersByTimeAsync(70_000);
    expect((await copy.get()).copy.profile.linkedin_url ?? null).toBeNull();
  });

  it("a server that doesn't answer holds the press for 1.5 s at most; the held copy is used", async () => {
    let n = 0;
    const { copy } = make(() => (++n === 1 ? ok(bundle("v1", LINK)) : new Promise(() => {})));
    await copy.refresh();
    await vi.advanceTimersByTimeAsync(FRESH_MS + 1000);
    const press = copy.get();
    let done = false;
    press.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(FRESH_WAIT_MS - 100);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(true);
    expect((await press).copy.profile.linkedin_url).toBe(LINK);
  });

  it("the limits", () => {
    expect(FRESH_MS).toBeLessThanOrEqual(10_000);
    expect(FRESH_WAIT_MS).toBeLessThanOrEqual(1_500);
  });
});
