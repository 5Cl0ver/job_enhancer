// Keep going (spec 085 B2), in real Chromium on the saved real application
// steps (test/bank/pages: Workday, Taleo, Oracle, iCIMS; every name in them
// invented). Saved pages are static, so each is served at its address with a
// small step router added: a press of the page's own step button shows the
// next saved step (in place at the same address like Workday and Oracle, or
// as a new page load like Taleo), and EVERY button press is written down
// (sessionStorage, so a page load keeps it). The Workday review step is the
// hand-made fixture test/fixtures/workday-review-085.html (none saved yet).
//
// Since 085's choice (step-mode-085.spec.js), "on" is "The whole application"
// (je_step_mode "whole"); not chosen is One page at a time: nothing pressed.
//
// Proves: off by default (nothing pressed); on, a step with nothing left for
// the user is moved on with its own Next, each step pressed at most once, and
// it stops at the review page, at a box for the user, and at a sign-in page.
// Submit, Agree, Create a Login and the like are never pressed.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { ROOT, launchExtension } from "./support/launch.js";

const bank = (name) => readFileSync(join(ROOT, "test", "bank", "pages", `${name}.html`), "utf8");
const fixture = (name) => readFileSync(join(ROOT, "test", "fixtures", `${name}.html`), "utf8");
const bodyOf = (html) => (/<body[^>]*>([\s\S]*)<\/body>/i.exec(html) || [, html])[1];

const WORKDAY = "https://brightwater.wd5.myworkdayjobs.com/en-US/External/job/Harborview-OR/Patient-Access-Representative_R-2041/apply/applyManually";
const TALEO = (n) => `https://hartwell.taleo.net/careersection/ex/jobapply.ftl?job=2400123&lang=en&s=${n}`;
const TALEO_REVIEW = "https://hartwell.taleo.net/careersection/ex/jobapply.ftl?job=2400123&lang=en&s=review";
const ORACLE = "https://ardent.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/4417/apply/section/2";
const ICIMS = "https://careers-lakeview.icims.com/jobs/158757/manager---50364101/candidate?from=login&eem=1";

/**
 * The step router added to a saved step. `next`: the next step's body (drawn
 * in place) or address (a page load); `null` on the last step. Every press of
 * step button, and of any button that sends, agrees, signs or makes an
 * account, is kept in sessionStorage `__presses` (its words).
 */
function router({ next, inPlace }) {
  return `<script>(() => {
    const NEXT = ${JSON.stringify(next)};
    const IN_PLACE = ${!!inPlace};
    const STEP = /^(?:next|continue|save and continue|save & continue)$/i;
    const WATCH = /submit|apply|send|finish|complete|agree|accept|sign|certify|confirm|create|log ?in|login/i;
    let at = 0;
    const presses = () => JSON.parse(sessionStorage.getItem("__presses") || "[]");
    document.addEventListener("click", (e) => {
      const b = e.target.closest && e.target.closest('button, [role="button"], input[type="submit"], input[type="button"]');
      if (!b) return;
      const words = ((b.tagName === "INPUT" ? b.value : b.textContent) || b.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim();
      // A step button, or anything that sends, agrees, signs or makes an account
      // (the fill's own clicks that open a dropdown or pick a choice aren't kept).
      if (STEP.test(words) || WATCH.test(words)) sessionStorage.setItem("__presses", JSON.stringify([...presses(), words]));
      if (!STEP.test(words)) return;
      e.preventDefault();
      if (IN_PLACE) {
        const body = NEXT[at++];
        if (body != null) document.body.innerHTML = body;
      } else if (NEXT) {
        location.href = NEXT;
      }
    }, true);
    document.addEventListener("submit", (e) => e.preventDefault(), true);
  })();</script>`;
}

/** A saved step's page with the router before its end. */
const withRouter = (html, opts) => html.replace(/<\/body>/i, `${router(opts)}</body>`);

let api;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
  // Workday, drawn in place: Application Questions → the review step, or → Voluntary Disclosures.
  await ext.context.route(`${WORKDAY}?to=review`, (r) =>
    r.fulfill({ status: 200, contentType: "text/html", body: withRouter(bank("workday-3-step1"), { next: [bodyOf(fixture("workday-review-085"))], inPlace: true }) }),
  );
  // Taleo: each step is a page load of its own.
  for (const n of [1, 2, 3]) {
    await ext.context.route(TALEO(n), (r) => r.fulfill({ status: 200, contentType: "text/html", body: withRouter(bank(`taleo-1-step${n}`), { next: n < 3 ? TALEO(n + 1) : null }) }));
  }
  // Taleo's questions, then a review page (the hand-made one: no Taleo review page is saved).
  await ext.context.route(`${TALEO(1)}&to=review`, (r) => r.fulfill({ status: 200, contentType: "text/html", body: withRouter(bank("taleo-1-step1"), { next: TALEO_REVIEW }) }));
  await ext.context.route(TALEO_REVIEW, (r) => r.fulfill({ status: 200, contentType: "text/html", body: withRouter(fixture("workday-review-085"), { next: null }) }));
  // Oracle, drawn in place: section 3, then the last one (Submit).
  await ext.context.route(ORACLE, (r) =>
    r.fulfill({ status: 200, contentType: "text/html", body: withRouter(bank("oracle-1-step3"), { next: [bodyOf(bank("oracle-1-step4"))], inPlace: true }) }),
  );
  // iCIMS: the profile step with "Create a Login".
  await ext.context.route(ICIMS, (r) => r.fulfill({ status: 200, contentType: "text/html", body: withRouter(bank("icims-1-step2"), { next: null }) }));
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

const keepGoing = (on) => ext.worker.evaluate((v) => chrome.storage.sync.set({ je_step_mode: v ? "whole" : "page" }), on);
const presses = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem("__presses") || "[]"));
const going = async (page) => (await ext.fillState(page))?.status?.going || null;
// Never pressed by Job Catcher, on any page.
const FINAL = /submit|apply|send|finish|complete|agree|accept|sign|certify|confirm|create|log ?in/i;
/** The side panel beside a page. */
async function panelFor(page) {
  const tabId = await ext.tabIdOf(page);
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 380, height: 900 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${tabId}`);
  return panel;
}
/** Keep going's stop on this tab, once it says one. */
const stopped = (page, timeout = 40_000) => expect.poll(async () => (await going(page))?.stopped || null, { timeout });

// Answers the user gave on an earlier Hartwell application (kept answers):
// Taleo's question step then has nothing left for the user.
const TALEO_ANSWERS = [
  { question_key: "@over_21", question_text: "Are you 21 years of age or older?", answer: "Yes" },
  { question_key: "hartwell.taleo.net|do you have relatives currently working for hartwell distribution company or a subsidiary", question_text: "Do you have relatives currently working for Hartwell Distribution Company or a subsidiary?", answer: "No" },
  { question_key: "hartwell.taleo.net|have you been previously employed by hartwell distribution company or a subsidiary", question_text: "Have you been previously employed by Hartwell Distribution Company or a subsidiary?", answer: "No" },
  { question_key: "@referred_by_employee", question_text: "Were you referred by a current employee?", answer: "No" },
];

test("off by default: a filled step is never moved on", async () => {
  const page = await ext.context.newPage();
  await page.goto(`${WORKDAY}?to=review`);
  await ext.autofill(page);
  await page.waitForTimeout(4000);
  expect(await presses(page)).toEqual([]);
  expect(await page.locator("[data-automation-id=progressBarActiveStep]").textContent()).toContain("Application Questions");
  expect(await going(page)).toBeNull();
  // The panel says nothing is chosen yet: one page at a time.
  const panel = await panelFor(page);
  await expect(panel.getByTestId("keep-going-line")).toHaveText(/Not chosen yet: one page at a time until you pick/);
  await panel.close();
  await page.close();
});

test("on: a step with nothing left is moved on with its own Save and Continue (a page load), once; the next step's box for the user stops it", async () => {
  test.setTimeout(120_000);
  await keepGoing(true);
  api.state.answers = TALEO_ANSWERS;
  const page = await ext.context.newPage();
  await page.goto(TALEO(1));
  await ext.autofill(page);
  // Pressed for the user, the résumé step loaded and filled by itself; its résumé choice is the user's.
  await stopped(page).toBe("needs_you");
  expect(page.url()).toBe(TALEO(2));
  expect(await presses(page)).toEqual(["Save and Continue"]);
  expect((await going(page)).steps).toBe(1);

  // Back on the step already pressed (it fills by itself again): never pressed twice.
  await page.goto(TALEO(1));
  await stopped(page).toBe("no_change");
  expect(await presses(page)).toEqual(["Save and Continue"]);
  expect(page.url()).toBe(TALEO(1));
  await page.close();
});

test("on: it stops at the review page; Submit is never pressed", async () => {
  test.setTimeout(120_000);
  await keepGoing(true);
  api.state.answers = TALEO_ANSWERS;
  const page = await ext.context.newPage();
  await page.goto(`${TALEO(1)}&to=review`);
  await ext.autofill(page);
  await stopped(page).toBe("review");
  expect(page.url()).toBe(TALEO_REVIEW);
  const pressed = await presses(page);
  expect(pressed).toEqual(["Save and Continue"]);
  expect(pressed.filter((w) => FINAL.test(w))).toEqual([]);
  // The panel says where it stopped and that Submit is the user's.
  const panel = await panelFor(page);
  await expect(panel.getByTestId("fill-status")).toHaveText(/Moved through 1 page\. Stopped at the review page: check it, then press Submit yourself/);
  await expect(panel.getByTestId("keep-going-line")).toHaveText(/Never presses Submit/);
  await panel.close();
  await page.close();
});

test("on: a box for the user (Workday's questions) stops it before any press", async () => {
  test.setTimeout(90_000);
  await keepGoing(true);
  const page = await ext.context.newPage();
  await page.goto(`${WORKDAY}?to=review`);
  await ext.autofill(page);
  await stopped(page).toBe("needs_you");
  expect(await presses(page)).toEqual([]);
  expect(await page.locator("[data-automation-id=progressBarActiveStep]").textContent()).toContain("Application Questions");
  await page.close();
});

test("on: the page's own error stops it (Oracle, drawn in place)", async () => {
  test.setTimeout(90_000);
  await keepGoing(true);
  const page = await ext.context.newPage();
  await page.goto(ORACLE);
  await ext.autofill(page);
  await stopped(page, 60_000).toBe("error");
  expect(await presses(page)).toEqual([]);
  await page.close();
});

test("on: a page that makes a login (iCIMS's Create a Login) stops it; Submit Profile is never pressed", async () => {
  test.setTimeout(90_000);
  await keepGoing(true);
  const page = await ext.context.newPage();
  await page.goto(ICIMS);
  await ext.autofill(page);
  await stopped(page, 60_000).toBe("sign_in");
  expect(await presses(page)).toEqual([]);
  await page.close();
});

test("on: the user typing on the page after the fill (a box Job Catcher didn't list) pauses it; nothing is pressed (085 B2 review)", async () => {
  test.setTimeout(90_000);
  await keepGoing(true);
  api.state.answers = TALEO_ANSWERS;
  const page = await ext.context.newPage();
  await page.goto(TALEO(1));
  await ext.autofill(page);
  // A box of the page's with no question (Job Catcher lists nothing for it): the user types in it.
  await page.evaluate(() => {
    const box = document.createElement("input");
    box.id = "__extra";
    (document.querySelector("form") || document.body).appendChild(box);
  });
  await page.locator("#__extra").click();
  await page.keyboard.type("still typing");
  await stopped(page).toBe("user_busy");
  await page.waitForTimeout(3000);
  expect(await presses(page)).toEqual([]);
  expect(page.url()).toBe(TALEO(1));
  const panel = await panelFor(page);
  await expect(panel.getByTestId("fill-status")).toHaveText(/Paused: you're working on this page — press Fill again to keep going/);
  await panel.close();
  await page.close();
});
