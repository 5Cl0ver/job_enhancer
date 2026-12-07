// Spec 056 (B): ADP Workforce Now, in real Chromium with the real extension.
//
// - Public (test/real/adp-056-*.html: structure real, names invented): the
//   job view's Save reads the employer from the header logo (B3); the
//   "Review your application" step is checked against the profile from the
//   side panel, nothing on the page changed (B2).
// - Private (the tester's saved pages in test/real-private/, git-ignored;
//   skipped when they're missing): the guest "Tell us about yourself" step
//   with boxes that keep only what's typed key by key (B1), and the tester's
//   own review step (B2).
// Invented applicant only.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PERSON, startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { PUBLIC_DIR, privateRecordings, servePage } from "./support/real-pages.js";

let api;
let ext;

const recording = (prefix) => privateRecordings().find((r) => r.name.startsWith(prefix)) || null;

test.describe.configure({ timeout: 90_000 });

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.jobs = [];
  api.state.jobsVersion++;
  api.state.answers = [];
  api.state.bundleVersion++;
  await ext.seedSignedIn();
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved"]);
    await chrome.storage.sync.set({ je_super: false });
  });
});

/** A saved page and the address it lived at ("real-posting ats=… url=…"). */
function posting(name) {
  const html = readFileSync(join(PUBLIC_DIR, name), "utf8");
  return { html, url: /real-posting ats=\S+ url=(\S+)/.exec(html)[1] };
}

/** Serve `html` at its address, open it, then the side panel beside it. */
async function panelBeside(url, html) {
  const route = `${new URL(url).origin}/mascsr/**`;
  await ext.context.route(route, (r) => r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html }));
  const tab = await ext.context.newPage();
  await tab.goto(url);
  const tabId = await ext.worker.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id, url);
  const panel = await ext.context.newPage();
  const errors = [];
  panel.on("pageerror", (e) => errors.push(e.message));
  await panel.setViewportSize({ width: 380, height: 760 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${tabId}`);
  return {
    tab,
    panel,
    errors,
    close: async () => {
      await Promise.all([tab.close(), panel.close()]);
      await ext.context.unroute(route);
    },
  };
}

/** The fill's lists for a tab: what's left for the user, and "check this". */
async function lists(page) {
  const tabId = await ext.tabIdOf(page);
  const s = await ext.bg({ type: "getFillSession", tabId });
  const frames = Object.values(s?.frames || {});
  return { need: frames.flatMap((f) => f.need_you || []), check: frames.flatMap((f) => f.check || []) };
}

test("ADP job view: Save reads the employer from the header logo, with title, place and description (B3)", async () => {
  const { html, url } = posting("adp-056-1.html");
  const { panel, errors, close } = await panelBeside(url, html);
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByText("Saved: Bench Test Technician at Quillon Instruments, Inc.")).toBeVisible();
  const [{ body }] = api.calls("/v1/saved-jobs/manual");
  expect(body).toMatchObject({ title: "Bench Test Technician", company: "Quillon Instruments, Inc.", location: "Fernwick, QX, US" });
  expect(body.description).toMatch(/^Position: Bench Test Technician/);
  expect(errors).toEqual([]);
  await close();
});

test("ADP review step: the panel knows it, one press lists what differs from the profile, nothing on the page changes (B2)", async () => {
  const { html, url } = posting("adp-056-review.html");
  const { tab, panel, errors, close } = await panelBeside(url, html);
  const before = await tab.evaluate(() => document.body.innerHTML);
  await expect(panel.getByTestId("fill-status")).toHaveText(/Review page: check your answers against your profile/);
  await panel.getByRole("button", { name: "Check against my profile" }).click();
  await expect(panel.getByTestId("fill-status")).toHaveText(/5 answers differ from your profile/);
  for (const t of ["Wren Old", "wren.old@example.com", "555-010-9999", "12 Elm Street, Apt 3, Harborview, Oregon 97000, Fernwick, US", "60000 USD Annually"]) {
    await expect(panel.getByText(`On the page: ${t}`)).toBeVisible();
  }
  await expect(panel.getByText(`Your profile says ${PERSON.profile.first_name} ${PERSON.profile.last_name}`)).toBeVisible();
  // Read-only: no "Use mine" for a review row, and the page is as it was.
  await expect(panel.getByRole("button", { name: /Use mine|Use my profile for all/ })).toHaveCount(0);
  await expect(panel.getByText("To change it, use Edit on the page.").first()).toBeVisible();
  expect(await tab.evaluate(() => document.body.innerHTML)).toBe(before);
  expect(errors).toEqual([]);
  await close();
});

// The tester's guest step, as their page behaved: script-set and pasted
// values emptied, keys typed by hand kept. The page's own copy of each name
// box follows its keys; leaving the box (or a change) draws that copy.
const KEYS_ONLY = () => {
  const model = new WeakMap();
  const boxes = (e) => e.target instanceof HTMLInputElement && e.target.type === "text" && /^guest/.test(e.target.id);
  document.addEventListener("keyup", (e) => boxes(e) && model.set(e.target, e.target.value), true);
  const draw = (e) => {
    if (boxes(e) && e.target.value !== (model.get(e.target) || "")) e.target.value = model.get(e.target) || "";
  };
  document.addEventListener("change", draw, true);
  document.addEventListener("blur", draw, true);
};

test("ADP guest 'Tell us about yourself' (saved page): first, last and email stay in boxes that keep only typed keys (B1)", async () => {
  const real = recording("1204-212703");
  test.skip(!real, "The tester's ADP guest page isn't in test/real-private/.");
  const undo = await servePage(ext.context, real, api.url);
  const page = await ext.context.newPage();
  await page.addInitScript(KEYS_ONLY);
  await page.goto(real.url, { waitUntil: "domcontentloaded" });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  await expect(page.locator("#guestFirstName")).toHaveValue(PERSON.profile.first_name);
  await expect(page.locator("#guestLastName")).toHaveValue(PERSON.profile.last_name);
  await expect(page.locator("#guestEmail")).toHaveValue(PERSON.email);
  // Left and back: still there (the page's own copy has them).
  await page.locator("#guestFirstName").focus();
  await page.locator("#guestLastName").focus();
  await expect(page.locator("#guestFirstName")).toHaveValue(PERSON.profile.first_name);
  const rejected = (await lists(page)).need.filter((n) => n.reason === "rejected").map((n) => n.label);
  expect(rejected).toEqual([]);
  await page.close();
  await undo();
});

test("ADP review step (saved page): the tester's old draft is listed against the profile (B2)", async () => {
  const real = recording("1204-213640");
  test.skip(!real, "The tester's ADP review page isn't in test/real-private/.");
  const undo = await servePage(ext.context, real, api.url);
  const page = await ext.context.newPage();
  await page.goto(real.url, { waitUntil: "domcontentloaded" });
  // The saved page's values are scrubbed: an invented old draft in their place.
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".self-review-content-personalInfo span")];
    const put = ["Wren Old", "wren@example.com", "555-010-4477", "555-010-4477", "12 Ferry Lane, Harborview, Oregon 97000, Fernwick, US"];
    rows.forEach((s, i) => (s.textContent = put[i] ?? s.textContent));
    for (const q of document.querySelectorAll(".self-review-content-question")) {
      if (/desired salary/i.test(q.textContent)) q.querySelector(".self-review-content-question-answer").textContent = "60000  USD  Annually";
    }
  });
  await expect.poll(async () => (await ext.fillState(page))?.review).toBe(true);
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const { check } = await lists(page);
  expect(check.map((c) => [c.label, c.value, c.want])).toEqual([
    ["Name", "Wren Old", `${PERSON.profile.first_name} ${PERSON.profile.last_name}`],
    ["What is your desired salary?", "60000 USD Annually", String(PERSON.profile.desired_salary)],
  ]);
  const status = (await ext.fillState(page))?.status;
  expect(status).toMatchObject({ phase: "done", review: true, checks: 2 });
  await page.close();
  await undo();
});
