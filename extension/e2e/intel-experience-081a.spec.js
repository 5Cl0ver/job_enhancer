// 081 A: Intel Workday "My Experience", on the 0.80.0 tester's own saved
// pages (Grok, 2026-12-13: test/real-private/, git-ignored; each test is
// skipped when its page is missing). Served at their real addresses; nothing
// reaches a real site. Invented applicant (the fake server's) only.
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { privateRecordings, servePage } from "./support/real-pages.js";

let api;
let ext;

const recording = (prefix) => privateRecordings().find((r) => r.name.startsWith(prefix)) || null;
const fix = (u) => String(u || "").replace(/\[[A-Z_]+\]/g, "tenant");
const atHome = (saved) => ({ ...saved, url: fix(saved.url), frames: saved.frames.map((f) => ({ ...f, url: fix(f.url) })) });
// The tester's pages: My Information, My Experience on arrival (rows already
// put in by Workday from the résumé), My Experience after Delete + Add.
const INFO = "1213-053550";
const EXPERIENCE = "1213-053821";

test.describe.configure({ timeout: 150_000 });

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
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved"]);
    await chrome.storage.sync.set({ je_super: true });
  });
});

async function panelFor(page) {
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 400, height: 1400 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  return panel;
}

/** Workday's Save and Continue, as it is live: the next step drawn in place (same address). */
async function nextStepInPlace(page, saved) {
  await page.evaluate((h) => {
    const doc = new DOMParser().parseFromString(h, "text/html");
    document.body.innerHTML = doc.body.innerHTML;
  }, saved.frames[0].html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, ""));
}

/** Every Work Experience row's boxes, as the page holds them. */
const rows = (page) =>
  page.evaluate(() => [...document.querySelectorAll('[id^="workExperience-"]')].filter((el) => /^(INPUT|TEXTAREA)$/.test(el.tagName)).map((el) => `${el.id}=${el.type === "checkbox" ? el.checked : el.value}`));

async function open(prefix) {
  const saved = atHome(recording(prefix));
  const undo = await servePage(ext.context, { frames: saved.frames }, api.url);
  const page = await ext.context.newPage();
  await page.goto(saved.url, { waitUntil: "domcontentloaded" });
  return { page, undo, saved };
}

test("item 1: with no press in this application, the panel says Super autofill waits for the first press (the tester's run)", async () => {
  test.skip(!recording(INFO) || !recording(EXPERIENCE), "The tester's Intel pages aren't in test/real-private/.");
  // Re-signed in, My Information (no Autofill press), Save and Continue.
  const { page, undo } = await open(INFO);
  const panel = await panelFor(page);
  await expect(panel.getByTestId("fill-headline")).toHaveText("Ready to fill", { timeout: 10000 });
  await nextStepInPlace(page, atHome(recording(EXPERIENCE)));
  await page.waitForTimeout(6000);
  // Nothing starts by itself (Super autofill starts at a press), and the
  // panel says that plainly — never only "On".
  const tabId = await ext.tabIdOf(page);
  expect((await ext.bg({ type: "getFillSession", tabId }))?.presence?.status ?? null).toBeNull();
  await expect(panel.getByTestId("super-autofill-line")).toHaveText("On: press Autofill once and every next page of this application fills by itself.");
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("item 1: after a press on My Information, Super autofill runs on My Experience and says it filled nothing (no work history read: never 'already in')", async () => {
  test.skip(!recording(INFO) || !recording(EXPERIENCE), "The tester's Intel pages aren't in test/real-private/.");
  const { page, undo } = await open(INFO);
  expect((await ext.autofill(page)).ok).toBe(true);
  const panel = await panelFor(page);
  await expect(panel.getByTestId("super-autofill-line")).toHaveText("On: every next page of this application fills by itself.", { timeout: 10000 });
  const tabId = await ext.tabIdOf(page);
  const pressed = (await ext.bg({ type: "getFillSession", tabId }))?.presence?.status?.at || 0;
  await nextStepInPlace(page, atHome(recording(EXPERIENCE)));
  const before = await rows(page);
  await expect
    .poll(async () => {
      const st = (await ext.bg({ type: "getFillSession", tabId }))?.presence?.status;
      return st && st.at > pressed ? st.phase : "";
    }, { timeout: 90_000 })
    .toBe("done");
  // The fake server has no work history to compare the rows with: the panel
  // says nothing was filled and asks for a look — never that the rows match
  // the résumé, and never "Ready to fill" again.
  await expect(panel.getByTestId("fill-headline")).toHaveText("Nothing filled", { timeout: 10000 });
  await expect(panel.getByTestId("fill-status")).toHaveText("Super autofill ran. Nothing filled here. Check your résumé sections, then continue.");
  // No row was emptied or changed.
  expect(await rows(page)).toEqual(before);
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("item 1: a press on My Experience that fills nothing: the headline and the line agree", async () => {
  test.skip(!recording(EXPERIENCE), "The tester's Intel My Experience page isn't in test/real-private/.");
  const { page, undo } = await open(EXPERIENCE);
  const before = await rows(page);
  const res = await ext.autofill(page);
  expect(res).toMatchObject({ ok: true, filled: 0, need: 0 });
  const panel = await panelFor(page);
  await expect(panel.getByTestId("fill-headline")).toHaveText("Nothing filled", { timeout: 10000 });
  await expect(panel.getByTestId("fill-status")).toHaveText("Nothing filled here. Check your résumé sections, then continue.");
  expect(await rows(page)).toEqual(before);
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("items 2 and 3: a box in a Work Experience row is never 'This box: Work Experience 1', and the card never changes a row", async () => {
  test.skip(!recording(EXPERIENCE), "The tester's Intel My Experience page isn't in test/real-private/.");
  const { page, undo } = await open(EXPERIENCE);
  const panel = await panelFor(page);
  const tabId = await ext.tabIdOf(page);
  const before = await rows(page);
  const card = async () => (await ext.bg({ type: "getFillSession", tabId }))?.focus?.field?.label ?? null;
  // As the tester's script left it: row 3's Job Title in focus. And each
  // row's "I currently work here" box.
  for (const [id, label] of [
    ["workExperience-7--jobTitle", "Job Title"],
    ["workExperience-5--currentlyWorkHere", "I currently work here"],
    ["workExperience-7--companyName", "Company"],
    ["workExperience-7--currentlyWorkHere", "I currently work here"],
    ["workExperience-6--roleDescription", "Role Description"],
  ]) {
    await page.locator(`[id="${id}"]`).focus();
    await expect.poll(card, { timeout: 5000, message: id }).toBe(label);
  }
  await expect(panel.locator("body")).not.toContainText("Work Experience 1");
  // Nothing on the page moved (the card only reads).
  await page.waitForTimeout(3000);
  expect(await rows(page)).toEqual(before);
  await Promise.all([page.close(), panel.close()]);
  await undo();
});
