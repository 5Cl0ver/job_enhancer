// 081 B: the 0.80.0 tester run on Datadog's Greenhouse EMBED page
// (job-boards.greenhouse.io/embed/job_app?for=datadog&token=7194969), from
// signed out to signed in, the way the tester did it. The real recording
// (test/real-private, git-ignored: skipped when missing), replayed at its real
// address; the shipped manifest; the panel's own buttons.
import { test, expect } from "@playwright/test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { PRIVATE_DIR, servePage } from "./support/real-pages.js";

const fileOf = (prefix) => (existsSync(PRIVATE_DIR) ? readdirSync(PRIVATE_DIR).find((f) => f.startsWith(prefix) && f.endsWith(".json")) : null);
const DATADOG_FILE = fileOf("1213-054952");
const HAVE = !!DATADOG_FILE;

/** The recording's top frame, at the address the tester had open; what was typed in it when saved is cleared. */
function recorded(file, url) {
  if (!HAVE) return null;
  const body = JSON.parse(readFileSync(join(PRIVATE_DIR, file), "utf8"));
  const html = body.frames
    .find((f) => (f.frameId || 0) === 0)
    .html.replace(/(<input[^>]*?)\svalue="[^"]*"/gi, "$1")
    .replace(/(<textarea[^>]*>)[^<]*(<\/textarea>)/gi, "$1$2");
  return { url, frames: [{ url, html }] };
}
const EMBED = "https://job-boards.greenhouse.io/embed/job_app?for=datadog&token=7194969";
const DATADOG = recorded(DATADOG_FILE, EMBED);
const DD_LINKEDIN = "#question_59674544";
const LINKEDIN = "https://www.linkedin.com/in/wren-tester-qa081";

test.skip(!HAVE, "needs the tester's 0.80.0 Datadog embed recording in test/real-private");

let api;
test.beforeAll(async () => {
  api = await startFakeApi();
});
test.afterAll(async () => {
  await api?.close();
});
test.beforeEach(() => {
  api.reset();
  api.clearCalls();
  api.state.answers = [];
  api.state.promoted = true;
  api.state.jobs = [];
  api.state.jobsVersion++;
  api.state.bundleVersion++;
});

async function panelFor(out, tabPage) {
  const p = await out.context.newPage();
  await p.setViewportSize({ width: 380, height: 1400 });
  await p.goto(`chrome-extension://${out.extensionId}/dist/panel/index.html?tab=${await out.tabIdOf(tabPage)}`);
  return p;
}

async function open(out) {
  await servePage(out.context, { frames: DATADOG.frames }, api.url);
  const p = await out.context.newPage();
  await p.goto(EMBED, { waitUntil: "domcontentloaded" });
  await expect.poll(async () => !!(await out.fillState(p))?.form, { timeout: 15000 }).toBe(true);
  return p;
}

async function signInOnPanel(panel) {
  await panel.getByRole("button", { name: /sign in with a password/i }).click();
  await panel.getByLabel(/email/i).fill("wren@example.com");
  await panel.getByLabel(/password/i).fill("pw");
  await panel.getByRole("button", { name: /^sign in$/i }).click();
}

const savedJob = (url) => ({
  id: "dd1",
  job_listing_id: "l-dd1",
  title: "AI Research Engineer - Datadog AI Research",
  company: "Datadog",
  location: "New York, NY",
  url,
  applied_at: null,
});

// 1a: the embed page is the saved job, however it was saved: the board's own
// page or the company's careers page (?gh_jid=). The tester's account had no
// Datadog job saved (the panel's own list), so "Which job is this?" was right.
for (const [how, url] of [
  ["its Greenhouse board page", "https://job-boards.greenhouse.io/datadog/jobs/7194969"],
  ["Datadog's careers page (?gh_jid=)", "https://careers.datadoghq.com/detail/7194969/?gh_jid=7194969"],
]) {
  test(`1a: a Datadog job saved from ${how} is known on the embed page: no "Which job is this?"`, async () => {
    test.setTimeout(90_000);
    api.state.jobs = [savedJob(url), { ...savedJob("https://job-boards.greenhouse.io/discord/jobs/8945798002"), id: "dc1", job_listing_id: "l-dc1", title: "Help Desk Technician", company: "Discord" }];
    api.state.jobsVersion++;
    const out = await launchExtension({ apiUrl: api.url });
    try {
      const page = await open(out);
      const panel = await panelFor(out, page);
      await expect(panel.getByRole("heading", { name: "AI Research Engineer - Datadog AI Research" })).toBeVisible({ timeout: 15000 });
      await expect(panel.getByTestId("which-job")).toHaveCount(0);
    } finally {
      await out.close();
    }
  });
}

// 1b: the tester filled signed out (1 box: LinkedIn, the only thing kept on
// this browser), signed in, pressed Add, and the panel went on showing that
// signed-out fill as "1 of 16 filled", every name and email box "Not in your
// profile yet". Nothing had filled again (fill is press-only): the panel now
// says so, and Fill again fills from the profile.
test("1b: after signing in, a fill made signed out says so; Fill again fills from the profile", async () => {
  test.setTimeout(120_000);
  api.state.profile = { ...api.state.profile, linkedin_url: null };
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    const page = await open(out);
    // What was typed on another application, kept on this browser while signed out.
    await page.locator(DD_LINKEDIN).click();
    await page.keyboard.type(LINKEDIN);
    await page.keyboard.press("Tab");
    await expect
      .poll(() => out.worker.evaluate(async () => ((await chrome.storage.local.get("je_answer_queue")).je_answer_queue || []).map((e) => e.answer)), { timeout: 15000 })
      .toContain(LINKEDIN);
    // A fresh page, as on the next visit: the box empty again.
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect.poll(async () => !!(await out.fillState(page))?.form, { timeout: 15000 }).toBe(true);
    await expect(page.locator(DD_LINKEDIN)).toHaveValue("");
    const panel = await panelFor(out, page);
    await expect(panel.getByText("Signed out: answers you type are kept on this browser.")).toBeVisible({ timeout: 10000 });
    await panel.getByRole("button", { name: "Fill", exact: true }).click();
    await expect(panel.getByTestId("signed-out-note")).toContainText("Filled 1 box.", { timeout: 15000 });
    await expect(page.locator("#first_name")).toHaveValue("");

    await signInOnPanel(panel);
    const ask = panel.getByTestId("signed-out-answers");
    await expect(ask).toBeVisible({ timeout: 15000 });
    await ask.getByRole("button", { name: "Add", exact: true }).click();
    await expect(ask).toContainText("Added to your account.");
    // The fill shown is the signed-out one (the tester's "1 of 16 filled"):
    // said plainly, nothing filled by itself.
    await expect(panel.getByTestId("fill-headline")).toHaveText(/^1 of \d+ filled$/, { timeout: 15000 });
    await expect(panel.getByTestId("fill-status")).toContainText("Filled while you were signed out. Press Fill again to use your profile.", { timeout: 15000 });
    await page.waitForTimeout(2000);
    await expect(page.locator("#first_name")).toHaveValue("");

    await panel.getByRole("button", { name: "Fill again" }).click();
    await expect(page.locator("#first_name")).toHaveValue(api.state.profile.first_name, { timeout: 20000 });
    await expect(panel.getByTestId("fill-status")).not.toContainText("signed out", { timeout: 15000 });
  } finally {
    await out.close();
  }
});

// 2: signed out there is no account to send a saved page to (and nothing to
// tell which details are personal): the button is there, off, and says why.
test("2: signed out, 'Save this page for testing' is shown off, with 'Sign in to save this page for testing.'", async () => {
  test.setTimeout(90_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    const page = await open(out);
    const panel = await panelFor(out, page);
    await expect(panel.getByText("Signed out: answers you type are kept on this browser.")).toBeVisible({ timeout: 10000 });
    const save = panel.getByRole("button", { name: "Save this page for testing" });
    await expect(save).toBeVisible();
    await expect(save).toBeDisabled();
    await expect(panel.getByText("Sign in to save this page for testing.")).toBeVisible();
    expect(api.state.recordings).toHaveLength(0);
  } finally {
    await out.close();
  }
});

// 3: Peraton's iCIMS sign-in (0.80.0 tester run, Next stuck behind hCaptcha):
// "This box" named the privacy notice agreement. The tester had typed the
// email, ticked both agreements, then pressed Next: the card is for the last
// box they were in (a button is no box), and that box is an agreement only
// they tick. Correct: nothing changed; this checks it stays so.
const PERATON_FILE = fileOf("1213-062437");
test("3: Peraton, after ticking both agreements and pressing Next, 'This box' is the last box ticked: an agreement only you tick", async () => {
  test.skip(!PERATON_FILE, "needs the tester's 0.80.0 Peraton recording in test/real-private");
  test.setTimeout(90_000);
  const url = "https://careers-peraton.icims.com/jobs/171666/field-services-technician/login";
  const body = JSON.parse(readFileSync(join(PRIVATE_DIR, PERATON_FILE), "utf8"));
  // The sign-in form itself (the page's inner frame), as it was before the tester's input.
  const html = body.frames
    .find((f) => f.boxes?.length)
    .html.replace(/(<input[^>]*?)\svalue="\[EMAIL\]"/gi, "$1")
    .replace(/(<input[^>]*?)\schecked(?=[\s>])/gi, "$1")
    .replace(/\sdisabled="disabled"/gi, "");
  const out = await launchExtension({ apiUrl: api.url });
  try {
    await servePage(out.context, { frames: [{ url, html }] }, api.url);
    const page = await out.context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect.poll(async () => !!(await out.fillState(page))?.form, { timeout: 15000 }).toBe(true);
    const panel = await panelFor(out, page);
    // The recording kept no styles: the page's loading overlay lies over the
    // form, so the boxes are reached with the keyboard, as by Tab.
    await page.bringToFront();
    await page.locator("#email").focus();
    await page.keyboard.type("wren@example.com");
    await page.locator("#accept_privacy").focus();
    await page.keyboard.press("Space");
    await page.locator("#accept_gdpr").focus();
    await page.keyboard.press("Space");
    await expect(page.locator("#accept_gdpr")).toBeChecked();
    // Next: on the live page it waited on hCaptcha; here it goes nowhere.
    await page.locator("#enterEmailSubmitButton").focus();
    const card = panel.getByTestId("focus-card");
    await expect(card).toContainText("I accept the Peraton Job Application Privacy Notice", { timeout: 10000 });
    await expect(card).toContainText("An agreement: only you tick it.");
  } finally {
    await out.close();
  }
});
