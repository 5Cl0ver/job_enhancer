// Spec 090 US5 / FR-208: one job question that unblocks everything.
//
// - workChoice `confirm`: the user's explicit pick beats a tie an Apply
//   press only suggested (FR-504).
// - `confirmKeys` / `confirmedJob`: "It's this one" kept under the posting,
//   read back after the step's query changes (SmartRecruiters oneclick,
//   Jobvite apply) (FR-505).
// - `createAiJob`: Use AI's job from the last fill (kept in the session: a
//   worker restart keeps it), the page's own job, the user's pick; never a
//   suggestion (FR-208).
// - autofillCopy `refresh`: `history_pending` asks the app to read the
//   résumé (FR-503).
// Made-up pages and jobs only.
import { beforeEach, describe, expect, it } from "vitest";
import { createWorkChoice, workStep } from "../src/background/workChoice.js";
import { createAiJob } from "../src/background/aiJob.js";
import { createAutofillCopy } from "../src/background/autofillCopy.js";
import { confirmKeys, confirmedJob } from "../panel/src/lib/context.ts";

const area = (store) => ({
  get: async (k) => (k === null ? { ...store } : Object.fromEntries([].concat(k).filter((x) => x in store).map((x) => [x, structuredClone(store[x])]))),
  remove: async (k) => [].concat(k).forEach((x) => delete store[x]),
  set: async (o) => Object.assign(store, structuredClone(o)),
});
let session;
let local;
beforeEach(() => {
  session = {};
  local = { je_autofill: { work: { mode: "on" } } };
  globalThis.chrome = { storage: { local: area(local), session: area(session) } };
});

const TAB = { id: 7, url: "https://jobs.example-ats.com/acme/apply/123" };

describe("an explicit pick beats a suggestion (FR-504)", () => {
  it("a suggested tie gives way to the user's pick, and the next read holds it", async () => {
    const wc = createWorkChoice({ chrome: globalThis.chrome });
    expect(await wc.confirm(TAB, "job-suggested", "job-picked")).toBe(false);
    expect(await wc.confirm(TAB, "job-suggested", "job-picked", { suggested: true })).toBe(true);
    const held = await wc.held(TAB);
    expect(workStep({ on: true, tieId: "job-suggested", held })).toEqual({ step: "job", jobId: "job-picked" });
  });
  it("a page that IS a job still takes only that job or the usual résumé", async () => {
    const wc = createWorkChoice({ chrome: globalThis.chrome });
    expect(await wc.confirm(TAB, "job-own", "job-other")).toBe(false);
    expect(await wc.confirm(TAB, "job-own", null)).toBe(true);
  });
});

describe("It's this one lasts within one application (FR-505)", () => {
  const SR = "https://jobs.smartrecruiters.com/oneclick-ui/company/ExampleCo/publication/7c1d3a1e-0000-4000-8000-000000000001";
  const JV = "https://jobs.jobvite.com/exampleco/job/oAbc123/apply";
  it.each([
    [`${SR}?dcr_ci=ExampleCo&step=1`, `${SR}?dcr_ci=ExampleCo&step=2`],
    [`${JV}?nl=0&step=2`, `${JV}?nl=0&step=3`],
  ])("kept on %s, read back on %s", (first, next) => {
    const [k] = confirmKeys(first);
    const held = { [k]: "job-1" };
    expect(confirmedJob(held, next)).toBe("job-1");
  });
  it("an older answer kept under the whole address is still read", () => {
    const url = `${JV}?nl=0&step=2`;
    const keys = confirmKeys(url);
    expect(confirmedJob({ [keys[keys.length - 1]]: "job-2" }, url)).toBe("job-2");
  });
});

describe("Use AI's job (FR-208)", () => {
  const sess = () => area(session);
  it("the last fill's job, kept across a worker restart", async () => {
    const a = createAiJob({ session: sess() });
    await a.remember(7, { saved_job_id: "job-1" });
    const b = createAiJob({ session: sess() }); // the worker slept
    expect((await b.jobFor({ id: 7 }))?.saved_job_id).toBe("job-1");
  });
  it("the page's own job, then the user's pick", async () => {
    const own = createAiJob({ session: sess(), linked: async () => ({ id: "job-own" }) });
    expect((await own.jobFor({ id: 7 }))?.saved_job_id).toBe("job-own");
    const picked = createAiJob({ session: sess(), confirmed: async () => "job-picked" });
    expect((await picked.jobFor({ id: 7 }))?.saved_job_id).toBe("job-picked");
  });
  it("a suggestion alone is no job: the panel asks", async () => {
    const a = createAiJob({ session: sess(), linked: async () => null, confirmed: async () => undefined });
    expect(await a.jobFor({ id: 7 })).toBe(null);
  });
  it("another company's page in the same tab never inherits the last fill's job (090 review)", async () => {
    const lasts = async (memo, tab) => new URL(memo.url).host === new URL(tab.url).host;
    const a = createAiJob({ session: sess(), lasts });
    await a.remember(7, { saved_job_id: "job-1" }, "https://jobs.lever.co/acme/1/apply");
    expect((await a.jobFor({ id: 7, url: "https://jobs.lever.co/acme/1/apply?step=2" }))?.saved_job_id).toBe("job-1");
    expect(await a.jobFor({ id: 7, url: "https://boards.greenhouse.io/globex/jobs/9" })).toBe(null);
    // Gone for good: coming back asks again.
    expect(await a.jobFor({ id: 7, url: "https://jobs.lever.co/acme/1/apply" })).toBe(null);
  });
  it("a closed tab's job goes", async () => {
    const a = createAiJob({ session: sess() });
    await a.remember(7, { saved_job_id: "job-1" });
    await a.forget(7);
    expect(await createAiJob({ session: sess() }).jobFor({ id: 7 })).toBe(null);
  });
});

describe("a résumé not read yet is read (FR-503)", () => {
  it("history_pending asks the app to read it, once", async () => {
    const urls = [];
    const wakeFetch = async (url, init) => {
      urls.push(`${init?.method || "GET"} ${url}`);
      if (url.includes("/bundle")) {
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ changed: true, version: "v1", history_pending: true, resume: null, answers: [], taught: [] }) };
      }
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}) };
    };
    const copy = createAutofillCopy({ api: "https://api.example", token: async () => "t", wakeFetch, toB64: () => "" });
    await copy.refresh();
    expect(urls.filter((u) => u.startsWith("POST"))).toEqual([]); // no résumé named: nothing to read
    const withResume = async (url, init) => {
      urls.push(`${init?.method || "GET"} ${url}`);
      if (url.includes("/bundle")) {
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ changed: false, history_pending: true, resume: { id: "r-1" } }) };
      }
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}) };
    };
    const copy2 = createAutofillCopy({ api: "https://api.example", token: async () => "t", wakeFetch: withResume, toB64: () => "" });
    await copy2.refresh();
    await copy2.refresh();
    expect(urls.filter((u) => u.startsWith("POST"))).toEqual(["POST https://api.example/v1/autofill/resumes/r-1/read"]);
  });
});
