// 053 (report: "filled nothing on LinkedIn Easy Apply pages 2–4"), in real
// Chromium: LinkedIn draws each Easy Apply step inside the same pop-up. One
// press fills step 1; with Super autofill on (its default) every later step
// fills as it appears — even a step that asks only Yes / No questions, which
// alone never looks like an application. Nothing is ever pressed for the user.
// Markup from public open-source code only (see the lab page's header).
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi, PERSON } from "./support/fake-api.js";
import { ROOT, launchExtension } from "./support/launch.js";

const URL = "https://www.linkedin.com/jobs/view/4012345678/";

let api;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
  const html = readFileSync(join(ROOT, "test", "lab", "linkedin-easy-apply-053.html"), "utf8");
  await ext.context.route(URL, (r) => r.fulfill({ status: 200, contentType: "text/html", body: html }));
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

const form = (page) => page.evaluate(() => window.__formData());

test("one press, then each later step in the same pop-up fills as it appears", async () => {
  api.state.profile = { ...PERSON.profile, authorized_to_work: true, requires_sponsorship: false, willing_to_relocate: true };
  api.state.bundleVersion++;
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill"]);
    await chrome.storage.sync.remove("je_super"); // Super autofill: on by default
  });
  const page = await ext.context.newPage();
  await page.goto(URL);
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect.poll(async () => (await form(page)).phone, { timeout: 15000 }).toBeTruthy();
  expect((await form(page)).email).toBe(PERSON.email);

  // The user moves on: step 2 asks only Yes / No questions.
  await page.locator("#next").click();
  await expect.poll(async () => (await form(page)).authorized, { timeout: 15000 }).toBe("Yes");
  await expect.poll(async () => (await form(page)).sponsor, { timeout: 15000 }).toBe("No");
  expect((await form(page)).step).toBe(2); // never moved on for the user

  await page.locator("#next").click();
  await expect.poll(async () => (await form(page)).relocate, { timeout: 15000 }).toBe("Yes");
  expect((await form(page)).step).toBe(3);
  await page.close();
});

test("with Super autofill off, a later step waits for a press", async () => {
  api.state.profile = { ...PERSON.profile, authorized_to_work: true, requires_sponsorship: false };
  api.state.bundleVersion++;
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill", "je_keep_filling"]);
    await chrome.storage.sync.set({ je_super: false });
  });
  const page = await ext.context.newPage();
  await page.goto(URL);
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect.poll(async () => (await form(page)).phone, { timeout: 15000 }).toBeTruthy();
  await page.locator("#next").click();
  await page.waitForTimeout(1500);
  expect((await form(page)).authorized).toBeUndefined();
  // A press on the Yes / No step fills it: the pop-up is still the application.
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect.poll(async () => (await form(page)).authorized, { timeout: 15000 }).toBe("Yes");
  await page.close();
});
