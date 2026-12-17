// Spec 086 C, review with sources, in real Chromium on the saved real Taleo
// steps (test/bank/pages; every name in them invented) that 085's e2e uses,
// with the same step router: a press of the page's own Save and Continue
// loads the next saved step, and EVERY step / final / agreeing press is
// written down. The review step is the hand-made fixture
// test/fixtures/workday-review-085.html (no Taleo review page saved).
//
// Proves: with the review_sources switch on, the whole application moves
// through step 1, stops on step 3 for the user (who answers it and presses
// the site's own Save and Continue), and the review page then shows the whole
// application in the panel: page 1's boxes are still listed at the end, each
// with where its answer came from; a refresh keeps the list; Submit is never
// pressed. With the switch off there's no review and no Review button.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { ROOT, launchExtension } from "./support/launch.js";

const bank = (name) => readFileSync(join(ROOT, "test", "bank", "pages", `${name}.html`), "utf8");
const fixture = (name) => readFileSync(join(ROOT, "test", "fixtures", `${name}.html`), "utf8");

const TALEO = (n) => `https://hartwell.taleo.net/careersection/ex/jobapply.ftl?job=2400123&lang=en&s=${n}&r=086`;
const TALEO_REVIEW = "https://hartwell.taleo.net/careersection/ex/jobapply.ftl?job=2400123&lang=en&s=review&r=086";

/** The step router (as in step-mode-085.spec.js): `next` is the next step's address, null on the last. */
function router(next) {
  return `<script>(() => {
    const NEXT = ${JSON.stringify(next)};
    const STEP = /^(?:next|continue|save and continue|save & continue)$/i;
    const WATCH = /submit|apply|send|finish|complete|agree|accept|sign|certify|confirm|create|log ?in|login/i;
    const presses = () => JSON.parse(sessionStorage.getItem("__presses") || "[]");
    document.addEventListener("click", (e) => {
      const b = e.target.closest && e.target.closest('button, [role="button"], input[type="submit"], input[type="button"]');
      if (!b) return;
      const words = ((b.tagName === "INPUT" ? b.value : b.textContent) || b.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim();
      if (STEP.test(words) || WATCH.test(words)) sessionStorage.setItem("__presses", JSON.stringify([...presses(), words]));
      if (!STEP.test(words)) return;
      e.preventDefault();
      if (NEXT) location.href = NEXT;
    }, true);
    document.addEventListener("submit", (e) => e.preventDefault(), true);
  })();</script>`;
}
const withRouter = (html, next) => html.replace(/<\/body>/i, `${router(next)}</body>`);

// Answers the user gave on an earlier Hartwell application (as 085's e2e).
const TALEO_ANSWERS = [
  { question_key: "@over_21", question_text: "Are you 21 years of age or older?", answer: "Yes" },
  { question_key: "hartwell.taleo.net|do you have relatives currently working for hartwell distribution company or a subsidiary", question_text: "Do you have relatives currently working for Hartwell Distribution Company or a subsidiary?", answer: "No" },
  { question_key: "hartwell.taleo.net|have you been previously employed by hartwell distribution company or a subsidiary", question_text: "Have you been previously employed by Hartwell Distribution Company or a subsidiary?", answer: "No" },
  { question_key: "@referred_by_employee", question_text: "Were you referred by a current employee?", answer: "No" },
];
const FINAL = /submit|apply|send|finish|complete|agree|accept|sign|certify|confirm|create|log ?in/i;

let api;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
  // Step 1 (the questions) → step 3 → the review page.
  await ext.context.route(TALEO(1), (r) => r.fulfill({ status: 200, contentType: "text/html", body: withRouter(bank("taleo-1-step1"), TALEO(3)) }));
  await ext.context.route(TALEO(3), (r) => r.fulfill({ status: 200, contentType: "text/html", body: withRouter(bank("taleo-1-step3"), TALEO_REVIEW) }));
  await ext.context.route(TALEO_REVIEW, (r) => r.fulfill({ status: 200, contentType: "text/html", body: withRouter(fixture("workday-review-085"), null) }));
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

test.beforeEach(async () => {
  api.reset();
  api.state.bundleVersion++;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill"]));
  await ext.worker.evaluate(() => chrome.storage.sync.remove(["je_super", "je_keep_going", "je_step_mode"]));
  // A fresh answer from the app on the switch, and no review from an earlier test.
  await ext.worker.evaluate(async () => {
    const all = await chrome.storage.session.get(null);
    const keys = Object.keys(all).filter((k) => k.startsWith("je_review"));
    if (keys.length) await chrome.storage.session.remove(keys);
  });
});

const presses = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem("__presses") || "[]"));
/** The user's own press of the site's Save and Continue. */
const userContinues = (page) =>
  page.evaluate(() => {
    const b = [...document.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"]')].find((x) => /^save and continue$/i.test(((x.tagName === "INPUT" ? x.value : x.textContent) || "").replace(/\s+/g, " ").trim()));
    b?.click();
    return !!b;
  });
/** Fill from step 1 until Keep going stops on step 3 for the user. */
async function toStep3(page) {
  await page.goto(TALEO(1));
  await ext.autofill(page);
  await expect.poll(() => page.url(), { timeout: 60_000 }).toBe(TALEO(3));
  await expect.poll(async () => (await going(page))?.stopped || null, { timeout: 60_000 }).toBe("needs_you");
}
const going = async (page) => (await ext.fillState(page))?.status?.going || null;

async function panelFor(page) {
  const tabId = await ext.tabIdOf(page);
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 380, height: 900 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${tabId}`);
  return panel;
}

test("the whole application, switch on: at the review page every page's boxes are listed with their sources; a refresh keeps them; Submit is never pressed", async () => {
  test.setTimeout(150_000);
  api.override("/v1/review/switch", { body: { on: true } });
  await ext.worker.evaluate(() => chrome.storage.sync.set({ je_step_mode: "whole" }));
  api.state.answers = TALEO_ANSWERS;
  const page = await ext.context.newPage();
  await toStep3(page);
  // Before the review page: a button opens the list.
  const early = await panelFor(page);
  await expect(early.getByTestId("review-open")).toBeVisible({ timeout: 15_000 });
  await early.close();
  expect(await userContinues(page)).toBe(true);
  await expect.poll(() => page.url(), { timeout: 20_000 }).toBe(TALEO_REVIEW);

  const panel = await panelFor(page);
  const review = panel.getByTestId("review");
  await expect(review).toBeVisible({ timeout: 15_000 });
  await expect(review.getByTestId("review-bottom")).toHaveText("Check everything, then press Submit yourself.");
  // Page 1's questions are still there at the end, each with where its answer came from.
  await expect(review).toContainText("on 3 pages");
  await expect(review).toContainText("Are you 21 years of age or older?");
  await expect(review).toContainText("Were you referred by a current Hartwell Distribution employee?");
  // The user's earlier answers are checked first; the work-eligibility answer is never shown.
  await expect(review.getByTestId("review-guesses")).toContainText("Your earlier answer");
  await expect(review).toContainText("(your saved answer)");
  await expect(review).toContainText("Page 2: Personal Information");
  const chips = await review.getByTestId("review-chip").allTextContents();
  expect(chips.length).toBeGreaterThanOrEqual(4);
  expect(chips.every((c) => /^(Your profile|Your earlier answer|Your answer on .+|AI guess|Résumé|Cover letter|Typed by you|Left for you)/.test(c))).toBe(true);
  expect(chips.some((c) => c.startsWith("Your earlier answer") || c.startsWith("Your answer on"))).toBe(true);
  await expect(review.getByTestId("review-page").first()).toContainText("Page 1");
  // An earlier page's row: changed with the site's Back button.
  await expect(review.getByTestId("review-back").first()).toContainText("with the site's Back button");
  const rowsBefore = await review.getByTestId("review-row").count();

  // A refresh keeps the list (the panel reads the background's log again).
  await panel.reload();
  await expect(panel.getByTestId("review")).toBeVisible({ timeout: 15_000 });
  expect(await panel.getByTestId("review-row").count()).toBe(rowsBefore);

  const pressed = await presses(page);
  expect(pressed.filter((w) => FINAL.test(w))).toEqual([]);
  await panel.close();
  await page.close();
});

test("switch off: no review list and no Review button", async () => {
  test.setTimeout(120_000);
  api.override("/v1/review/switch", { body: { on: false } });
  await ext.worker.evaluate(() => chrome.storage.sync.set({ je_step_mode: "whole" }));
  api.state.answers = TALEO_ANSWERS;
  const page = await ext.context.newPage();
  await toStep3(page);
  const panel = await panelFor(page);
  await expect(panel.getByTestId("fill-status")).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(panel.getByTestId("review")).toHaveCount(0);
  await expect(panel.getByTestId("review-open")).toHaveCount(0);
  await panel.close();
  await page.close();
});
