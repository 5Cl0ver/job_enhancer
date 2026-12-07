// Spec 055 row 1: a one-time code the site sends ("Enter the Verification
// Code") is never learned, never filled, never offered — on any site — and a
// code learned before 0.61.0 is never used again. Real Chromium, real clicks
// and real typing, the lab's guest application with its code pop-up
// (test/lab/verify-code.html), the fake server. Invented applicant only.
import { test, expect } from "@playwright/test";
import { startFakeApi, PERSON } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { launchExtension } from "./support/launch.js";

let api;
let lab;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  lab = await startLabServer();
  ext = await launchExtension({ apiUrl: api.url });
});

test.afterAll(async () => {
  await ext?.close();
  await lab?.close();
  await api?.close();
});

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.answers = [];
  api.state.taught = [];
  api.state.history = null;
  api.state.promoted = true;
  api.state.bundleVersion++;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill"]));
});

const OLD_CODE = "399723";

/** What the panel's session lists for the user on this tab. */
async function needs(page) {
  const s = await ext.bg({ type: "getFillSession", tabId: await ext.tabIdOf(page) });
  return Object.values(s?.frames || {}).flatMap((f) => f.need_you || []);
}

/** Open the guest form, press Autofill, ask for the code (a real click), press Autofill again (as Super autofill or "Fill again" does). */
async function toCodeBox(page, url) {
  await page.goto(url);
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect(page.locator("#first")).toHaveValue(PERSON.profile.first_name);
  await page.locator("#send-code").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  // (A press while the first is still finishing says busy: pressed again.)
  let again = await ext.autofill(page);
  for (let i = 0; again.busy && i < 20; i++) {
    await new Promise((r) => setTimeout(r, 250));
    again = await ext.autofill(page);
  }
  expect(again.ok).toBe(true);
}

test("a code typed into the site's code box is never learned, and never typed on the next site", async () => {
  const a = await ext.context.newPage();
  await toCodeBox(a, lab.url("/lab/verify-code.html"));
  const code = a.locator("#vcode");
  await expect(code).toHaveValue("");
  // The user types the code from their email and presses Verify.
  await code.click();
  await a.keyboard.type(OLD_CODE, { delay: 30 });
  await a.locator("#verify-btn").click();
  await expect(a.locator("#status")).toHaveText("Verified.");
  // Moving on saves what the user typed (spec 018) — never the code. (Before
  // 0.61.0 the code was sent well within this time: seen failing, spec 055.)
  await new Promise((r) => setTimeout(r, 1500));
  expect(JSON.stringify(api.calls().filter((c) => /custom-answers/.test(c.path)))).not.toContain(OLD_CODE);
  expect(api.state.answers.map((x) => x.answer)).not.toContain(OLD_CODE);

  // Another site, the same kind of pop-up: the box stays empty, listed for the user.
  api.state.bundleVersion++;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill"]));
  const b = await ext.context.newPage();
  await toCodeBox(b, lab.otherOrigin("/lab/verify-code.html"));
  await expect(b.locator("#vcode")).toHaveValue("");
  await expect.poll(async () => (await needs(b)).find((n) => /verification code/i.test(n.label))?.reason, { timeout: 8000 }).toBe("secret");
  await Promise.all([a.close(), b.close()]);
});

test("a code learned by an older Job Catcher is never typed or offered: the box is listed as a code the site sent you", async () => {
  // Kept on the account before 0.61.0, every way an answer is keyed.
  api.state.answers = [
    { question_key: "verification code", question_text: "Verification Code", answer: OLD_CODE },
    { question_key: "enter the verification code", question_text: "Enter the Verification Code", answer: OLD_CODE },
    { question_key: "127.0.0.1|verification code", question_text: "Verification Code", answer: OLD_CODE },
  ];
  api.state.bundleVersion++;
  const page = await ext.context.newPage();
  await toCodeBox(page, lab.otherOrigin("/lab/verify-code.html"));
  await expect(page.locator("#vcode")).toHaveValue("");
  await expect.poll(async () => (await needs(page)).find((n) => /verification code/i.test(n.label))?.reason, { timeout: 8000 }).toBe("secret");
  const listed = (await needs(page)).find((n) => /verification code/i.test(n.label));
  expect(listed.saved).toBeUndefined(); // never "Use saved answer"

  // The panel says why, in plain words, and offers no answer box.
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 380, height: 900 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  const row = panel.getByRole("listitem").filter({ hasText: "Verification Code" });
  await expect(row.getByText("A code the site sent you")).toBeVisible({ timeout: 8000 });
  await expect(row.getByRole("button", { name: /Use saved answer|Answer/ })).toHaveCount(0);
  await expect(panel.getByText(OLD_CODE)).toHaveCount(0);
  await Promise.all([page.close(), panel.close()]);
});

for (const box of ["autocomplete", "name", "near"]) {
  test(`a code box marked by ${box} is never filled from an old answer`, async () => {
    api.state.answers = [
      { question_key: "code", question_text: "Code", answer: OLD_CODE },
      { question_key: "123456", question_text: "123456", answer: OLD_CODE },
      { question_key: "verification code sent to your email address", question_text: "Verification Code sent to your email address", answer: OLD_CODE },
    ];
    api.state.bundleVersion++;
    const page = await ext.context.newPage();
    await toCodeBox(page, lab.otherOrigin(`/lab/verify-code.html?box=${box}`));
    const values = await page.evaluate(() => window.__formData());
    expect(Object.values(values)).not.toContain(OLD_CODE);
    await page.close();
  });
}
