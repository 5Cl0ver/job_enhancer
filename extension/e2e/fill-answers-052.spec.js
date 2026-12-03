// Spec 052, in real Chromium on a Workday lab copy served at an invented
// Workday address: a wrong answer is worse than a blank one. The relatives
// question is never guessed Yes (even with a Yes remembered from another
// site), a yearly pay never goes in for a job paid by the hour (the note says
// why), and "How many years of work experience?" gets the résumé's years
// while years with one tool are left with a note. Invented company and applicant.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi, PERSON } from "./support/fake-api.js";
import { ROOT, launchExtension } from "./support/launch.js";

const JOB = "https://brightwater.wd5.myworkdayjobs.com/en-US/External/job/Harborview-OR/Patient-Access-Representative_JR-5201";
const URL = `${JOB}/apply/applyManually`;
const RELATIVES = "Do you have any relatives currently working at Brightwater Health or serving on its Board of Directors?";

let api;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
  const html = readFileSync(join(ROOT, "test", "lab", "workday-questions-052.html"), "utf8");
  await ext.context.route(URL, (r) => r.fulfill({ status: 200, contentType: "text/html", body: html }));
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

test("relatives never guessed, pay that fits the job, years from the résumé", async () => {
  api.state.profile = { ...PERSON.profile, authorized_to_work: true, desired_salary: 95000 };
  // A Yes to the same question, given on another site.
  api.state.answers = [{ question_key: RELATIVES.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim(), question_text: RELATIVES, answer: "Yes" }];
  api.state.years = 4;
  api.state.bundleVersion++;
  // The saved job this application is for pays $28–$38 an hour.
  api.state.jobs = [
    { id: "j1", job_listing_id: "l1", title: "Patient Access Representative", company: "Brightwater Health", location: "Harborview, OR", url: JOB, applied_at: null, resume_id: null, cover_letter_id: null, salary_min: 28, salary_max: 38, salary_period: "hourly" },
  ];
  api.state.jobsVersion++;
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill", "je_saved_cache", "je_not_this", "je_page_job"]);
    await chrome.storage.sync.set({ je_super: false }); // press-only
  });

  const page = await ext.context.newPage();
  await page.goto(URL);
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect.poll(async () => (await page.evaluate(() => window.__formData())).authorized, { timeout: 15000 }).toBe("Yes");
  const data = await page.evaluate(() => window.__formData());
  expect(data.relatives).toBeUndefined(); // never picked
  await expect(page.locator("#relatives")).toHaveText("Select One");
  await expect(page.locator("#relativeName")).toHaveCount(0);
  await expect(page.locator("#salary")).toHaveValue("");
  await expect(page.locator("#years")).toHaveValue("4");
  await expect(page.locator("#yearsWith")).toHaveValue("");

  const s = await ext.bg({ type: "getFillSession", tabId: await ext.tabIdOf(page) });
  const need = Object.values(s.frames || {}).flatMap((f) => f.need_you || []);
  const by = (re) => need.find((n) => re.test(n.label));
  expect(by(/salary expectations/)).toMatchObject({ reason: "pay_range", note: "This job pays $28–$38 an hour. Your saved pay is $95,000 a year." });
  expect(by(/relatives/)).toMatchObject({ reason: "unknown", saved: "Yes" });
  expect(by(/Epic Systems/).note).toBe("Your résumé shows 4 years of work in all. How many with Epic Systems is yours to say.");
  await page.close();
});
