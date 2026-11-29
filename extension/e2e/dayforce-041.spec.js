// Spec 041: Job Catcher on Dayforce, in real Chromium against the lab's copy
// of Dayforce's application (test/lab/dayforce-form: Ant Design's Form,
// Select and Input with Dayforce's own field ids, its "+1" dialing-code
// pickers, a State list that loads after the Country, a City emptied by a new
// State, two "Import Resume" boxes for one résumé that Dayforce reads when
// the upload is done, Update per section).
// Every check reads the form's own state. Invented applicant only.
import { test, expect } from "@playwright/test";
import { startFakeApi, PERSON } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { launchExtension } from "./support/launch.js";

let api;
let lab;
let ext;

const HISTORY = {
  work: [{ title: "Support Analyst", company: "Quillstone", location: "Salem, OR", start_month: 1, start_year: 2020, end_month: 2, end_year: 2023, current: false, description: "Helped 200 users." }],
  // The résumé gives the school's end, not its start.
  education: [{ school: "Harborview Community College", degree: "Associate", field_of_study: "Computer Science", start_year: null, end_year: 2019 }],
  skills: ["Python"],
  certifications: [],
  websites: [],
};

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
  api.state.history = HISTORY;
  api.state.answers = [{ question_key: "how did you hear about us", question_text: "How did you hear about us?", answer: "Job Boards > LinkedIn" }];
  api.state.profile = { ...api.state.profile, desired_salary: 85000 };
  api.state.bundleVersion++;
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill"]);
    await chrome.storage.sync.set({ je_super: false }); // one press per test
  });
});

async function open(query = "") {
  const page = await ext.context.newPage();
  await page.goto(lab.url(`/lab/dayforce-form/index.html${query}`));
  await page.waitForFunction(() => typeof window.__formData === "function");
  return page;
}

async function fillState(page) {
  const tabId = await ext.tabIdOf(page);
  const s = await ext.bg({ type: "getFillSession", tabId });
  const f = Object.values(s.frames)[0] || {};
  return { entries: f.entries || [], need: f.need_you || [] };
}

test("one press fills Dayforce's Candidate Info, Education and Employment the way its form takes them", async () => {
  const page = await open();
  const res = await ext.autofill(page);
  expect(res.ok).toBe(true);
  const data = await page.evaluate(() => window.__formData());
  const p = data.personalInfo;
  // Its dropdowns, really chosen (c39287c7, 28e9ada6).
  expect(p).toMatchObject({
    homePhoneCountryCode: "US",
    mobilePhoneCountryCode: "US",
    preferredContactMethod: "Email",
    countryCode: "USA",
    stateCode: "OR",
    candidateSource: "LinkedIn",
  });
  // The City the page emptied when the State changed is back (1e1b1eae).
  expect(p.city).toBe("Harborview");
  // Dayforce read the résumé's address into the Email box: the profile's wins,
  // and Confirm Email says the same (bfb50b44).
  expect(p.email).toBe(PERSON.email);
  expect(p.confirmEmail).toBe(PERSON.email);
  // No third address line copied from the first (bf359553); no prefix or suffix.
  expect(p.address3 ?? "").toBe("");
  expect(p.prefixId).toBeUndefined();
  expect(p.suffixId).toBeUndefined();
  // A past job's Salary is never the salary wanted now; its State is.
  expect(data.workHistory[0]).toMatchObject({ companyName: "Quillstone", stateCode: "OR" });
  expect(data.workHistory[0].salary ?? "").toBe("");
  expect(data.educationHistory[0]).toMatchObject({ schoolName: "Harborview Community College", effectiveEnd: "2019-06-01" });
  // The page has nothing to complain about.
  await expect(page.locator(".ant-form-item-explain-error")).toHaveCount(0);
  // Only what's really the user's is listed: the school's start (33679775).
  // (The cover letter's box, with no letter for this job, is the files' part.)
  const { need } = await fillState(page);
  expect(need.filter((n) => n.kind !== "file").map((n) => [n.label, n.reason])).toEqual([["Start Date", "not_on_resume"]]);
  // Quick: every dropdown closes right after its pick.
  expect(res.ms).toBeLessThan(20_000);
  await page.close();
});

test("the résumé goes up once, and the fill waits for Dayforce to read it (1e1b1eae, bfb50b44)", async () => {
  const page = await open("?importMs=3000");
  expect((await ext.autofill(page)).ok).toBe(true);
  // Two "Import Resume" boxes, one résumé.
  expect(await page.evaluate(() => window.__uploads)).toBe(1);
  const p = await page.evaluate(() => window.__formData().personalInfo);
  expect(p).toMatchObject({ email: PERSON.email, confirmEmail: PERSON.email, city: "Harborview", stateCode: "OR" });
  // Its reading came first: no box was filled before it landed.
  const t = await page.evaluate(() => ({ read: window.__readAt, fill: window.__firstFillAt }));
  expect(t.read).toBeLessThan(t.fill);
  await page.close();
});

test("Dayforce's reading landing after the press: nothing written, the panel says so, Fill again puts it back", async () => {
  // Longer than the press (its 10 s wait for the upload, then the fill).
  test.setTimeout(90_000);
  const page = await open("?importMs=24000");
  expect((await ext.autofill(page)).ok).toBe(true);
  expect(await page.evaluate(() => window.__readAt || 0)).toBe(0);
  const email = () => page.evaluate(() => window.__formData().personalInfo);
  await expect.poll(() => page.evaluate(() => window.__readAt || 0), { timeout: 20_000 }).toBeGreaterThan(0);
  // The site's reading put the résumé's address in: listed, never written over.
  await expect.poll(async () => (await fillState(page)).need.map((n) => `${n.label}:${n.reason}`), { timeout: 5_000 }).toContain("Email Address:email_changed");
  await page.waitForTimeout(1500);
  expect((await email()).email).toBe("wren.calloway@resume.example");
  // Fill again: the profile's address, and Confirm Email says it too.
  expect((await ext.autofill(page)).ok).toBe(true);
  expect(await email()).toMatchObject({ email: PERSON.email, confirmEmail: PERSON.email });
  expect((await fillState(page)).need.map((n) => n.reason)).not.toContain("email_changed");
  await page.close();
});

test("Super autofill's next fill (after a section is saved) never writes the email back: it stays listed (review 4)", async () => {
  test.setTimeout(120_000);
  await ext.worker.evaluate(async () => chrome.storage.sync.set({ je_super: true }));
  const page = await open("?importMs=24000");
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__readAt || 0), { timeout: 25_000 }).toBeGreaterThan(0);
  await expect.poll(async () => (await fillState(page)).need.map((n) => n.reason), { timeout: 5_000 }).toContain("email_changed");
  // Saving a section: Super autofill fills what changed, by itself.
  await page.getByRole("button", { name: "Update Employment History" }).click();
  await page.waitForTimeout(4000);
  const p = await page.evaluate(() => window.__formData().personalInfo);
  expect(p.email).toBe("wren.calloway@resume.example");
  expect((await fillState(page)).need.map((n) => n.reason)).toContain("email_changed");
  await ext.worker.evaluate(async () => chrome.storage.sync.set({ je_super: false }));
  await page.close();
});

test("a choice the user makes in a dropdown, by pointer or keyboard, is never changed by the next press (review)", async () => {
  const page = await open("?import=0");
  expect((await ext.autofill(page)).ok).toBe(true);
  // By pointer: Mobile Phone instead of Email.
  const contact = page.locator(".ant-form-item").filter({ hasText: "Preferred Contact Method" });
  await contact.locator(".ant-select-selector").click();
  await page.locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option").filter({ hasText: "Mobile Phone" }).click();
  // By keyboard: Indeed instead of LinkedIn.
  const heard = page.locator(".ant-form-item").filter({ hasText: "How did you hear about this job?" });
  await heard.locator(".ant-select-selector").click();
  await page.keyboard.type("Indeed");
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => window.__formData().personalInfo.candidateSource)).toBe("Indeed");
  expect(await page.evaluate(() => window.__formData().personalInfo.preferredContactMethod)).toBe("Mobile");
  await page.waitForTimeout(500);
  expect((await ext.autofill(page)).ok).toBe(true);
  const p = await page.evaluate(() => window.__formData().personalInfo);
  expect(p).toMatchObject({ preferredContactMethod: "Mobile", candidateSource: "Indeed" });
  await page.close();
});

test("a dropdown the user clears with its ✕ stays theirs: never 'the page emptied it', never filled again", async () => {
  const page = await open("?import=0");
  expect((await ext.autofill(page)).ok).toBe(true);
  const item = page.locator(".ant-form-item").filter({ hasText: "Preferred Contact Method" });
  await item.locator(".ant-select-selector").hover();
  await item.locator(".ant-select-clear").click();
  await expect.poll(() => page.evaluate(() => window.__formData().personalInfo.preferredContactMethod ?? "")).toBe("");
  await expect.poll(async () => (await fillState(page)).need.map((n) => `${n.label}:${n.reason}`)).not.toContain("Preferred Contact Method:didnt_stick");
  expect((await ext.autofill(page)).ok).toBe(true);
  expect(await page.evaluate(() => window.__formData().personalInfo.preferredContactMethod ?? "")).toBe("");
  await page.close();
});

test("a section saved with Update keeps its boxes counted as filled (9612f513)", async () => {
  const page = await open();
  expect((await ext.autofill(page)).ok).toBe(true);
  const before = (await fillState(page)).entries.length;
  await page.getByRole("button", { name: "Update Personal Information" }).click();
  await expect(page.locator(".summary")).toHaveCount(1);
  await expect.poll(async () => (await fillState(page)).entries.filter((e) => e.saved).length).toBeGreaterThan(5);
  const after = await fillState(page);
  expect(after.entries.length).toBe(before);
  // Nothing done is left "for you".
  expect(after.need.filter((n) => n.kind !== "file").map((n) => `${n.label}:${n.reason}`)).toEqual(["Start Date:not_on_resume"]);
  await page.close();
});
