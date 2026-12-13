// 080 A: Workday's lists on the 0.79.0 tester's own saved pages (Grok,
// 2026-12-13: test/real-private/, git-ignored; each test is skipped when its
// page is missing). Real Chromium, the real panel, the fake server; served at
// the pages' real addresses, nothing reaches a real site. Invented applicant only.
//
// A saved page keeps no code, and no recording holds an open Workday list
// (none was saved with one open), so `workdayLists` below acts it out.
// SEEN (recordings, screenshots intel-03-undo-veteran-after30s-*,
// nvidia-03-undo-gender-*, the tester's notes):
//   - the box is a button[aria-haspopup=listbox] with no aria-expanded while
//     closed; it says aria-expanded="true" while its list is open;
//   - the list shows right under the button: "Select One" first, greyed out,
//     then the choices, the chosen one highlighted;
//   - on a required list (Intel veteran, NVIDIA gender) "Select One" can't be
//     picked: after 0.79.0's Undo the box kept its answer and the list was
//     left open.
// MODELLED (not seen, so each is a test option): the pop-up's own markup
// (whether it carries data-automation-activepopup, the mark 0.79.0 relied on
// to find it), how it closes (a mousedown outside it, Escape inside it, or
// its button pressed again), and whether an optional list's "Select One"
// can be picked.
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

// The choices as the tester's screenshots show them (intel-03-*, nvidia-03-*).
const INTEL_VETERAN = ["I am not a veteran", "I identify as one or more of the classifications of protected veteran listed above", "I identify as a veteran, just not a protected veteran", "I do not wish to provide this information"];
const INTEL_LISTS = {
  // (Not seen: the tester never opened it. A plain self-ID list stands in.)
  "personalInfoUS--hispanicOrLatino": ["Hispanic or Latino", "Not Hispanic or Latino", "I do not wish to self-identify"],
  "personalInfoUS--ethnicity": ["Hispanic or Latino (United States of America)", "White (Not Hispanic or Latino) (United States of America)", "I do not wish to self-identify (United States of America)"],
  "personalInfoUS--veteranStatus": INTEL_VETERAN,
  "personalInfoUS--gender": ["Decline", "Female", "Male"],
};
const NVIDIA_LISTS = {
  "personalInfoUS--ethnicity": ["Decline to State (United States of America)", "Hispanic or Latino (United States of America)", "White (Not Hispanic or Latino) (United States of America)"],
  "personalInfoUS--gender": ["Decline to State", "Female", "Male"],
  "personalInfoUS--veteranStatus": ["I AM NOT A VETERAN", "I identify as one or more of the classifications of protected veteran", "I do not wish to self-identify"],
};

/**
 * Workday's lists on a saved page. `empty`: lists that start on "Select One".
 * `marked`: the pop-up carries data-automation-activepopup. `closeBy`: the one
 * way it closes besides a pick. `optionalPicks`: on a list that isn't
 * required, "Select One" can be picked (on a required one, never: seen).
 */
async function workdayLists(page, lists, { empty = [], marked = false, closeBy = "outside", optionalPicks = false } = {}) {
  await page.evaluate(
    ({ lists, empty, marked, closeBy, optionalPicks }) => {
      const state = (window.__wd = { opened: 0 });
      const popup = () => document.querySelector("[data-test-wd-popup]");
      const close = (btn) => {
        popup()?.remove();
        btn.removeAttribute("aria-expanded");
      };
      const show = (btn, label) => {
        btn.textContent = label || "Select One";
        btn.setAttribute("value", label ? `id-${label.length}` : "");
      };
      if (closeBy === "outside") {
        document.addEventListener(
          "mousedown",
          (e) => {
            const pop = popup();
            const btn = pop && document.getElementById(pop.dataset.for);
            if (pop && !pop.contains(e.target) && !btn?.contains(e.target)) close(btn);
          },
          true,
        );
      }
      for (const [id, options] of Object.entries(lists)) {
        const btn = document.getElementById(id);
        if (!btn) continue;
        if (empty.includes(id)) show(btn, "");
        btn.removeAttribute("aria-expanded");
        const required = !!btn.closest("[data-automation-id^=formField]")?.querySelector("label abbr");
        btn.addEventListener("click", () => {
          if (btn.getAttribute("aria-expanded") === "true") {
            if (closeBy === "toggle") close(btn);
            return;
          }
          popup()?.remove();
          state.opened++;
          const pop = document.createElement("div");
          pop.setAttribute("data-test-wd-popup", "");
          pop.dataset.for = id;
          if (marked) pop.setAttribute("data-automation-activepopup", "true");
          const r = btn.getBoundingClientRect();
          pop.style.cssText = `position:absolute;left:${r.left + scrollX}px;top:${r.bottom + scrollY}px;width:${r.width}px;background:#fff;border:1px solid #333;z-index:10`;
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
            const picks = label !== "Select One" || (!required && optionalPicks);
            if (label === "Select One") li.style.color = "#999";
            if (picks) {
              li.addEventListener("click", () => {
                show(btn, label === "Select One" ? "" : label);
                close(btn);
                btn.focus();
              });
            }
            ul.appendChild(li);
          }
          if (closeBy === "escape") {
            ul.addEventListener("keydown", (e) => {
              if (e.key === "Escape") {
                close(btn);
                btn.focus();
              }
            });
          }
          pop.appendChild(ul);
          document.body.appendChild(pop);
          btn.setAttribute("aria-expanded", "true");
          ul.focus();
        });
      }
    },
    { lists, empty, marked, closeBy, optionalPicks },
  );
}

const openLists = (page) => page.evaluate(() => document.querySelectorAll('[data-test-wd-popup], button[aria-expanded="true"]').length);
const opened = (page) => page.evaluate(() => window.__wd?.opened || 0);
const shown = (page, id) => page.evaluate((id) => document.getElementById(id)?.textContent.trim(), id);
const keptFor = (re) => api.state.answers.filter((a) => re.test(a.question_text || ""));

async function openIntel(opts) {
  const intel = recording("1213-024029");
  test.skip(!intel, "The tester's 0.79.0 Intel Voluntary Disclosures page isn't in test/real-private/.");
  const a = atHome(intel);
  const undo = await servePage(ext.context, a, api.url);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  // As saved: gender on "Decline" (filled), the rest on Select One.
  await workdayLists(page, INTEL_LISTS, { empty: ["personalInfoUS--hispanicOrLatino", "personalInfoUS--ethnicity", "personalInfoUS--veteranStatus"], ...opts });
  return { page, undo };
}

async function cardFor(panel, re) {
  const card = panel.getByTestId("quick-card");
  for (let i = 0; i < 6 && !re.test((await card.textContent({ timeout: 10000 })) || ""); i++) await panel.getByTestId("quick-skip").click();
  await expect(card).toContainText(re);
  return card;
}

const SAY_LOCKED = "Workday won't let this be emptied. Pick another answer there if it's wrong.";

for (const marked of [false, true]) {
  test(`A1/A2: Intel veteran (required) answered on its card, Undo 30 s later: the list is never opened or left open, and the panel says Workday won't empty it (pop-up ${marked ? "marked" : "unmarked"})`, async () => {
    const { page, undo } = await openIntel({ marked });
    const res = await ext.autofill(page);
    expect(res.ok, res.problem).toBe(true);
    const panel = await panelFor(page);
    const card = await cardFor(panel, /veteran status/);
    await card.getByRole("button", { name: /^I am not a veteran/ }).click();
    await expect.poll(() => shown(page, "personalInfoUS--veteranStatus"), { timeout: 8000 }).toBe("I am not a veteran");
    await expect.poll(() => keptFor(/veteran status/i).length, { timeout: 8000 }).toBeGreaterThan(0);
    expect(await openLists(page)).toBe(0);
    const before = await opened(page);
    await panel.waitForTimeout(30_000);
    await panel.getByRole("button", { name: /^Undo Please indicate your veteran status/ }).click();
    // Undo done (its button gone, what happened said): never a list left open.
    await expect(panel.getByTestId("quick-undo-go")).toHaveCount(0, { timeout: 15000 });
    expect(await openLists(page)).toBe(0);
    // A new answer was kept by this card: taken back, and said so.
    await expect(panel.getByTestId("quick-undo").filter({ hasText: `${SAY_LOCKED} It isn't kept.` })).toHaveCount(1, { timeout: 15000 });
    await expect.poll(() => openLists(page), { timeout: 4000 }).toBe(0);
    await panel.waitForTimeout(1500);
    expect(await openLists(page)).toBe(0);
    expect(await opened(page)).toBe(before);
    expect(await shown(page, "personalInfoUS--veteranStatus")).toBe("I am not a veteran");
    await expect.poll(() => keptFor(/veteran status/i).map((x) => x.question_key), { timeout: 8000 }).toEqual([]);
    await Promise.all([page.close(), panel.close()]);
    await undo();
  });
}

test("A2: NVIDIA gender (required) filled from a remembered answer: no Undo offered on its row, and it says Workday won't empty it", async () => {
  const nvidia = recording("1213-023720");
  test.skip(!nvidia, "The tester's 0.79.0 NVIDIA Voluntary Disclosures page isn't in test/real-private/.");
  api.state.answers = [{ question_key: "@sensitive_gender", question_text: "What is your gender?", answer: "Decline to State", options: ["Decline to State", "Female", "Male"] }];
  api.state.bundleVersion++;
  const a = atHome(nvidia);
  const undo = await servePage(ext.context, a, api.url);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  await workdayLists(page, NVIDIA_LISTS, { empty: ["personalInfoUS--gender"] });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  await expect.poll(() => shown(page, "personalInfoUS--gender"), { timeout: 8000 }).toBe("Decline to State");
  expect(await openLists(page)).toBe(0);
  const panel = await panelFor(page);
  await panel.getByRole("button", { name: /^Filled and checked/ }).click({ timeout: 10000 });
  await expect(panel.getByTestId("cant-undo")).toHaveText(SAY_LOCKED, { timeout: 10000 });
  await expect(panel.getByRole("button", { name: /^Undo What is your gender/ })).toHaveCount(0);
  expect(await openLists(page)).toBe(0);
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

// Intel's optional Hispanic list gets no card (as on the tester's panel): it
// is filled from the user's kept answer, and undone from its Fill row.
const HISPANIC_KEPT = { question_key: "@sensitive_hispanic", question_text: "Please indicate if you identify yourself as Hispanic or Latino.", answer: "Not Hispanic or Latino", options: ["Hispanic or Latino", "Not Hispanic or Latino", "I do not wish to self-identify"] };

async function hispanicUndo(opts) {
  api.state.answers = [HISPANIC_KEPT];
  api.state.bundleVersion++;
  const { page, undo } = await openIntel(opts);
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  await expect.poll(() => shown(page, "personalInfoUS--hispanicOrLatino"), { timeout: 8000 }).toBe("Not Hispanic or Latino");
  expect(await openLists(page)).toBe(0);
  const panel = await panelFor(page);
  await panel.getByRole("button", { name: /^Filled and checked/ }).click({ timeout: 10000 });
  await panel.getByRole("button", { name: /^Undo Please indicate if you identify yourself as Hispanic/ }).click({ timeout: 10000 });
  return { page, panel, undo };
}

for (const closeBy of ["outside", "escape", "toggle"]) {
  test(`A1: an optional Workday list (Intel Hispanic) whose Select One can't be picked: Undo says so and leaves it closed (closes by: ${closeBy})`, async () => {
    const { page, panel, undo } = await hispanicUndo({ closeBy });
    await expect(panel.getByTestId("cant-undo")).toContainText("Couldn't undo this one", { timeout: 15000 });
    await expect.poll(() => openLists(page), { timeout: 4000 }).toBe(0);
    expect(await shown(page, "personalInfoUS--hispanicOrLatino")).toBe("Not Hispanic or Latino");
    await Promise.all([page.close(), panel.close()]);
    await undo();
  });
}

test("A1: an optional Workday list whose Select One can be picked: Undo puts it back to Select One, closed", async () => {
  const { page, panel, undo } = await hispanicUndo({ optionalPicks: true });
  await expect.poll(() => shown(page, "personalInfoUS--hispanicOrLatino"), { timeout: 15000 }).toBe("Select One");
  await expect.poll(() => openLists(page), { timeout: 4000 }).toBe(0);
  await expect(panel.getByTestId("cant-undo")).toHaveCount(0);
  await Promise.all([page.close(), panel.close()]);
  await undo();
});

test("A3: Intel veteran, the saved answer 'I am not a veteran' (kept as the tester's was): filled with that very choice, no card", async () => {
  api.state.answers = ["@sensitive_veteran", "@own:please indicate your veteran status"].map((question_key) => ({
    question_key,
    question_text: "Please indicate your veteran status.",
    answer: "I am not a veteran",
    options: INTEL_VETERAN,
  }));
  api.state.bundleVersion++;
  const { page, undo } = await openIntel({});
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  await expect.poll(() => shown(page, "personalInfoUS--veteranStatus"), { timeout: 8000 }).toBe("I am not a veteran");
  const tabId = await ext.tabIdOf(page);
  const s = await ext.bg({ type: "getFillSession", tabId });
  const frames = Object.values(s?.frames || {});
  expect(frames.flatMap((f) => f.need_you || []).map((n) => n.label).join(" | ")).not.toMatch(/veteran/i);
  expect(frames.flatMap((f) => f.entries || []).find((e) => /veteran status/i.test(e.label))?.value).toBe("I am not a veteran");
  expect(await openLists(page)).toBe(0);
  await page.close();
  await undo();
});

test("A4: Intel My Information, a '204' Phone Extension already on the page and none in the profile: under Check these, with why", async () => {
  const info = recording("1213-023827");
  test.skip(!info, "The tester's 0.79.0 Intel My Information page isn't in test/real-private/.");
  const a = atHome(info);
  const undo = await servePage(ext.context, a, api.url);
  const page = await ext.context.newPage();
  await page.goto(a.url, { waitUntil: "domcontentloaded" });
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  expect(await page.locator('[id="phoneNumber--extension"]').inputValue()).toBe("204");
  const panel = await panelFor(page);
  await expect(panel.getByText("Your profile has no phone extension. Check it's yours, or clear it.")).toBeVisible({ timeout: 10000 });
  expect(await page.locator('[id="phoneNumber--extension"]').inputValue()).toBe("204");
  await Promise.all([page.close(), panel.close()]);
  await undo();
});
