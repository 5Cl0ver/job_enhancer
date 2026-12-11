// 071 A, "Fills that stick", in real Chromium with the lab's own scripts
// running (test/lab/fills-stick-071.html): a box that keeps only what a person
// typed is typed again like a person (once), the phone goes into one phone
// box, the email never into a text area — and the fill record says which rung
// of the write ladder took, never a value. Invented applicant only.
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
  api.state.fillRecords = [];
  api.state.fillRecordsStatus = null;
  api.state.bundleVersion++;
  await ext.seedSignedIn();
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill", "je_fill_records"]));
});

const P = PERSON.profile;

test("boxes that keep only typed keys are typed like a person; one phone box; no email in a text area", async () => {
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/fills-stick-071.html"));
  const res = await ext.autofill(page);
  expect(res.ok).toBe(true);

  // What the page really holds once it has settled (and the re-check ran).
  await expect(page.locator("#first")).toHaveValue(P.first_name);
  await expect(page.locator("#email")).toHaveValue(PERSON.email);
  // Rung 2 at once: the text area dropped the value set by script.
  await expect.soft(page.locator("#street")).toHaveValue(P.address_line1);
  // Rung 2 at the re-check: emptied after it was left, typed again, kept.
  await page.waitForTimeout(1200);
  await expect.soft(page.locator("#phone")).toHaveValue(P.phone);
  // One phone box: never Home or Alternate beside the main one.
  await expect.soft(page.locator("#home")).toHaveValue("");
  await expect.soft(page.locator("#alt")).toHaveValue("");
  // Never the email in a text area that only mentions email.
  await expect.soft(page.locator("#notes")).toHaveValue("");

  expect(test.info().errors).toEqual([]);

  // The record, sent when the step is left: which rung took, as a fixed word.
  await page.locator("#next").click();
  await page.close();
  await expect.poll(() => api.state.fillRecords.length, { timeout: 10_000 }).toBe(1);
  const by = Object.fromEntries(api.state.fillRecords[0].boxes.map((b) => [b.meaning, b]));
  expect(by.first_name).toMatchObject({ outcome: "verified", method: "set" });
  expect(by.address_line1).toMatchObject({ outcome: "verified", method: "typed" });
  expect(by.phone).toMatchObject({ outcome: "verified", method: "typed" });
  const sent = JSON.stringify(api.calls("/v1/extension/fill-records").map((c) => c.body));
  for (const secret of [P.first_name, P.phone, "555", P.address_line1, PERSON.email, "Marrow"]) {
    expect(sent.includes(secret), `a fill record must never hold "${secret}"`).toBe(false);
  }
});
