// Spec 053, in real Chromium on REAL application markup (test/real/): money,
// work eligibility and "how did you hear" are never guessed.
// - Workday's questionnaire (markup from public sources, cited in the page):
//   "authorized to work?" with two Yes choices gets the one without
//   sponsorship; the immigration follow-ups get Not Applicable; the required
//   salary box stays empty with a note.
// - A Greenhouse form saved live: the required "salary expectations" box is
//   never typed into when the job's pay isn't known (0.58.0 typed 95000).
// The option lists are drawn on a click by the test, as Workday draws them.
// Invented company and applicant.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi, PERSON } from "./support/fake-api.js";
import { ROOT, launchExtension } from "./support/launch.js";

const JOB = "https://northwind.wd5.myworkdayjobs.com/en-US/External/job/Maplewood-OR/Dispatcher_JR-2207";
const URL = `${JOB}/apply/applyManually`;
const GH = "https://job-boards.greenhouse.io/northwindpayroll/jobs/6522701";
const YES_FREE = "Yes, I am authorized to work in the U.S. without requiring employer sponsorship (U.S. Citizen/Permanent Resident)";
const YES_VISA = "Yes, I am authorized to work in the U.S. based on a visa or temporary status";

let api;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
  const wd = readFileSync(join(ROOT, "test", "real", "workday-c1-1.html"), "utf8");
  const gh = readFileSync(join(ROOT, "test", "real", "greenhouse-c1-1.html"), "utf8");
  await ext.context.route(URL, (r) => r.fulfill({ status: 200, contentType: "text/html", body: wd }));
  await ext.context.route(GH, (r) => r.fulfill({ status: 200, contentType: "text/html", body: gh }));
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

/** Workday's lists: drawn on a click (role=option > promptOption > promptLeafNode), the leaf takes the choice. */
async function drawLists(page, lists) {
  await page.evaluate((lists) => {
    window.__picked = {};
    for (const btn of document.querySelectorAll('button[aria-haspopup="listbox"]')) {
      btn.addEventListener("click", () => {
        document.querySelector("[data-automation-activepopup]")?.remove();
        const pop = document.createElement("div");
        pop.setAttribute("data-automation-activepopup", "true");
        pop.style.cssText = "position:absolute;background:#fff;border:1px solid #888;z-index:10";
        pop.innerHTML = `<ul role="listbox" style="list-style:none;margin:0;padding:0">${(lists[btn.name] || ["Yes", "No"])
          .map((o) => `<li role="option" style="height:24px;line-height:24px"><div data-automation-id="promptOption"><div data-automation-id="promptLeafNode">${o}</div></div></li>`)
          .join("")}</ul>`;
        const r = btn.getBoundingClientRect();
        pop.style.left = `${r.left + scrollX}px`;
        pop.style.top = `${r.bottom + scrollY}px`;
        document.body.appendChild(pop);
        btn.setAttribute("aria-expanded", "true");
        for (const leaf of pop.querySelectorAll('[data-automation-id="promptLeafNode"]')) {
          leaf.addEventListener("click", () => {
            btn.textContent = leaf.textContent;
            window.__picked[btn.name] = leaf.textContent;
            pop.remove();
            btn.setAttribute("aria-expanded", "false");
          });
        }
      });
    }
  }, lists);
}

async function reset(jobs) {
  api.state.profile = { ...PERSON.profile, authorized_to_work: true, requires_sponsorship: false, desired_salary: 95000, how_heard: "LinkedIn" };
  api.state.answers = [];
  api.state.bundleVersion++;
  api.state.jobs = jobs;
  api.state.jobsVersion++;
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill", "je_saved_cache", "je_not_this", "je_page_job"]);
    await chrome.storage.sync.set({ je_super: false }); // press-only
  });
}

test("Workday: the without-sponsorship Yes, Not Applicable follow-ups, salary left with a note", async () => {
  // Found on Indeed; its company page is this Workday posting (no pay on it).
  await reset([
    { id: "j1", job_listing_id: "l1", title: "Dispatcher", company: "Northwind Freight", location: "Maplewood, OR", url: "https://www.indeed.com/viewjob?jk=0a1b2c3d4e5f", company_url: JOB, applied_at: null, resume_id: null, cover_letter_id: null },
  ]);
  const page = await ext.context.newPage();
  await page.goto(URL);
  await drawLists(page, {
    q1: [YES_VISA, YES_FREE, "No"],
    q2: ["Yes", "No"],
    q3: ["H-1B", "TN", "F-1 OPT", "Not Applicable"],
    q4: ["Within 6 months", "6-12 months", "More than 12 months", "Not Applicable"],
  });
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect.poll(async () => (await page.evaluate(() => window.__picked)).q4, { timeout: 20000 }).toBe("Not Applicable");
  const picked = await page.evaluate(() => window.__picked);
  expect(picked).toEqual({ q1: YES_FREE, q2: "No", q3: "Not Applicable", q4: "Not Applicable" });
  await expect(page.locator("#primaryQuestionnaire--q5")).toHaveValue("");

  const s = await ext.bg({ type: "getFillSession", tabId: await ext.tabIdOf(page) });
  const need = Object.values(s.frames || {}).flatMap((f) => f.need_you || []);
  expect(need.find((n) => /salary expectations/.test(n.label))).toMatchObject({ reason: "pay_range", note: expect.stringMatching(/isn't known here/) });
  await page.close();
});

test("Greenhouse (saved live): the required salary box is never typed into with the job's pay unknown", async () => {
  // Its lists (drawn by the site's own scripts, left out) never open here: each waits out its time.
  test.setTimeout(150_000);
  await reset([]);
  const page = await ext.context.newPage();
  await page.goto(GH);
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect(page.locator("#first_name")).toHaveValue(PERSON.profile.first_name, { timeout: 20000 });
  const salary = page.getByLabel("What are your salary expectations for this role? (Base/OTE)");
  await expect(salary).toHaveValue("");
  const s = await ext.bg({ type: "getFillSession", tabId: await ext.tabIdOf(page) });
  const need = Object.values(s.frames || {}).flatMap((f) => f.need_you || []);
  expect(need.find((n) => /salary expectations/.test(n.label))).toMatchObject({ reason: "pay_range" });
  await page.close();
});
