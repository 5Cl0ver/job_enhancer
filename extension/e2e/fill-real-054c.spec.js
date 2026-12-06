// Spec 054 PR C: filling, proven in real Chromium.
//
// - Public: the Workday lab in its ?keyCodes mode (a search and a month/year
//   step run only on keys that carry their keyCode, as on the real Workday
//   the 0.59.0 tester met): dates stick, skills and the school are found,
//   LinkedIn goes in Websites.
// - Private (the tester's saved pages in test/real-private/, git-ignored;
//   skipped when they're missing): Workday My Information (no "1234"
//   extension, the preferred name), ADP's boxes that keep only typing, and
//   iCIMS' work dates and how-heard.
// Invented applicant only.
import { test, expect } from "@playwright/test";
import { PERSON, startFakeApi } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { launchExtension } from "./support/launch.js";
import { privateRecordings, servePage } from "./support/real-pages.js";

let api;
let lab;
let ext;

const recording = (prefix) => privateRecordings().find((r) => r.name.startsWith(prefix)) || null;

test.describe.configure({ timeout: 90_000 });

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
  api.state.answers = [];
  api.state.taught = [];
  api.state.bundleVersion++;
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved"]);
    await chrome.storage.sync.set({ je_super: false });
  });
});

/** What the fill left for the user on a tab: [{label, reason, saved?, note?}]. */
async function needYou(page) {
  const tabId = await ext.tabIdOf(page);
  const s = await ext.bg({ type: "getFillSession", tabId });
  return Object.values(s?.frames || {}).flatMap((f) => f.need_you || []);
}

/** Open a saved page at its real address (nothing reaches the real site). */
async function openRecorded(real, { init } = {}) {
  const undo = await servePage(ext.context, real, api.url);
  const page = await ext.context.newPage();
  if (init) await page.addInitScript(init);
  await page.goto(real.url, { waitUntil: "domcontentloaded" });
  return { page, done: async () => (await page.close(), await undo()) };
}

test("Workday (keyCode keys): From/To dates stick, skills and the school are found, LinkedIn goes in Websites (C1, C2, C3, C4)", async () => {
  api.state.history = {
    work: [{ title: "Field Technician", company: "Brightfold Labs", location: "Harborview, OR", start_month: 3, start_year: 2023, end_month: 2, end_year: 2024, current: false, description: "" }],
    education: [{ school: "Harborview Community College", degree: "", field_of_study: "", start_year: 2017, end_year: 2019 }],
    skills: ["Python", "SQL", "Linux"],
    certifications: [],
    websites: [],
  };
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/workday-sections.html?keyCodes&slowSkills=700"));
  const res = await ext.autofill(page);
  expect(res.ok).toBe(true);
  const data = await page.evaluate(() => window.__formData());
  // Taken by the page (they survive leaving the box), and drawn by it.
  expect(data["w1-from-m"]).toBe("03");
  expect(data["w1-from-y"]).toBe("2023");
  expect(data["w1-to-m"]).toBe("02");
  expect(data["w1-to-y"]).toBe("2024");
  expect(data["e1-from-y"]).toBe("2017");
  await expect(page.locator("#w1-from-m").locator("xpath=..").locator('[data-automation-id="dateSectionMonth-display"]')).toHaveText("03");
  await expect(page.locator('[data-automation-id="formField-skills"] [data-automation-id="selectedItem"]')).toHaveText(["Python", "SQL", "Linux"]);
  await expect(page.locator("#e1-school").locator("xpath=..").locator('[data-automation-id="selectedItem"]')).toHaveText(["Harborview Community College"]);
  // Websites: one row, the profile's LinkedIn link.
  await expect(page.locator("#u1-url")).toHaveValue(PERSON.profile.linkedin_url);
  await expect(page.locator("#u2-url")).toHaveCount(0);
  expect(await page.evaluate(() => window.__openNow())).toBe(0);
  await page.close();
});

test("Workday My Information (saved page): a saved '1234' never goes in Phone Extension; the preferred name replaces the legal one Workday copied (C5, C6)", async () => {
  const real = recording("1204-190055");
  test.skip(!real, "The tester's Workday My Information page isn't in test/real-private/.");
  api.state.profile = { ...PERSON.profile, preferred_name: "Ren" };
  api.state.answers = [{ question_key: "phone extension", answer: "1234", question_text: "Phone Extension" }];
  api.state.bundleVersion++;
  const { page, done } = await openRecorded(real);
  // As the tester's page was before the fill: the extension empty, and the
  // legal first name Workday copies into the preferred name's box on its tick.
  await page.evaluate((first) => {
    document.getElementById("phoneNumber--extension").value = "";
    document.getElementById("name--legalName--firstName").value = first;
    document.getElementById("name--preferredName--firstName").value = first;
  }, PERSON.profile.first_name);
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  await expect(page.locator('[id="phoneNumber--extension"]')).toHaveValue("");
  await expect(page.locator('[id="name--preferredName--firstName"]')).toHaveValue("Ren");
  await expect(page.locator('[id="name--legalName--firstName"]')).toHaveValue(PERSON.profile.first_name);
  await done();
});

// A page that keeps only what is typed (ADP's boxes, "The page didn't take
// it"): a value set by script is put back at once; the browser's own typing stays.
const KEEPS_ONLY_TYPING = () => {
  const kept = new WeakMap();
  document.addEventListener(
    "input",
    (e) => {
      const el = e.target;
      if (!(el instanceof HTMLInputElement) || el.type !== "text") return;
      if (e.isTrusted) kept.set(el, el.value);
      else el.value = kept.get(el) || "";
    },
    true,
  );
};

test("ADP sign-up (saved page): first name, last name and email stay in boxes that keep only typing (C9)", async () => {
  const real = recording("1204-212703");
  test.skip(!real, "The tester's ADP pre-login page isn't in test/real-private/.");
  const { page, done } = await openRecorded(real, { init: KEEPS_ONLY_TYPING });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  await expect(page.locator("#guestFirstName")).toHaveValue(PERSON.profile.first_name);
  await expect(page.locator("#guestLastName")).toHaveValue(PERSON.profile.last_name);
  const rejected = (await needYou(page)).filter((n) => n.reason === "rejected").map((n) => n.label);
  expect(rejected).toEqual([]);
  await done();
});

test("ADP Personal Information (saved page): the address stays in boxes that keep only typing (C9)", async () => {
  const real = recording("1204-213223");
  test.skip(!real, "The tester's ADP Personal Information page isn't in test/real-private/.");
  const { page, done } = await openRecorded(real, { init: KEEPS_ONLY_TYPING });
  // Empty, as before the fill.
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('input[type="text"]')) el.value = "";
  });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const values = await page.evaluate(() => [...document.querySelectorAll('input[type="text"]')].map((el) => el.value));
  expect(values).toContain(PERSON.profile.city);
  expect(values).toContain(PERSON.profile.postal_code);
  expect(values.some((v) => v.startsWith(PERSON.profile.address_line1))).toBe(true);
  const rejected = (await needYou(page)).filter((n) => n.reason === "rejected").map((n) => n.label);
  expect(rejected).toEqual([]);
  await done();
});

test("iCIMS step 1 (saved page): real work dates go in, the current job's end is left with why, how-heard isn't a saved answer (C8, C10)", async () => {
  const real = recording("1204-205953");
  test.skip(!real, "The tester's iCIMS step 1 page isn't in test/real-private/.");
  api.state.history = {
    work: [
      { title: "Field Technician", company: "Brightfold Labs", location: "Harborview, OR", start_month: 3, start_year: 2023, end_month: null, end_year: null, current: true, description: "" },
      { title: "Support Analyst", company: "Quillstone", location: "Salem, OR", start_month: 6, start_year: 2022, end_month: 2, end_year: 2023, current: false, description: "" },
    ],
    education: [],
    skills: [],
    certifications: [],
    websites: [],
  };
  api.state.answers = [{ question_key: "@how_heard", answer: "LinkedIn", question_text: "How did you hear about us?" }];
  api.state.bundleVersion++;
  const { page, done } = await openRecorded(real);
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const sel = (id) => page.locator(`[id="${id}"]`);
  // Job 1 (its block's own ids on the saved page): from March 2023.
  await expect(sel("-2566685_PersonProfileFields.rcf3214_Month")).toHaveValue("03");
  await expect(sel("-2566685_PersonProfileFields.rcf3214_Date")).toHaveValue("1");
  await expect(sel("-2566685_PersonProfileFields.rcf3214_Year")).toHaveValue("2023");
  // Job 2: June 2022 to February 2023 — never a blank end month.
  await expect(sel("-2566684_PersonProfileFields.rcf3214_Month")).toHaveValue("06");
  await expect(sel("-2566684_PersonProfileFields.rcf3215_Month")).toHaveValue("02");
  await expect(sel("-2566684_PersonProfileFields.rcf3215_Year")).toHaveValue("2023");
  const need = await needYou(page);
  // The current job's end: the user's, with why (iCIMS has no "Present").
  expect(need.some((n) => /no "Present"/.test(n.note || ""))).toBe(true);
  // How did you hear: the saved "LinkedIn" neither picked nor offered.
  const heard = need.find((n) => /hear about us/i.test(n.label));
  expect(heard).toBeTruthy();
  expect(heard.saved).toBeUndefined();
  await done();
});
