// Spec 085 part C: one tap says which job's résumé fills THIS application.
// With the work_experience switch on, a page tied to a saved job (its own
// posting, or an Apply press on its listing) gets no file and no past-job
// rows from any résumé until the user confirms in the panel; the confirm
// lasts for that application only (same site; ended by another posting, a
// board or search page, Submit, or closing the tab). Switch off: nothing here
// runs. Pure decision + a fake chrome.storage.session.
import { describe, expect, it } from "vitest";
import { WORK_MS, createWorkChoice, heldFor, workStep } from "../src/background/workChoice.js";
import { siteOf } from "../src/tabJob.js";
import { workOf } from "../src/background/autofillCopy.js";

const T0 = 1_800_000_000_000;
const APP = "https://jobs.lever.co/kelso/0f0e5a4c-1111-4222-8333-444455556666/apply";
const OTHER = "https://jobs.lever.co/kelso/9a9a9a9a-1111-4222-8333-444455556666/apply";

describe("workStep", () => {
  it("off: nothing (today's path)", () => {
    expect(workStep({ on: false, tieId: "J", held: null })).toBe(null);
  });
  it("a tie and no confirm: ask, holding every résumé", () => {
    expect(workStep({ on: true, tieId: "J", held: null })).toEqual({ step: "ask", tieId: "J" });
  });
  it("confirmed for this tie: that job's résumé, or the usual one", () => {
    expect(workStep({ on: true, tieId: "J", held: { tieId: "J", jobId: "J" } })).toEqual({ step: "job", jobId: "J" });
    expect(workStep({ on: true, tieId: "J", held: { tieId: "J", jobId: null } })).toEqual({ step: "usual" });
  });
  it("a page tied to ANOTHER job asks again: a confirm is never carried to another job", () => {
    expect(workStep({ on: true, tieId: "K", held: { tieId: "J", jobId: "J" } })).toEqual({ step: "ask", tieId: "K" });
  });
  it("a later step of the same application with no tie of its own keeps the confirm", () => {
    expect(workStep({ on: true, tieId: null, held: { tieId: "J", jobId: "J" } })).toEqual({ step: "job", jobId: "J" });
  });
  // Spec: "With no strong tie, the panel asks which job." Never the usual
  // résumé's file and past jobs with no tap while the switch is on.
  it("no tie and no confirm: ask which job, holding every résumé", () => {
    expect(workStep({ on: true, tieId: null, held: null })).toEqual({ step: "ask", tieId: null });
  });
  it("a job picked with no tie holds for this application, and for that job's own page", () => {
    const held = { tieId: null, jobId: "J" };
    expect(workStep({ on: true, tieId: null, held })).toEqual({ step: "job", jobId: "J" });
    expect(workStep({ on: true, tieId: "J", held })).toEqual({ step: "job", jobId: "J" });
    expect(workStep({ on: true, tieId: "K", held })).toEqual({ step: "ask", tieId: "K" });
    // "My usual résumé" picked with no tie: a page tied to a job later asks again.
    expect(workStep({ on: true, tieId: null, held: { tieId: null, jobId: null } })).toEqual({ step: "usual" });
    expect(workStep({ on: true, tieId: "J", held: { tieId: null, jobId: null } })).toEqual({ step: "ask", tieId: "J" });
  });
});

describe("heldFor", () => {
  const held = { tieId: "J", jobId: "J", site: siteOf(APP), posting: "0f0e5a4c-1111-4222-8333-444455556666", at: T0 };
  it("lasts on the application's own site, for a while", () => {
    expect(heldFor(held, APP, T0 + 60_000)).toBe(held);
    expect(heldFor(held, APP, T0 + WORK_MS + 1)).toBe(null);
    expect(heldFor(held, "https://acme.wd5.myworkdayjobs.com/en-US/careers/job/x/apply", T0)).toBe(null);
    expect(heldFor(null, APP, T0)).toBe(null);
  });

  // A one-page app (Workday) moves to another posting with no page load, so
  // `loaded` never runs: the confirm must be checked against the posting
  // every time it is read, or A's résumé fills R9999 with no tap.
  it("is not used on another posting of the same site, page load or not", () => {
    const A = "https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Seattle-WA/Data-Analyst_R1234/apply";
    const B = "https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Seattle-WA/Data-Analyst_R9999/apply";
    const wd = { tieId: "A", jobId: "A", site: siteOf(A), posting: "r1234", at: T0 };
    expect(siteOf(B)).toBe(wd.site);
    expect(heldFor(wd, A, T0 + 60_000)).toBe(wd);
    expect(heldFor(wd, B, T0 + 60_000)).toBe(null);
    expect(workStep({ on: true, tieId: null, held: heldFor(wd, B, T0 + 60_000) })).toEqual({ step: "ask", tieId: null });
    // A later step of the same application with no posting id keeps it.
    expect(heldFor(wd, "https://acme.wd5.myworkdayjobs.com/en-US/careers/apply/myExperience", T0 + 60_000)).toBe(wd);
  });

  it("is not used on a board, a search or the app", () => {
    expect(heldFor({ ...held, site: siteOf("https://www.linkedin.com/jobs/view/4100000111/") }, "https://www.linkedin.com/jobs/view/4100000111/", T0)).toBe(null);
  });
});

function fakeChrome(copy) {
  const session = {};
  const local = { je_autofill: copy };
  const area = (store) => ({
    get: async (k) => (k == null ? { ...store } : k in store ? { [k]: store[k] } : {}),
    set: async (o) => Object.assign(store, JSON.parse(JSON.stringify(o))),
    remove: async (k) => [k].flat().forEach((x) => delete store[x]),
  });
  return { session, storage: { session: area(session), local: area(local) } };
}

describe("createWorkChoice", () => {
  const tab = { id: 1, url: APP };
  it("the switch comes from the copy: anything but 'on' is off", async () => {
    expect(await createWorkChoice({ chrome: fakeChrome({ work: { mode: "on" } }), now: () => T0 }).isOn()).toBe(true);
    expect(await createWorkChoice({ chrome: fakeChrome({ work: { mode: "pilot" } }), now: () => T0 }).isOn()).toBe(false);
    expect(await createWorkChoice({ chrome: fakeChrome(undefined), now: () => T0 }).isOn()).toBe(false);
  });

  it("no copy held yet (just signed in): it is fetched first, so the very first fill knows the switch", async () => {
    const c = fakeChrome(undefined);
    const fetchCopy = async () => c.storage.local.set({ je_autofill: { work: { mode: "on" } } });
    expect(await createWorkChoice({ chrome: c, now: () => T0, fetchCopy }).isOn()).toBe(true);
  });

  it("a page tied to a job: a confirm is only for that job or the usual résumé", async () => {
    const w = createWorkChoice({ chrome: fakeChrome({ work: { mode: "on" } }), now: () => T0 });
    expect(await w.confirm(tab, "J", "K")).toBe(false);
    expect(await w.held(tab)).toBe(null);
    expect(await w.confirm(tab, "J", "J")).toBe(true);
    expect(await w.held(tab)).toMatchObject({ tieId: "J", jobId: "J" });
    expect(await w.confirm(tab, "J", null)).toBe(true);
    expect(await w.held(tab)).toMatchObject({ tieId: "J", jobId: null });
  });

  it("no tie: the user's pick (a saved job, or the usual résumé) is kept for this application", async () => {
    const w = createWorkChoice({ chrome: fakeChrome({ work: { mode: "on" } }), now: () => T0 });
    expect(await w.confirm(tab, null, "J")).toBe(true);
    expect(await w.held(tab)).toMatchObject({ tieId: null, jobId: "J" });
    expect(await w.confirm(tab, null, null)).toBe(true);
    expect(await w.held(tab)).toMatchObject({ tieId: null, jobId: null });
    expect(await w.confirm({ id: 1, url: "chrome://newtab/" }, null, null)).toBe(false);
  });

  it("ends on another posting, a board, Submit, a closed tab; a sign-in on the way keeps it", async () => {
    let now = T0;
    const c = fakeChrome({ work: { mode: "on" } });
    const w = createWorkChoice({ chrome: c, now: () => now });
    const ok = () => w.confirm(tab, "J", "J");

    await ok();
    await w.loaded({ id: 1, url: "https://accounts.google.com/signin/v2" });
    expect(await w.held(tab)).not.toBe(null);
    await w.loaded({ id: 1, url: OTHER });
    expect(await w.held(tab)).toBe(null);

    await ok();
    await w.loaded({ id: 1, url: "https://www.linkedin.com/jobs/view/4100000111/" });
    expect(await w.held(tab)).toBe(null);

    await ok();
    await w.submitted(1);
    expect(await w.held(tab)).toBe(null);

    await ok();
    await w.closed(1);
    expect(await w.held(tab)).toBe(null);

    // A one-page app's move to another posting (no page load) is never filled from it.
    await ok();
    expect(await w.held({ id: 1, url: OTHER })).toBe(null);

    // Another tab never shares it.
    await ok();
    expect(await w.held({ id: 2, url: APP })).toBe(null);
  });
});

describe("workOf (the bundle's work part)", () => {
  it("off, missing or strange: off, with no answers", () => {
    expect(workOf({})).toEqual({ mode: "off", follow_ups: {} });
    expect(workOf({ work: { mode: "off", follow_ups: [{ job_key: "a|b|1", answers: { supervisor: "Dana" } }] } })).toEqual({ mode: "off", follow_ups: {} });
    expect(workOf({ work: "on" })).toEqual({ mode: "off", follow_ups: {} });
  });
  it("on: the answers by job key, known questions only", () => {
    const b = { work: { mode: "on", follow_ups: [{ job_key: "a|b|1", answers: { supervisor: "Dana", salary: "90000", may_contact: "" } }, { job_key: "", answers: { supervisor: "x" } }] } };
    expect(workOf(b)).toEqual({ mode: "on", follow_ups: { "a|b|1": { supervisor: "Dana" } } });
  });
});
