// 085 E "forms it could not see": boxes the live run left silent because
// Job Catcher never saw them. Real Chromium, the built extension, the fake
// server, lab pages shaped like the recorded real ones (structure kept, every
// personal value replaced). Invented applicant only.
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
  api.setDelay(0);
  api.clearCalls();
  api.state.aiFill = {};
});

test("SmartRecruiters-style: boxes drawn late inside shadow roots are found and filled", async () => {
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/shadow-late-085e.html"));
  // The form is reported once its boxes appear (they appear ~3 s in, with no
  // change to the page's own document), and one press fills them.
  const res = await ext.autofill(page);
  expect(res.ok).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__formData())).toEqual({
    first: "Wren",
    last: "Calloway",
    email: PERSON.email,
    confirm: PERSON.email,
  });
  await page.close();
});
