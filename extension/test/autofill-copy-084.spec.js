// Spec 084 T025 (contracts/extension-messages.md sections 1 and 6, api.md
// section 7): the autofill copy keeps the bundle's matcher part, the career
// profile's fields, the job's own answers and the fields still to confirm,
// and asks with this browser's own day. Invented answers only.
import { beforeEach, describe, expect, it } from "vitest";
import { createAutofillCopy, localDay, matcherOf } from "../src/background/autofillCopy.js";

let local;
const area = (store) => ({
  get: async (k) => (k === null ? { ...store } : Object.fromEntries([].concat(k).filter((x) => x in store).map((x) => [x, structuredClone(store[x])]))),
  remove: async (k) => [].concat(k).forEach((x) => delete store[x]),
  set: async (o) => Object.assign(store, structuredClone(o)),
});
beforeEach(() => {
  local = {};
  globalThis.chrome = { storage: { local: area(local), session: area({}) } };
});

const BUNDLE = {
  changed: true,
  version: "v1",
  email: "wren@example.com",
  profile: { first_name: "Wren" },
  answers: [],
  taught: [],
  years_experience: 4,
  matcher: { mode: "on", index_etag: '"e1"', ai: "off" },
  fields: { "contact.first_name": { value: "Wren", value_text: "Wren", source: "you", confirmed: true } },
  job_fields: [{ field_key: "app.why_company", value: "Your boats", value_text: "Your boats", saved_job_id: null, company_key: "larkspur", confirmed: true }],
  needs_confirm: ["auth.citizen"],
};

function make(bodies) {
  const urls = [];
  const wakeFetch = async (url) => {
    urls.push(url);
    const body = bodies.shift();
    return { ok: true, status: 200, json: async () => body, headers: { get: () => null } };
  };
  return { copy: createAutofillCopy({ api: "https://api.example", token: async () => "jcx_pass", wakeFetch, toB64: () => "" }), urls };
}

describe("the copy keeps the matcher's part of the bundle", () => {
  it("keeps matcher, fields, job_fields and needs_confirm, and a fill gets them", async () => {
    const { copy } = make([BUNDLE]);
    await copy.refresh();
    const got = await copy.get();
    expect(got.copy.matcher).toEqual({ mode: "on", index_etag: '"e1"', ai: "off" });
    expect(got.copy.fields).toEqual(BUNDLE.fields);
    expect(got.copy.job_fields).toEqual(BUNDLE.job_fields);
    expect(got.copy.needs_confirm).toEqual(["auth.citizen"]);
  });

  it("an unchanged bundle still says the matcher's part (turning it off reaches the browser within a minute)", async () => {
    const { copy } = make([BUNDLE, { changed: false, version: "v1", matcher: { mode: "off", index_etag: null, ai: "off" } }]);
    await copy.refresh();
    await copy.refresh();
    expect((await copy.get()).copy.matcher.mode).toBe("off");
    // The fields stay as they were (the bundle didn't change).
    expect((await copy.get()).copy.fields).toEqual(BUNDLE.fields);
  });

  it("a bundle with no matcher part, or one this version doesn't know, is off: today's path", async () => {
    const { copy } = make([{ ...BUNDLE, matcher: undefined, fields: undefined, job_fields: undefined, needs_confirm: undefined }]);
    await copy.refresh();
    const got = (await copy.get()).copy;
    expect(got.matcher).toEqual({ mode: "off", index_etag: null, ai: "off" });
    expect(got.fields).toEqual({});
    expect(got.job_fields).toEqual([]);
    expect(got.needs_confirm).toEqual([]);
    expect(matcherOf({ matcher: { mode: "pilot" } }).mode).toBe("off");
    expect(matcherOf({ matcher: { mode: "on", index_etag: 3, ai: "yes" } })).toEqual({ mode: "on", index_etag: null, ai: "off" });
  });

  it("asks with this browser's own day, beside the version it holds", async () => {
    const { copy, urls } = make([BUNDLE, { changed: false, version: "v1", matcher: BUNDLE.matcher }]);
    await copy.refresh();
    await copy.refresh();
    const today = localDay(new Date());
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(urls[0]).toBe(`https://api.example/v1/autofill/bundle?today=${today}`);
    expect(urls[1]).toBe(`https://api.example/v1/autofill/bundle?version=v1&today=${today}`);
  });

  it("localDay is the local calendar day, not the UTC one", () => {
    expect(localDay(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05");
  });
});

describe("signing out", () => {
  it("wipes the match index and the resolve cache with the copy (onWipe)", async () => {
    let wiped = 0;
    local.je_match_index = { etag: '"e1"', index: {} };
    const copy = createAutofillCopy({ api: "", token: async () => null, wakeFetch: async () => ({}), toB64: () => "", onWipe: async () => wiped++ });
    await copy.wipe();
    expect(wiped).toBe(1);
  });
});
