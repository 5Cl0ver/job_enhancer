// 079 B: Undo on Workday's self-identification lists, on the 0.78.0
// tester's own saved Voluntary Disclosures pages (Grok, 2026-12-12:
// test/real-private/, git-ignored; each test is skipped when its page is
// missing). Real Chromium, the real panel, the fake server; served at the
// pages' real addresses, nothing reaches a real site. Invented applicant only.
//
// A saved page keeps no code, so Workday's list (a button whose list opens
// in a pop-up at the end of the page) is played by `workdayLists` below,
// drawn from the tester's screenshots (intel-03-undo-first-after-30s,
// nvidia-03-undo-gender-dropdown): "Select One" heads the list in grey and
// isn't a choice a click takes on a required list; the list moves the focus
// into itself and closes on a pick, on Escape inside it, or on its button.
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { privateRecordings, servePage } from "./support/real-pages.js";

let api;
let ext;

const recording = (prefix) => privateRecordings().find((r) => r.name.startsWith(prefix)) || null;
const fix = (u) => String(u || "").replace(/\[[A-Z_]+\]/g, "tenant");
const atHome = (saved) => ({ ...saved, url: fix(saved.url), frames: saved.frames.map((f) => ({ ...f, url: fix(f.url) })) });

test.describe.configure({ timeout: 150_000 });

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
  api.clearCalls();
  api.state.answers = [];
  api.state.jobs = [];
  api.state.jobsVersion++;
  api.state.bundleVersion++;
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved"]);
    await chrome.storage.sync.set({ je_super: false });
  });
});

async function panelFor(page, height = 1400) {
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 400, height });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  return panel;
}

const INTEL_LISTS = {
  "personalInfoUS--hispanicOrLatino": ["Yes", "No"],
  "personalInfoUS--ethnicity": ["Hispanic or Latino (United States of America)", "White (Not Hispanic or Latino) (United States of America)", "I do not wish to self-identify (United States of America)"],
  "personalInfoUS--veteranStatus": ["I am not a veteran", "I identify as one or more of the classifications of protected veteran listed above", "I identify as a veteran, just not a protected veteran", "I do not wish to provide this information"],
  "personalInfoUS--gender": ["Decline", "Female", "Male"],
};
const NVIDIA_LISTS = {
  "personalInfoUS--ethnicity": ["Decline to State (United States of America)", "Hispanic or Latino (United States of America)", "White (Not Hispanic or Latino) (United States of America)"],
  "personalInfoUS--gender": ["Decline to State", "Female", "Male"],
  "personalInfoUS--veteranStatus": ["I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "I do not wish to self-identify"],
};

/**
 * Workday's lists on a saved page, as they behave live. `empty`: these
 * lists start on "Select One" (as they were before the fill the page was
 * saved after).
 */
async function workdayLists(page, lists, empty = [], { placeholderPicks = false } = {}) {
  await page.evaluate(
    ({ lists, empty, placeholderPicks }) => {
      const state = (window.__wd = { opened: 0 });
      const close = (btn) => {
        document.querySelector('[data-automation-widget="wd-popup"]')?.remove();
        btn.setAttribute("aria-expanded", "false");
      };
      const show = (btn, label) => {
        btn.textContent = label || "Select One";
        btn.setAttribute("value", label ? `id-${label.length}` : "");
        const q = btn.getAttribute("aria-label").replace(/\s(?:Select One|\S[^?.]*?) Required$/, "");
        btn.setAttribute("aria-label", `${q} ${label || "Select One"} Required`);
      };
      for (const [id, options] of Object.entries(lists)) {
        const btn = document.getElementById(id);
        if (!btn) continue;
        if (empty.includes(id)) show(btn, "");
        btn.setAttribute("aria-expanded", "false");
        btn.addEventListener("click", () => {
          if (btn.getAttribute("aria-expanded") === "true") return close(btn);
          document.querySelector('[data-automation-widget="wd-popup"]')?.remove();
          state.opened++;
          const pop = document.createElement("div");
          pop.setAttribute("data-automation-widget", "wd-popup");
          pop.setAttribute("data-automation-activepopup", "true");
          const r = btn.getBoundingClientRect();
          pop.style.cssText = `position:absolute;left:${r.left + scrollX}px;top:${r.bottom + scrollY}px;background:#fff;border:1px solid #ccc;z-index:10`;
          const ul = document.createElement("ul");
          ul.setAttribute("role", "listbox");
          ul.tabIndex = -1;
          for (const label of ["Select One", ...options]) {
            const li = document.createElement("li");
            li.setAttribute("role", "option");
            li.setAttribute("aria-selected", String(btn.textContent === label));
            const body = document.createElement("div");
            body.setAttribute("data-automation-id", "promptOption");
            body.setAttribute("data-automation-label", label);
            body.textContent = label;
            li.appendChild(body);
            // Grey, and no choice on a required list: a click does nothing.
            if (label === "Select One") li.style.color = "#999";
            if (label !== "Select One" || placeholderPicks) {
              li.addEventListener("click", () => {
                show(btn, label === "Select One" ? "" : label);
                close(btn);
                btn.focus();
              });
            }
            ul.appendChild(li);
          }
          ul.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
              close(btn);
              btn.focus();
            }
          });
          pop.appendChild(ul);
          document.body.appendChild(pop);
          btn.setAttribute("aria-expanded", "true");
          ul.focus();
        });
      }
    },
    { lists, empty, placeholderPicks },
  );
}

const openLists = (page) => page.evaluate(() => document.querySelectorAll('[data-automation-widget="wd-popup"], button[aria-expanded="true"]').length);
const shown = (page, id) => page.evaluate((id) => document.getElementById(id)?.textContent.trim(), id);
const keptFor = (re) => api.state.answers.filter((a) => re.test(a.question_text || ""));

test("B2/B3: Intel veteran answered on its card, Undo 30 s later on a list that won't take Select One: said so, the list is closed, and the kept answer is gone", async () => {
  const intel = recording("1212-192641");
  test.skip(!intel, "The tester's Intel Voluntary Disclosures page isn't in test/real-private/.");
  const a = atHome(intel);
  const undo = await servePage(ext.context, a, api.url);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  await workdayLists(page, INTEL_LISTS, ["personalInfoUS--gender"]);
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const panel = await panelFor(page);
  const card = panel.getByTestId("quick-card");
  for (let i = 0; i < 6 && !((await card.textContent({ timeout: 10000 })) || "").includes("veteran status"); i++) await panel.getByTestId("quick-skip").click();
  await expect(card).toContainText("veteran status");
  await card.getByRole("button", { name: /^I am not a veteran/ }).click();
  await expect.poll(() => shown(page, "personalInfoUS--veteranStatus"), { timeout: 8000 }).toBe("I am not a veteran");
  await expect.poll(() => keptFor(/veteran status/i).length, { timeout: 8000 }).toBeGreaterThan(0);
  await panel.waitForTimeout(30_000);
  await panel.getByRole("button", { name: /^Undo Please indicate your veteran status/ }).click();
  // The list won't take "Select One": said so, and the answer is taken back all the same.
  await expect(panel.getByTestId("quick-undo").filter({ hasText: "Couldn't empty it on the page: change it there. It isn't kept." })).toHaveCount(1, { timeout: 15000 });
  // Never a list left open.
  await expect.poll(() => openLists(page), { timeout: 4000 }).toBe(0);
  // The kept answer is gone (every key it was kept under).
  await expect.poll(() => keptFor(/veteran status/i).map((x) => x.question_key), { timeout: 8000 }).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("B2 (a list whose Select One can be picked): Undo puts it back to Select One, closed, and the kept answer is gone", async () => {
  const intel = recording("1212-192641");
  test.skip(!intel, "The tester's Intel Voluntary Disclosures page isn't in test/real-private/.");
  const a = atHome(intel);
  const undo = await servePage(ext.context, a, api.url);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  await workdayLists(page, INTEL_LISTS, ["personalInfoUS--gender"], { placeholderPicks: true });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const panel = await panelFor(page);
  const card = panel.getByTestId("quick-card");
  for (let i = 0; i < 6 && !((await card.textContent({ timeout: 10000 })) || "").includes("veteran status"); i++) await panel.getByTestId("quick-skip").click();
  await card.getByRole("button", { name: /^I am not a veteran/ }).click();
  await expect.poll(() => shown(page, "personalInfoUS--veteranStatus"), { timeout: 8000 }).toBe("I am not a veteran");
  // One tap keeps it twice (B4: My answers listed it twice): what it asks, and the very question.
  await expect.poll(() => keptFor(/veteran status/i).map((x) => x.question_key).sort(), { timeout: 8000 }).toEqual(["@own:please indicate your veteran status", "@sensitive_veteran"]);
  await panel.getByRole("button", { name: /^Undo Please indicate your veteran status/ }).click();
  await expect(panel.getByTestId("quick-undo").filter({ hasText: "Undone. It isn't kept." })).toHaveCount(1, { timeout: 15000 });
  expect(await shown(page, "personalInfoUS--veteranStatus")).toBe("Select One");
  expect(await openLists(page)).toBe(0);
  expect(keptFor(/veteran status/i)).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("B1: NVIDIA gender filled from the kept answer, Undo on its row 30 s later: the list is never left open, and the row says what happened", async () => {
  const nvidia = recording("1212-192336");
  test.skip(!nvidia, "The tester's NVIDIA Voluntary Disclosures page isn't in test/real-private/.");
  api.state.answers = [{ question_key: "@sensitive_gender", question_text: "What is your gender?", answer: "Decline to State", options: ["Decline to State", "Female", "Male"] }];
  api.state.bundleVersion++;
  const a = atHome(nvidia);
  const undo = await servePage(ext.context, a, api.url);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  await workdayLists(page, NVIDIA_LISTS, ["personalInfoUS--gender"]);
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  await expect.poll(() => shown(page, "personalInfoUS--gender"), { timeout: 8000 }).toBe("Decline to State");
  const panel = await panelFor(page);
  await panel.getByRole("button", { name: /^Filled and checked/ }).click({ timeout: 10000 });
  const row = panel.getByRole("button", { name: /^Undo What is your gender/ });
  await expect(row).toBeVisible({ timeout: 10000 });
  await panel.waitForTimeout(30_000);
  await row.click();
  await expect(panel.getByTestId("cant-undo")).toContainText("Couldn't undo this one", { timeout: 10000 });
  await expect.poll(() => openLists(page), { timeout: 4000 }).toBe(0);
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

/** The tab's "Saved N answers" list (the panel's Saved answers > Review). */
async function savedList(page) {
  const tabId = await ext.tabIdOf(page);
  return (await ext.bg({ type: "getFillSession", tabId }))?.saved || [];
}

test("B5: NVIDIA My Experience, LinkedIn card: a date typed into it ('01/2023') is never kept as a LinkedIn link", async () => {
  const experience = recording("1212-192020");
  test.skip(!experience, "The tester's NVIDIA My Experience page isn't in test/real-private/.");
  api.state.profile = { ...api.state.profile, linkedin_url: null };
  api.state.bundleVersion++;
  const a = atHome(experience);
  const undo = await servePage(ext.context, a, api.url);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const panel = await panelFor(page);
  const card = panel.getByTestId("quick-card");
  for (let i = 0; i < 10 && !/LinkedIn/i.test((await card.textContent({ timeout: 10000 })) || ""); i++) await panel.getByTestId("quick-skip").click();
  await expect(card).toContainText(/LinkedIn/i);
  const box = card.getByRole("textbox");
  await box.fill("01/2023");
  await box.press("Enter");
  await expect(panel.getByTestId("quick-error")).toBeVisible({ timeout: 8000 });
  await panel.waitForTimeout(1000);
  expect(api.state.profile.linkedin_url ?? null).toBeNull();
  expect(await page.locator('[id="socialNetworkAccounts--linkedInAccount"]').inputValue()).toBe("");
  expect((await savedList(page)).map((x) => x.question_key)).not.toContain("profile:linkedin_url");
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("B5: NVIDIA My Experience, LinkedIn card answered then Undone: the box, the profile and the Saved answers list all go back", async () => {
  const experience = recording("1212-192020");
  test.skip(!experience, "The tester's NVIDIA My Experience page isn't in test/real-private/.");
  api.state.profile = { ...api.state.profile, linkedin_url: null };
  api.state.bundleVersion++;
  const a = atHome(experience);
  const undo = await servePage(ext.context, a, api.url);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  const panel = await panelFor(page);
  const card = panel.getByTestId("quick-card");
  for (let i = 0; i < 10 && !/LinkedIn/i.test((await card.textContent({ timeout: 10000 })) || ""); i++) await panel.getByTestId("quick-skip").click();
  await expect(card).toContainText(/LinkedIn/i);
  const box = card.getByRole("textbox");
  await box.fill("linkedin.com/in/test-person");
  await box.press("Enter");
  const linkedin = page.locator('[id="socialNetworkAccounts--linkedInAccount"]');
  await expect(linkedin).toHaveValue(/linkedin\.com\/in\/test-person/, { timeout: 8000 });
  await expect.poll(() => api.state.profile.linkedin_url ?? null, { timeout: 8000 }).toMatch(/linkedin\.com\/in\/test-person/);
  await expect.poll(async () => (await savedList(page)).map((x) => x.question_key), { timeout: 8000 }).toContain("profile:linkedin_url");
  await panel.waitForTimeout(30_000);
  await panel.getByRole("button", { name: /^Undo .*LinkedIn/i }).click();
  await expect(linkedin).toHaveValue("", { timeout: 15000 });
  await expect.poll(() => api.state.profile.linkedin_url ?? null, { timeout: 8000 }).toBeNull();
  await expect.poll(async () => (await savedList(page)).map((x) => x.question_key), { timeout: 8000 }).not.toContain("profile:linkedin_url");
  await Promise.all([page.close(), panel.close()]);
  await undo();
});
