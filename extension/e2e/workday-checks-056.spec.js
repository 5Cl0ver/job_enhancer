// Spec 056 (A1–A4) in real Chromium: what the panel says about a Workday
// application the tester had half-finished.
// - Private (the tester's saved Workday and iCIMS pages in
//   test/real-private/, git-ignored; skipped when missing): the saved page at
//   its real address, its blanked-out values put back as the tester's page
//   held them (invented stand-ins), Autofill pressed as the panel does, the
//   panel read as the user sees it. (The public tests: test/workday-checks-056.spec.js.)
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { privateRecordings, servePage } from "./support/real-pages.js";

let api;
let ext;

const recording = (prefix) => privateRecordings().find((r) => r.name.startsWith(prefix)) || null;

test.describe.configure({ timeout: 120_000 });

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
  api.state.answers = [];
  api.state.history = null;
  api.state.bundleVersion++;
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved"]);
    await chrome.storage.sync.set({ je_super: false });
  });
});

/**
 * Open a saved page at its real address; `fill` puts the page's own values
 * back where the recording blanked them ("[PHONE]" → the tester's), as
 * [[token, value], …] in order, and {id: value} for one box's value.
 */
async function openRecorded(saved, fill, extra) {
  const fix = (u) => String(u || "").replace(/\[[A-Z_]+\]/g, "tenant");
  const real = { ...saved, url: fix(saved.url), frames: saved.frames.map((f) => ({ ...f, url: fix(f.url) })) };
  const undo = await servePage(ext.context, real, api.url);
  const page = await ext.context.newPage();
  if (extra) await page.addInitScript(extra);
  await page.addInitScript(({ tokens, ids }) => {
    document.addEventListener("DOMContentLoaded", () => {
      const put = (s) => tokens.reduce((t, [k, v]) => t.split(k).join(v), s);
      for (const [id, v] of Object.entries(ids)) {
        const el = document.getElementById(id);
        if (el) el.setAttribute("value", v);
      }
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.nodeValue.includes("[")) n.nodeValue = put(n.nodeValue);
      for (const el of document.querySelectorAll("*")) {
        for (const a of [...el.attributes]) if (a.value.includes("[")) el.setAttribute(a.name, put(a.value));
      }
      for (const el of document.querySelectorAll("input")) el.value = el.getAttribute("value") || "";
    });
  }, fill);
  await page.goto(real.url, { waitUntil: "domcontentloaded" });
  return { page, done: async () => (await page.close(), await undo()) };
}

async function session(page) {
  const tabId = await ext.tabIdOf(page);
  const s = await ext.bg({ type: "getFillSession", tabId });
  const frames = Object.values(s?.frames || {});
  const pick = (k) => frames.flatMap((f) => f[k] || []);
  return { entries: pick("entries"), need: pick("need_you"), already: pick("already"), check: pick("check"), suggestions: pick("suggestions"), raw: s };
}

/** The side panel for this tab, as the user sees it: its text. */
async function panelText(page, { open = [] } = {}) {
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 400, height: 1400 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  await panel.waitForTimeout(1500);
  for (const name of open) await panel.getByRole("button", { name }).first().click().catch(() => {});
  if (open.length) await panel.waitForTimeout(500);
  const text = await panel.locator("body").innerText();
  await panel.close();
  return text;
}

const P = () => api.state.profile;
const tokensFor = () => [
  ["[ANSWER] of America", "United States of America"],
  ["[ANSWER] Jobs", "LinkedIn Jobs"],
  ["[FIRST_NAME]", P().first_name],
  ["[LAST_NAME]", P().last_name],
  ["[FULL_NAME]", `${P().first_name} ${P().last_name}`],
  ["[EMAIL]", api.state.email],
  ["[ADDRESS]", P().address_line1],
  ["[CITY]", P().city],
  ["[POSTAL_CODE]", P().postal_code],
  ["[PHONE]", P().phone],
  ["[LINK]", P().linkedin_url],
  ["[EMPLOYER]", "Northwind Example"],
  ["[ANSWER]", "LinkedIn"],
];
const labels = (list) => list.map((x) => x.label);

test("A1: Workday My Information (step 1) (saved page): the old draft's extension '1234' and 'LinkedIn Jobs' are 'check this', never 'already filled', never written over", async () => {
  const real = recording("1206-234307");
  test.skip(!real, "The tester's Workday My Information (step 1) page isn't in test/real-private/.");
  const { page, done } = await openRecorded(real, { tokens: tokensFor(), ids: { "phoneNumber--extension": "1234" } });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const s = await session(page);
  const ext1234 = s.check.find((c) => c.label === "Phone Extension");
  expect(ext1234).toMatchObject({ value: "1234", want: "" });
  expect(ext1234.note).toMatch(/no phone extension/);
  const heard = s.check.find((c) => /hear about us/i.test(c.label));
  expect(heard).toMatchObject({ value: "LinkedIn Jobs", want: "" });
  expect(heard.note).toMatch(/isn't known here/);
  expect(labels(s.already)).not.toContain("Phone Extension");
  expect(labels(s.already).some((l) => /hear about us/i.test(l))).toBe(false);
  // Left as it was: only the user changes it.
  await expect(page.locator('[id="phoneNumber--extension"]')).toHaveValue("1234");
  const text = await panelText(page);
  expect(text).toContain("Your profile has no phone extension");
  expect(text).toContain("On the page: LinkedIn Jobs");
  await done();
});

test("A2: Workday My Information (saved page): 'Country/Region Phone Code' +1 is already right, not 'check this' against the phone number", async () => {
  const real = recording("1206-235030");
  test.skip(!real, "The tester's Workday My Information page isn't in test/real-private/.");
  const { page, done } = await openRecorded(real, { tokens: tokensFor(), ids: {} });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const s = await session(page);
  expect(labels(s.check)).not.toContain("Country/Region Phone Code");
  expect(labels(s.already)).toContain("Country/Region Phone Code");
  await done();
});

test("A2: iCIMS step 1 (saved page): '+1 555 010-4477' is the profile's '555-010-4477', already right", async () => {
  const real = recording("1204-205953");
  test.skip(!real, "The tester's iCIMS step 1 page isn't in test/real-private/.");
  const tokens = tokensFor().map(([k, v]) => [k, k === "[PHONE]" ? "+1 555 010-4477" : v]);
  const { page, done } = await openRecorded(real, { tokens, ids: {} });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const s = await session(page);
  expect(labels(s.check)).not.toContain("Number");
  expect(s.already.find((a) => a.label === "Number")?.value).toBe("+1 555 010-4477");
  await done();
});

test("A3: Workday My Experience (saved page): the LinkedIn link Job Catcher put in Websites stays 'on the page' after Workday draws the box again", async () => {
  const real = recording("1206-235154");
  test.skip(!real, "The tester's Workday My Experience page isn't in test/real-private/.");
  api.state.history = { work: [{ title: "Field Technician", company: "Northwind Example", location: "Harborview, OR", start_month: 3, start_year: 2023, current: true }], education: [], skills: [], certifications: [], websites: [] };
  api.state.bundleVersion++;
  // Before the fill: the Websites URL (and one work box) empty.
  const { page, done } = await openRecorded(real, { tokens: tokensFor(), ids: { "webAddress-139--url": "", "workExperience-104--location": "" } });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  // Workday draws the box again (a new element, the same id, the link in it).
  await page.evaluate(() => {
    const el = document.getElementById("webAddress-139--url");
    const again = el.cloneNode();
    again.value = el.value;
    el.replaceWith(again);
  });
  const s = await session(page);
  const link = s.entries.find((e) => e.label === "Websites 1 · URL");
  expect(link?.value).toBe(P().linkedin_url);
  expect(link?.saved).toBeFalsy();
  expect(await panelText(page, { open: [/filled from your profile/] })).not.toContain("Not on the page now");
  await done();
});

test("A3: Workday My Experience (saved page): the LinkedIn link already in Websites is 'Already filled', not left out", async () => {
  const real = recording("1206-235154");
  test.skip(!real, "The tester's Workday My Experience page isn't in test/real-private/.");
  const { page, done } = await openRecorded(real, { tokens: tokensFor(), ids: {} });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const s = await session(page);
  expect(s.already.find((a) => a.label === "Websites 1 · URL")?.value).toBe(P().linkedin_url);
  await expect(page.locator('[data-automation-id="formField-url"] input')).toHaveCount(1);
  await done();
});

// Workday's month / day / year parts (its own behavior, as the lab's
// workday-sections.html): ArrowUp / ArrowDown step the number and Workday
// draws it beside the box; a value set by script alone is dropped on leaving.
const WORKDAY_SPIN = () => {
  document.addEventListener("DOMContentLoaded", () => {
    for (const input of document.querySelectorAll('input[data-automation-id^="dateSection"][data-automation-id$="-input"]')) {
      const kind = input.getAttribute("data-automation-id");
      const max = /Month/.test(kind) ? 12 : /Day/.test(kind) ? 31 : 9999;
      const display = input.parentElement.querySelector('[data-automation-id$="-display"]');
      let kept = input.value || "";
      input.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        const n = Number.parseInt(input.value || "0", 10) + (e.key === "ArrowUp" ? 1 : -1);
        if (n < 1 || n > max) return;
        input.value = max === 9999 ? String(n) : String(n).padStart(2, "0");
        kept = input.value;
        if (display) display.textContent = kept;
      });
      input.addEventListener("blur", () => {
        if (input.value !== kept) input.value = kept;
      });
    }
  });
};

test("A4: Workday Self Identify (saved page): the Name (the form's signature) is listed with why; the empty Date gets today's date", async () => {
  const real = recording("1206-235514");
  test.skip(!real, "The tester's Workday Self Identify page isn't in test/real-private/.");
  const { page, done } = await openRecorded(real, { tokens: tokensFor(), ids: {} }, WORKDAY_SPIN);
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const s = await session(page);
  const name = s.need.find((n) => n.label === "Name");
  expect(name?.note).toMatch(/signs this self-identification form/);
  await expect(page.locator('[id="selfIdentifiedDisabilityData--name"]')).toHaveValue("");
  const today = await page.evaluate(() => {
    const d = new Date();
    return [String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0"), String(d.getFullYear())];
  });
  const part = (p) => page.locator(`[id="selfIdentifiedDisabilityData--dateSignedOn-dateSection${p}-input"]`);
  await expect(part("Month")).toHaveValue(today[0]);
  await expect(part("Day")).toHaveValue(today[1]);
  await expect(part("Year")).toHaveValue(today[2]);
  expect(labels(s.entries)).toEqual(["Date · month", "Date · day", "Date · year"]);
  expect(labels(s.need)).not.toContain("Month");
  const text = await panelText(page);
  expect(text).toContain("signs this self-identification form");
  await done();
});

test("A4: Workday Self Identify (saved page), a date that isn't the form's: listed by its own name, never filled", async () => {
  const real = recording("1206-235514");
  test.skip(!real, "The tester's Workday Self Identify page isn't in test/real-private/.");
  const { page, done } = await openRecorded(real, { tokens: tokensFor(), ids: {} }, WORKDAY_SPIN);
  await page.evaluate(() => {
    const label = document.querySelector('[data-automation-id="formField-dateSignedOn"] legend label span');
    label.firstChild.nodeValue = "Date of Birth";
  });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const s = await session(page);
  expect(labels(s.need)).toContain("Date of Birth");
  expect(labels(s.need)).not.toContain("Month");
  await expect(page.locator('[id="selfIdentifiedDisabilityData--dateSignedOn-dateSectionMonth-input"]')).toHaveValue("");
  await done();
});

