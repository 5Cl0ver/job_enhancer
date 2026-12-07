// Apply for me 0.55.1 fixes in a real Chromium, against the fake server:
// - a Lever-like "Current location" that suggests places: the PROFILE's city
//   goes in (an old saved answer for it is never used), its suggestion is
//   picked, and the box never keeps the "needs you" outline;
// - a Workday-like list drawn as a button whose choices show only when
//   opened: the step's sheet carries its choices, so the app can show buttons;
// - an answer from the app that matches none of the list's choices comes back
//   within seconds with the choices ("No choice matches"), never a hang.
// Invented people, companies and places only (test/lab/apply-0551.html).
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { launchExtension } from "./support/launch.js";

let api;
let lab;
let ext;

const stepUrl = (job, n) => lab.url(`/lab/apply-0551.html?job=${job}&step=${n}`);
const prefilledUrl = () => lab.url(`/lab/apply-0551.html?job=63&step=1&loc=${encodeURIComponent("Fernwick, OR")}`);

test.beforeAll(async () => {
  api = await startFakeApi();
  lab = await startLabServer();
  ext = await launchExtension({ apiUrl: api.url });
  api.state.jobs = [
    { id: "saved-l", job_listing_id: "listing-l", title: "Sound Technician", company: "Ferrowind Audio", url: stepUrl(61, 1), applied_at: null },
    { id: "saved-w", job_listing_id: "listing-w", title: "Sound Technician", company: "Ferrowind Audio", url: stepUrl(62, 2), applied_at: null },
    { id: "saved-p", job_listing_id: "listing-p", title: "Sound Technician", company: "Ferrowind Audio", url: prefilledUrl(), applied_at: null },
  ];
  api.state.jobsVersion++;
});

test.afterAll(async () => {
  await ext?.close();
  await lab?.close();
  await api?.close();
});

test.beforeEach(() => {
  api.reset();
  api.clearCalls();
  api.state.applyRun = { run_id: null };
});

const appRun = (id, savedJob, more = {}) => ({
  run_id: id,
  driver: "app",
  status: "filling",
  saved_job_id: savedJob,
  guard: true,
  watch: false,
  hosts: [new URL(lab.url("/")).hostname],
  live: false,
  requests: [],
  ...more,
  drive: { fill: true, step: "s1", go_on: null, fixes: [], final_ok: false, ...(more.drive || {}) },
});
const reports = (id) => api.calls(`/v1/apply/runs/${id}/step-report`).map((c) => c.body);
const results = (id) => api.calls(`/v1/apply/runs/${id}/fill-results`).map((c) => c.body);
const box = (report, q) => report?.boxes?.find((b) => b.q === q);

test("a Lever-like place box: the profile's city (never an old saved answer), its suggestion picked, no 'needs you' outline", async () => {
  test.setTimeout(90_000);
  // An old saved answer for the box says another town (and the page's old label noise).
  const answers = api.state.answers;
  api.state.answers = [
    { question_key: "current location", question_text: "Current location", answer: "Fernwick, OR, USA" },
    { question_key: "current location no location found try entering a different location loading", question_text: "Current location No location found… Loading", answer: "Fernwick, OR" },
  ];
  api.state.bundleVersion++;
  try {
    api.state.applyRun = appRun("r51", "saved-l");
    const page = await ext.context.newPage();
    await page.goto(stepUrl(61, 1));
    await page.bringToFront();
    await expect.poll(() => page.inputValue("#location-input"), { timeout: 30_000 }).toBe("Harborview, Oregon, United States");
    await expect.poll(() => reports("r51").length, { timeout: 15_000 }).toBeGreaterThan(0);
    const one = reports("r51").at(-1);
    // Its own question, never the page's "No location found… Loading".
    expect(box(one, "Current location")).toMatchObject({ a: "Harborview, Oregon, United States", by: "job_catcher", from: "profile" });
    expect(box(one, "Current location").check).toBeUndefined();
    expect(one.boxes.some((b) => /No location found|Loading/.test(b.q))).toBe(false);
    // Filled boxes look filled: never the dashed "needs you" outline.
    expect(await page.getAttribute("#location-input", "data-jec-fill")).toBe("profile");
    await page.close();
  } finally {
    api.state.answers = answers;
    api.state.bundleVersion++;
  }
});

test("a place the page already holds is never written over by the run's press: 'check this' instead", async () => {
  test.setTimeout(90_000);
  api.state.applyRun = appRun("r53", "saved-p");
  const page = await ext.context.newPage();
  await page.goto(prefilledUrl());
  await page.bringToFront();
  await expect.poll(() => page.inputValue("#email"), { timeout: 30_000 }).toBe("wren@example.com");
  await expect.poll(() => reports("r53").some((r) => box(r, "Current location")), { timeout: 15_000 }).toBe(true);
  const one = reports("r53").filter((r) => box(r, "Current location")).at(-1);
  expect(box(one, "Current location")).toMatchObject({ a: "Fernwick, OR", check: true });
  expect(await page.inputValue("#location-input")).toBe("Fernwick, OR");
  await page.close();
});

test("a Workday-like list whose choices show only when opened: the mobile choice is picked by meaning (spec 054); an answer none matches comes back fast", async () => {
  test.setTimeout(90_000);
  api.state.applyRun = appRun("r52", "saved-w");
  api.state.badFillResults = 0;
  const page = await ext.context.newPage();
  await page.goto(stepUrl(62, 2));
  await page.bringToFront();
  await expect.poll(() => page.inputValue("#email2"), { timeout: 30_000 }).toBe("wren@example.com");
  await expect.poll(() => reports("r52").some((r) => box(r, "Phone Device Type")), { timeout: 15_000 }).toBe(true);
  const one = reports("r52").filter((r) => box(r, "Phone Device Type")).at(-1);
  // The one personal mobile choice, read once the list showed (spec 054).
  expect(box(one, "Phone Device Type")).toMatchObject({ a: "Home Cellular", required: true, options: ["Home", "Home Cellular"] });
  expect(await page.textContent("#phone-type")).toBe("Home Cellular");

  // The user typed "Mobile" in the app: no choice matches it.
  const started = Date.now();
  api.state.applyRun = appRun("r52", "saved-w", { drive: { fixes: [{ id: "fx-mobile", step: "s1", q: "Phone Device Type", k: 1, to: "Mobile" }] } });
  await expect.poll(() => results("r52").flatMap((r) => r.fixes || []).find((f) => f.id === "fx-mobile"), { timeout: 20_000 }).toMatchObject({
    ok: false,
    reason: "no_option",
    options: ["Home", "Home Cellular"],
  });
  expect(Date.now() - started).toBeLessThan(20_000);
  // The choice already there stays.
  expect(await page.textContent("#phone-type")).toBe("Home Cellular");

  // Then another choice it has: it goes in.
  api.state.applyRun = appRun("r52", "saved-w", { drive: { fixes: [{ id: "fx-home", step: "s1", q: "Phone Device Type", k: 1, to: "Home" }] } });
  await expect.poll(() => page.textContent("#phone-type"), { timeout: 20_000 }).toBe("Home");
  await expect.poll(() => results("r52").flatMap((r) => r.fixes || []).find((f) => f.id === "fx-home"), { timeout: 15_000 }).toMatchObject({ ok: true });
  // Every report was one the app takes (never a 422 that leaves a fix "sent").
  expect(api.state.badFillResults).toBe(0);
  await page.close();
});

test("the profile says a home phone (spec 056 D2): the Workday-like list gets Home, not the cell", async () => {
  test.setTimeout(90_000);
  api.state.profile = { ...api.state.profile, phone_type: "home" };
  api.state.bundleVersion++;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill"]));
  api.state.applyRun = appRun("r54", "saved-w");
  const page = await ext.context.newPage();
  await page.goto(stepUrl(62, 2));
  await page.bringToFront();
  await expect.poll(() => reports("r54").some((r) => box(r, "Phone Device Type")), { timeout: 30_000 }).toBe(true);
  const one = reports("r54").filter((r) => box(r, "Phone Device Type")).at(-1);
  expect(box(one, "Phone Device Type")).toMatchObject({ a: "Home", from: "profile" });
  expect(await page.textContent("#phone-type")).toBe("Home");
  await page.close();
});
