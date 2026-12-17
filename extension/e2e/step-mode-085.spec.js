// How Job Catcher moves through a multi-step application (spec 085, the
// owner's 2026-12-16 request), in real Chromium on the saved real Taleo steps
// (test/bank/pages; every name in them invented) that B2's e2e uses, with the
// same step router: a press of the page's own Save and Continue loads the next
// saved step, and EVERY step / final / agreeing button press is written down
// (sessionStorage, so a page load keeps it). The review step is the hand-made
// fixture test/fixtures/workday-review-085.html (no Taleo review page saved).
//
// Proves: One page at a time (the default, and before a choice is made) fills
// and stops, shows the ask card and a Next page button, and presses nothing by
// itself; pressing Next page moves exactly one step and that step fills (with
// keep filling on, and with it off); at the review page there is no Next page
// button. The whole application moves by itself and stops at the review page.
// Submit, Agree and the like are never pressed.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { ROOT, launchExtension } from "./support/launch.js";

const bank = (name) => readFileSync(join(ROOT, "test", "bank", "pages", `${name}.html`), "utf8");
const fixture = (name) => readFileSync(join(ROOT, "test", "fixtures", `${name}.html`), "utf8");

const TALEO = (n) => `https://hartwell.taleo.net/careersection/ex/jobapply.ftl?job=2400123&lang=en&s=${n}`;
const TALEO_REVIEW = "https://hartwell.taleo.net/careersection/ex/jobapply.ftl?job=2400123&lang=en&s=review";

/** The step router (as in keep-going-085.spec.js): `next` is the next step's address, null on the last. */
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

let api;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
  for (const n of [1, 2, 3]) {
    await ext.context.route(TALEO(n), (r) => r.fulfill({ status: 200, contentType: "text/html", body: withRouter(bank(`taleo-1-step${n}`), n < 3 ? TALEO(n + 1) : null) }));
  }
  await ext.context.route(`${TALEO(1)}&to=review`, (r) => r.fulfill({ status: 200, contentType: "text/html", body: withRouter(bank("taleo-1-step1"), TALEO_REVIEW) }));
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
});

const sync = (o) => ext.worker.evaluate((v) => chrome.storage.sync.set(v), o);
const presses = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem("__presses") || "[]"));
const status = async (page) => (await ext.fillState(page))?.status || null;
const FINAL = /submit|apply|send|finish|complete|agree|accept|sign|certify|confirm|create|log ?in/i;

// Answers the user gave on an earlier Hartwell application: Taleo's question step then has nothing left for the user.
const TALEO_ANSWERS = [
  { question_key: "@over_21", question_text: "Are you 21 years of age or older?", answer: "Yes" },
  { question_key: "hartwell.taleo.net|do you have relatives currently working for hartwell distribution company or a subsidiary", question_text: "Do you have relatives currently working for Hartwell Distribution Company or a subsidiary?", answer: "No" },
  { question_key: "hartwell.taleo.net|have you been previously employed by hartwell distribution company or a subsidiary", question_text: "Have you been previously employed by Hartwell Distribution Company or a subsidiary?", answer: "No" },
  { question_key: "@referred_by_employee", question_text: "Were you referred by a current employee?", answer: "No" },
];

async function panelFor(page) {
  const tabId = await ext.tabIdOf(page);
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 380, height: 900 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${tabId}`);
  return panel;
}

test("one page at a time (nothing chosen yet): fills, stops, asks once and shows Next page; pressing it moves one step and fills it", async () => {
  test.setTimeout(120_000);
  api.state.answers = TALEO_ANSWERS;
  const page = await ext.context.newPage();
  await page.goto(TALEO(1));
  await ext.autofill(page);
  await expect.poll(async () => (await status(page))?.next?.ready || false, { timeout: 30_000 }).toBe(true);
  // Never pressed by itself.
  await page.waitForTimeout(4000);
  expect(await presses(page)).toEqual([]);
  expect(page.url()).toBe(TALEO(1));
  expect((await status(page))?.going).toBeFalsy();

  const panel = await panelFor(page);
  await expect(panel.getByTestId("step-mode-ask")).toContainText("How should Job Catcher move through applications?");
  await expect(panel.getByTestId("step-mode-ask")).toContainText("You can change this any time in Settings.");
  await expect(panel.getByTestId("next-page")).toBeVisible();

  // The user's press: one step, the page's own Save and Continue.
  await panel.getByTestId("next-page").click();
  await expect.poll(() => page.url(), { timeout: 20_000 }).toBe(TALEO(2));
  // The next step fills (keep filling on), then says what it needs (its résumé choice is the user's).
  await expect.poll(async () => (await status(page))?.next?.why || null, { timeout: 40_000 }).toBe("needs_you");
  const st = await status(page);
  expect(st.phase).toBe("done");
  // Still exactly one press: it never went on by itself.
  await page.waitForTimeout(3000);
  expect(await presses(page)).toEqual(["Save and Continue"]);
  expect(page.url()).toBe(TALEO(2));
  await expect(panel.getByTestId("next-page")).toHaveCount(0);
  await expect(panel.getByTestId("next-page-why")).toContainText(/need(s)? you first/);
  await panel.close();
  await page.close();
});

test("one page at a time with Super autofill off: Next page's next step is filled once it loads", async () => {
  test.setTimeout(120_000);
  await sync({ je_step_mode: "page", je_super: false });
  api.state.answers = TALEO_ANSWERS;
  const page = await ext.context.newPage();
  await page.goto(TALEO(1));
  await ext.autofill(page);
  await expect.poll(async () => (await status(page))?.next?.ready || false, { timeout: 30_000 }).toBe(true);
  const tabId = await ext.tabIdOf(page);
  const frameId = (await status(page)).next.frameId ?? 0;
  // The panel's press, as the panel sends it.
  await ext.bg({ type: "nextPage", tabId, frameId });
  await expect.poll(() => page.url(), { timeout: 20_000 }).toBe(TALEO(2));
  await expect.poll(async () => (await status(page))?.next?.why || null, { timeout: 40_000 }).toBe("needs_you");
  expect(await presses(page)).toEqual(["Save and Continue"]);
  await page.close();
});

test("one page at a time reaching the review page: no Next page button; Submit is never pressed", async () => {
  test.setTimeout(120_000);
  await sync({ je_step_mode: "page" });
  api.state.answers = TALEO_ANSWERS;
  const page = await ext.context.newPage();
  await page.goto(`${TALEO(1)}&to=review`);
  await ext.autofill(page);
  await expect.poll(async () => (await status(page))?.next?.ready || false, { timeout: 30_000 }).toBe(true);
  const panel = await panelFor(page);
  // Already chosen: never asked.
  await expect(panel.getByTestId("next-page")).toBeVisible();
  await expect(panel.getByTestId("step-mode-ask")).toHaveCount(0);
  await panel.getByTestId("next-page").click();
  await expect.poll(() => page.url(), { timeout: 20_000 }).toBe(TALEO_REVIEW);
  await expect.poll(async () => (await status(page))?.next?.review || false, { timeout: 40_000 }).toBe(true);
  await expect(panel.getByTestId("next-page-review")).toHaveText(/Review page reached: check everything and press Submit yourself/);
  await expect(panel.getByTestId("next-page")).toHaveCount(0);
  const pressed = await presses(page);
  expect(pressed).toEqual(["Save and Continue"]);
  expect(pressed.filter((w) => FINAL.test(w))).toEqual([]);
  await panel.close();
  await page.close();
});

test("the whole application: moves by itself and stops at the review page; the old Keep going switch counts as this choice", async () => {
  test.setTimeout(120_000);
  // 085 B2's switch, on: the whole application.
  await sync({ je_keep_going: true });
  api.state.answers = TALEO_ANSWERS;
  const page = await ext.context.newPage();
  await page.goto(`${TALEO(1)}&to=review`);
  await ext.autofill(page);
  await expect.poll(async () => (await status(page))?.going?.stopped || null, { timeout: 40_000 }).toBe("review");
  expect(page.url()).toBe(TALEO_REVIEW);
  const pressed = await presses(page);
  expect(pressed).toEqual(["Save and Continue"]);
  expect(pressed.filter((w) => FINAL.test(w))).toEqual([]);
  const panel = await panelFor(page);
  await expect(panel.getByTestId("fill-status")).toHaveText(/Stopped at the review page/);
  await expect(panel.getByTestId("next-page")).toHaveCount(0);
  await expect(panel.getByTestId("step-mode-ask")).toHaveCount(0);
  await panel.close();
  await page.close();
});
