// Spec 057 (J2): questions read by MEANING, in real Chromium with the real
// extension.
// - Public (invented words in iCIMS', Workday's and Greenhouse's real
//   markup): lone "Yes …?" / "I am at least 18" ticks follow the profile;
//   "Are you UNDER 18?" is answered the other way round; "How did you hear"
//   gets the profile's answer by meaning (its "Job Board" choice) as "check
//   this"; relocation help is never the relocation answer; a "select all
//   that apply" list is read by its outer legend; an answered react-select
//   is seen (already filled), never typed over.
// - Private (the tester's saved iCIMS page in test/real-private/, git-ignored;
//   skipped when it's missing): its lone "Yes  Are you legally authorized to
//   work…?" tick is ticked from the profile.
// Invented applicant and company only.
import { test, expect } from "@playwright/test";
import { PERSON, startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { privateRecordings, servePage } from "./support/real-pages.js";

const URL = "https://careers-larkspur.icims.com/jobs/1001/support-analyst/questions";
const recording = (prefix) => privateRecordings().find((r) => r.name.startsWith(prefix)) || null;

// iCIMS' lone tick (the "Yes" before the question in its own label), its
// Make-a-Selection lists; Workday's select-all list (its legend on the
// fieldset around the group's own); Greenhouse's react-select holding a choice.
const PAGE = `<!doctype html><html><head><title>Questions</title></head><body><form>
<div class="iCIMS_TableRow"><div id="Q1_questionText" class="iCIMS_InfoField"><span><input type="checkbox" id="Q1" name="Q1" aria-required="true" value="1"></span><label id="Q1_label" for="Q1">Yes Are you legally authorized to work in the United States?</label></div></div>
<div class="iCIMS_TableRow"><div id="Q2_questionText" class="iCIMS_InfoField"><span><input type="checkbox" id="Q2" name="Q2" value="1"></span><label id="Q2_label" for="Q2">I am at least 18 years old</label></div></div>
<div class="iCIMS_TableRow"><label for="Q3">Are you under 18 years of age?</label><select id="Q3" name="Q3"><option value="">— Make a Selection —</option><option value="1">Yes</option><option value="2">No</option></select></div>
<div class="iCIMS_TableRow"><label for="Q4">How did you hear about us?</label><select id="Q4" name="Q4"><option value="">— Make a Selection —</option><option value="1">Company Website</option><option value="2">Job Board</option><option value="3">Employee Referral</option></select></div>
<fieldset><legend>Will you require relocation assistance?</legend><div><input type="radio" id="Q5_0" name="Q5" value="Yes"><label for="Q5_0">Yes</label></div><div><input type="radio" id="Q5_1" name="Q5" value="No"><label for="Q5_1">No</label></div></fieldset>
<div data-automation-id="formField-q6"><fieldset><legend><div data-automation-id="richText"><p><b>6)</b><b> If hired, do you intend to (select all that apply):</b></p></div></legend><div><fieldset data-automation-id="q6-CheckboxGroup" id="primaryQuestionnaire--q6" aria-required="true"><div><input id="q6-a" type="checkbox" aria-required="true"><label for="q6-a">Keep a second job outside Larkspur?</label></div><div><input id="q6-b" type="checkbox" aria-required="true"><label for="q6-b">Sit on the board of another company?</label></div><div><input id="q6-c" type="checkbox" aria-required="true"><label for="q6-c">Neither</label></div></fieldset></div></fieldset></div>
<div class="field-wrapper"><div class="select"><div class="select__container"><label id="q7-label" for="q7" class="label select__label">Will you now or in the future require visa sponsorship?</label><div class="select-shell"><div class="select__control"><div class="select__value-container"><div class="select__single-value">No</div><div class="select__input-container"><input class="select__input" style="opacity:0" autocomplete="off" id="q7" type="text" aria-autocomplete="list" aria-expanded="false" aria-haspopup="true" aria-labelledby="q7-label" role="combobox" value=""></div></div></div></div></div></div></div>
</form></body></html>`;

let api;
let ext;

test.describe.configure({ timeout: 90_000 });

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
  await ext.context.route(URL, (r) => r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: PAGE }));
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

test.beforeEach(async () => {
  api.reset();
  api.state.profile = { ...PERSON.profile, over_18: true, citizen: true, how_heard: "LinkedIn" };
  api.state.answers = [];
  api.state.bundleVersion++;
  api.state.jobs = [];
  api.state.jobsVersion++;
  await ext.seedSignedIn();
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved"]);
    await chrome.storage.sync.set({ je_super: false });
  });
});

async function lists(page) {
  const s = await ext.bg({ type: "getFillSession", tabId: await ext.tabIdOf(page) });
  const frames = Object.values(s?.frames || {});
  const all = (k) => frames.flatMap((f) => f[k] || []);
  return { entries: all("entries"), need: all("need_you"), already: all("already") };
}

test("by meaning: lone ticks from the profile, under-18 the other way round, how-heard to check, relocation help left, a select-all list by its legend, an answered react-select seen", async () => {
  const page = await ext.context.newPage();
  await page.goto(URL);
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  await expect(page.locator("#Q1")).toBeChecked({ timeout: 20000 });
  await expect(page.locator("#Q2")).toBeChecked();
  await expect(page.locator("#Q3")).toHaveValue("2"); // No
  await expect(page.locator("#Q4")).toHaveValue("2"); // Job Board
  await expect(page.locator("#Q5_0")).not.toBeChecked();
  await expect(page.locator("#Q5_1")).not.toBeChecked();
  await expect(page.locator("#q7")).toHaveValue("");
  const { entries, need, already } = await lists(page);
  expect(entries.find((e) => /hear about us/.test(e.label))).toMatchObject({ value: "Job Board", unsure: true, check_note: expect.stringMatching(/isn't known here/) });
  expect(need.map((n) => n.label)).toContain("Will you require relocation assistance?");
  expect(need.some((n) => /If hired, do you intend to/.test(n.label))).toBe(true);
  expect(need.some((n) => /^(Keep a second job|Sit on the board|Neither)/.test(n.label))).toBe(false);
  expect(already.map((a) => a.label).join(" | ")).toMatch(/require visa sponsorship/);
  await page.close();
});

test("the tester's saved iCIMS page: its lone 'Yes  Are you legally authorized…?' tick is ticked from the profile", async () => {
  const real = recording("1204-211058");
  test.skip(!real, "The tester's iCIMS questions page isn't in test/real-private/.");
  const undo = await servePage(ext.context, real, api.url);
  const page = await ext.context.newPage();
  await page.goto(real.url, { waitUntil: "domcontentloaded" });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const box = async () => {
    for (const f of page.frames()) if (await f.locator("#Q7404").count()) return f.locator("#Q7404");
    return null;
  };
  await expect.poll(async () => (await box())?.isChecked(), { timeout: 20000 }).toBe(true);
  await page.close();
  await undo();
});
