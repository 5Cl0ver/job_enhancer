// 079 A: learning while signed out, the way the tester did it on 0.78.0.
// Real recordings of Discord's Greenhouse application and Datadog's
// Greenhouse embed (test/real-private, git-ignored: skipped when missing),
// replayed at their real addresses; the shipped manifest; a real browser
// close and a real kill on the same profile; the panel's own buttons.
import { test, expect } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { PRIVATE_DIR, servePage } from "./support/real-pages.js";

const DISCORD_FILE = join(PRIVATE_DIR, "1212-212311-job-boards-greenhouse-io-discord-jobs-8945798002.json");
const DATADOG_FILE = join(PRIVATE_DIR, "1212-212043-job-boards-greenhouse-io-embed-job-app.json");
const HAVE = existsSync(DISCORD_FILE) && existsSync(DATADOG_FILE);

/** A recording's top frame, at the address the tester had open; what was typed in it when saved is cleared. */
function recorded(file, url) {
  if (!HAVE) return null;
  const body = JSON.parse(readFileSync(file, "utf8"));
  const html = body.frames
    .find((f) => (f.frameId || 0) === 0)
    .html.replace(/(<input[^>]*?)\svalue="[^"]*"/gi, "$1")
    .replace(/(<textarea[^>]*>)[^<]*(<\/textarea>)/gi, "$1$2");
  return { url, frames: [{ url, html }] };
}
const DISCORD = recorded(DISCORD_FILE, "https://job-boards.greenhouse.io/discord/jobs/8945798002");
const DATADOG = recorded(DATADOG_FILE, "https://job-boards.greenhouse.io/embed/job_app?for=datadog&token=7194969");
const D_LINKEDIN = "#question_39255647002";
const D_HEARD = "#question_39255649002";
const D_WHY = "#question_39255646002";
const DD_LINKEDIN = "#question_59674544";
const DD_SITE = "#question_59674545";
const LINKEDIN = "https://www.linkedin.com/in/wren-tester-qa079";
const HEARD = "Discord careers page (QA test 079)";
const SITE = "https://wren-tester-qa079.example.com";
const WHY = "QA test 079 dontadd answer - playful products";

test.skip(!HAVE, "needs the private Greenhouse recordings in test/real-private");

let api;
test.beforeAll(async () => {
  api = await startFakeApi();
});
test.afterAll(async () => {
  await api?.close();
});
test.beforeEach(() => {
  api.reset();
  api.clearCalls();
  api.state.answers = [];
  api.state.promoted = true;
  api.state.profile = { ...api.state.profile, linkedin_url: null, portfolio_url: null };
  api.state.bundleVersion++;
});

const queued = (out) => out.worker.evaluate(async () => ((await chrome.storage.local.get("je_answer_queue")).je_answer_queue || []).map((e) => `${e.owner || "-"}:${e.question_key}=${e.answer}`));

async function panelFor(out, tabPage) {
  const p = await out.context.newPage();
  await p.setViewportSize({ width: 380, height: 900 });
  await p.goto(`chrome-extension://${out.extensionId}/dist/panel/index.html?tab=${await out.tabIdOf(tabPage)}`);
  return p;
}

async function open(out, real) {
  const p = await out.context.newPage();
  await p.goto(real.url, { waitUntil: "domcontentloaded" });
  await expect.poll(async () => !!(await out.fillState(p))?.form, { timeout: 15000 }).toBe(true);
  return p;
}

/** Type in a box by hand, then Tab out of it (as the tester did). */
async function typeIn(p, sel, text) {
  await p.locator(sel).click();
  await p.keyboard.type(text);
  await p.keyboard.press("Tab");
}

/** Both pages served by one route (a second route would refuse the first's). */
const serveBoth = (out) => servePage(out.context, { frames: [...DISCORD.frames, ...DATADOG.frames] }, api.url);

/** Sign in from the panel with a password, the way the tester did. */
async function signInOnPanel(panel) {
  await panel.getByRole("button", { name: /sign in with a password/i }).click();
  await panel.getByLabel(/email/i).fill("wren@example.com");
  await panel.getByLabel(/password/i).fill("pw");
  await panel.getByRole("button", { name: /^sign in$/i }).click();
}

test("A1: answers typed signed out on Discord fill Datadog after a normal close and a force-close", async () => {
  test.setTimeout(150_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false, keepProfile: true });
  try {
    await serveBoth(out);
    const d = await open(out, DISCORD);
    await typeIn(d, D_LINKEDIN, LINKEDIN);
    await typeIn(d, D_HEARD, HEARD);
    await d.waitForTimeout(5000);

    // A normal close and relaunch, then a force-close (kill) and relaunch.
    await out.restart();
    await out.restart({ kill: true });

    await serveBoth(out);
    const dd = await open(out, DATADOG);
    const panel = await panelFor(out, dd);
    await expect(panel.getByText("Signed out: answers you type are kept on this browser.")).toBeVisible({ timeout: 10000 });
    await panel.getByRole("button", { name: "Fill", exact: true }).click();
    await expect(panel.getByTestId("signed-out-note")).toBeVisible({ timeout: 15000 });
    await expect(dd.locator(DD_LINKEDIN)).toHaveValue(LINKEDIN, { timeout: 10000 });
    await expect(panel.getByTestId("signed-out-note")).not.toHaveText("Nothing to fill from what's kept on this browser.");
  } finally {
    await out.close();
  }
});

const accountPuts = () => [
  ...api.calls("/v1/users/me/custom-answers").filter((c) => c.method === "PUT"),
  ...api.calls("/v1/users/me/application-profile").filter((c) => c.method === "PUT"),
];

test("A2 A3 A4 (7e): signed out on Discord then Datadog, signed in on the panel: the card names each answer (the LinkedIn too), nothing reaches the account before Add, Add puts all of them in", async () => {
  test.setTimeout(120_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    await serveBoth(out);
    const d = await open(out, DISCORD);
    await typeIn(d, D_LINKEDIN, LINKEDIN);
    await typeIn(d, D_HEARD, HEARD);
    await d.waitForTimeout(5000);
    const dd = await open(out, DATADOG);
    const panel = await panelFor(out, dd);
    await panel.getByRole("button", { name: "Fill", exact: true }).click();
    await expect(dd.locator(DD_LINKEDIN)).toHaveValue(LINKEDIN, { timeout: 15000 });
    await typeIn(dd, DD_SITE, SITE);
    await signInOnPanel(panel);
    const ask = panel.getByTestId("signed-out-answers");
    await expect(ask).toBeVisible({ timeout: 15000 });
    // Let anything that would save by itself happen first.
    await panel.waitForTimeout(4000);
    await expect(ask).toContainText("3 answers were given on this browser while signed out");
    await expect(ask).toContainText(LINKEDIN);
    // The LinkedIn and the website go to the profile, and the card says so.
    await expect(ask.getByTestId("signed-out-answer-list").locator("li", { hasText: LINKEDIN })).toContainText("Goes to your profile");
    await expect(ask.getByTestId("signed-out-answer-list").locator("li", { hasText: HEARD })).not.toContainText("Goes to your profile");
    await expect(ask).toContainText(HEARD);
    await expect(ask).toContainText(SITE);
    expect(accountPuts()).toEqual([]);
    await ask.getByRole("button", { name: "Add", exact: true }).click();
    await expect(ask).toContainText("Added to your account.");
    await expect.poll(() => api.state.profile.linkedin_url, { timeout: 8000 }).toBe(LINKEDIN);
    expect(api.state.profile.portfolio_url).toBe(SITE);
    expect(api.state.answers.find((x) => x.question_key === "@how_heard")?.answer).toBe(HEARD);
  } finally {
    await out.close();
  }
});

test("A3 (7f, 1st try): a LinkedIn typed signed out on Datadog, then signed in: the card offers it", async () => {
  test.setTimeout(90_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    await serveBoth(out);
    const dd = await open(out, DATADOG);
    const panel = await panelFor(out, dd);
    await typeIn(dd, DD_LINKEDIN, LINKEDIN);
    await signInOnPanel(panel);
    const ask = panel.getByTestId("signed-out-answers");
    await panel.waitForTimeout(4000);
    await expect(ask).toContainText(LINKEDIN, { timeout: 10000 });
    expect(accountPuts()).toEqual([]);
  } finally {
    await out.close();
  }
});

test("A4 (7f, 2nd try): an essay typed signed out on Discord, signed in, Don't add: the account is left as it was", async () => {
  test.setTimeout(90_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    await serveBoth(out);
    const d = await open(out, DISCORD);
    const panel = await panelFor(out, d);
    await typeIn(d, D_WHY, WHY);
    await signInOnPanel(panel);
    const ask = panel.getByTestId("signed-out-answers");
    await expect(ask).toBeVisible({ timeout: 15000 });
    await panel.waitForTimeout(4000);
    await expect(ask).toContainText(WHY);
    expect(accountPuts()).toEqual([]);
    await ask.getByRole("button", { name: "Don't add" }).click();
    await expect(ask).toContainText("Not added.");
    await panel.waitForTimeout(3000);
    expect(accountPuts()).toEqual([]);
    expect(api.state.answers).toEqual([]);
    expect(await queued(out)).toEqual([]);
  } finally {
    await out.close();
  }
});

const appAnswer = (key) => api.state.answers.find((x) => x.question_key === key)?.answer;
const anyAppAnswerIs = (text) => api.state.answers.some((x) => x.answer === text);

/** Signed out: the essay typed on Discord and kept; then signed in on the panel beside it. */
async function essayThenSignIn(out) {
  const d = await open(out, DISCORD);
  await typeIn(d, D_WHY, WHY);
  await expect.poll(() => queued(out), { timeout: 10000 }).toEqual([expect.stringContaining(WHY)]);
  const panel = await panelFor(out, d);
  await signInOnPanel(panel);
  const ask = panel.getByTestId("signed-out-answers");
  await expect(ask).toContainText(WHY, { timeout: 15000 });
  return { d, panel, ask };
}

test("A4: answered signed out, signed in, and the user keeps going on the page: the old answer waits for the card (never 'Saved' by itself)", async () => {
  test.setTimeout(120_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    await serveBoth(out);
    const { d, panel, ask } = await essayThenSignIn(out);
    // Nothing says "Saved" for an answer that only waits for the card.
    await panel.waitForTimeout(2000);
    await expect(panel.getByTestId("saved-now")).toHaveCount(0);
    // A new answer signed in, then the page is closed (a learning moment).
    await d.bringToFront();
    await typeIn(d, D_HEARD, HEARD);
    await d.close({ runBeforeUnload: true });
    await expect.poll(() => appAnswer("@how_heard"), { timeout: 10000 }).toBe(HEARD);
    await panel.waitForTimeout(1500);
    expect(anyAppAnswerIs(WHY)).toBe(false);
    // Still waiting for the user's choice.
    await expect(ask).toContainText(WHY);
  } finally {
    await out.close();
  }
});

test("A4: Don't add, and the answer still on the page never reaches the account later", async () => {
  test.setTimeout(120_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    await serveBoth(out);
    const { d, panel, ask } = await essayThenSignIn(out);
    await ask.getByRole("button", { name: "Don't add" }).click();
    await expect(ask).toContainText("Not added.");
    await d.bringToFront();
    await typeIn(d, D_HEARD, HEARD);
    await d.waitForTimeout(2500);
    await d.close({ runBeforeUnload: true });
    await panel.waitForTimeout(4000);
    await expect.poll(() => appAnswer("@how_heard"), { timeout: 10000 }).toBe(HEARD);
    await panel.waitForTimeout(1500);
    expect(anyAppAnswerIs(WHY)).toBe(false);
    expect(await queued(out)).toEqual([]);
  } finally {
    await out.close();
  }
});

test("A3: a LinkedIn Fill put in from this browser, changed by hand signed out, goes to the profile on Add (not to My answers)", async () => {
  test.setTimeout(120_000);
  const NEW = "https://www.linkedin.com/in/tester-wren-079";
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    await serveBoth(out);
    const d = await open(out, DISCORD);
    await typeIn(d, D_LINKEDIN, LINKEDIN);
    await expect.poll(() => queued(out), { timeout: 10000 }).toEqual([`-:profile:linkedin_url=${LINKEDIN}`]);
    const dd = await open(out, DATADOG);
    const panel = await panelFor(out, dd);
    await panel.getByRole("button", { name: "Fill", exact: true }).click();
    await expect(dd.locator(DD_LINKEDIN)).toHaveValue(LINKEDIN, { timeout: 15000 });
    await expect(panel.getByTestId("signed-out-note")).toBeVisible({ timeout: 30000 }); // the press is over
    await dd.bringToFront();
    await dd.locator(DD_LINKEDIN).click();
    await dd.keyboard.press("Control+A");
    await dd.keyboard.type(NEW);
    await dd.keyboard.press("Tab");
    await expect.poll(() => queued(out), { timeout: 10000 }).toEqual([`-:profile:linkedin_url=${NEW}`]);
    await signInOnPanel(panel);
    const ask = panel.getByTestId("signed-out-answers");
    await expect(ask).toContainText("1 answer was given", { timeout: 15000 });
    await expect(ask).toContainText(NEW);
    await expect(ask).toContainText("Goes to your profile");
    await ask.getByRole("button", { name: "Add", exact: true }).click();
    await expect.poll(() => api.state.profile.linkedin_url, { timeout: 8000 }).toBe(NEW);
    expect(api.state.answers.some((x) => /linkedin/.test(x.question_key))).toBe(false);
  } finally {
    await out.close();
  }
});

// ---- Review of #222 ---------------------------------------------------------

/** A learning moment on the page now (the same one a sign-in asks every open page for). */
const learnNow = async (out, p) => {
  const tabId = await out.tabIdOf(p);
  await p.waitForTimeout(600); // a moment apart from the last one
  await out.worker.evaluate((tabId) => chrome.scripting.executeScript({ target: { tabId }, func: () => globalThis.__jecAutofill?.noticeNow?.() ?? null }), tabId);
};

test("review 1: signed out, an answer emptied and typed again is kept again (a box's mark ends when it changes)", async () => {
  test.setTimeout(90_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    await serveBoth(out);
    const d = await open(out, DISCORD);
    await typeIn(d, D_HEARD, HEARD);
    await typeIn(d, D_LINKEDIN, LINKEDIN);
    await expect.poll(() => queued(out), { timeout: 10000 }).toEqual(expect.arrayContaining([`-:@how_heard=${HEARD}`, `-:profile:linkedin_url=${LINKEDIN}`]));
    for (const sel of [D_HEARD, D_LINKEDIN]) {
      await d.locator(sel).click();
      await d.keyboard.press("Control+A");
      await d.keyboard.press("Backspace");
      await d.keyboard.press("Tab");
    }
    await expect.poll(() => queued(out), { timeout: 10000 }).toEqual([]);
    await typeIn(d, D_HEARD, HEARD);
    await typeIn(d, D_LINKEDIN, LINKEDIN);
    await expect.poll(() => queued(out), { timeout: 10000 }).toEqual(expect.arrayContaining([`-:@how_heard=${HEARD}`, `-:profile:linkedin_url=${LINKEDIN}`]));
  } finally {
    await out.close();
  }
});

test("review 1: signed in after Add, changed and changed back: the account ends with what the box says", async () => {
  test.setTimeout(120_000);
  const OTHER = "A friend (QA test 079)";
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    await serveBoth(out);
    const d = await open(out, DISCORD);
    await typeIn(d, D_HEARD, HEARD);
    await expect.poll(() => queued(out), { timeout: 10000 }).toEqual([`-:@how_heard=${HEARD}`]);
    const panel = await panelFor(out, d);
    await signInOnPanel(panel);
    const ask = panel.getByTestId("signed-out-answers");
    await ask.getByRole("button", { name: "Add", exact: true }).click();
    await expect.poll(() => appAnswer("@how_heard"), { timeout: 10000 }).toBe(HEARD);
    await d.bringToFront();
    await d.locator(D_HEARD).fill("");
    await typeIn(d, D_HEARD, OTHER);
    await learnNow(out, d);
    await expect.poll(() => appAnswer("@how_heard"), { timeout: 10000 }).toBe(OTHER);
    await d.locator(D_HEARD).fill("");
    await typeIn(d, D_HEARD, HEARD);
    await learnNow(out, d);
    await expect.poll(() => appAnswer("@how_heard"), { timeout: 10000 }).toBe(HEARD);
  } finally {
    await out.close();
  }
});

test("review note 1: a LinkedIn changed by hand signed out, then emptied, is taken back (never added to the profile)", async () => {
  test.setTimeout(120_000);
  const NEW = "https://www.linkedin.com/in/tester-wren-079";
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    await serveBoth(out);
    const d = await open(out, DISCORD);
    await typeIn(d, D_LINKEDIN, LINKEDIN);
    await expect.poll(() => queued(out), { timeout: 10000 }).toEqual([`-:profile:linkedin_url=${LINKEDIN}`]);
    const dd = await open(out, DATADOG);
    const panel = await panelFor(out, dd);
    await panel.getByRole("button", { name: "Fill", exact: true }).click();
    await expect(panel.getByTestId("signed-out-note")).toBeVisible({ timeout: 30000 });
    await dd.bringToFront();
    await dd.locator(DD_LINKEDIN).click();
    await dd.keyboard.press("Control+A");
    await dd.keyboard.type(NEW);
    await dd.keyboard.press("Tab");
    await expect.poll(() => queued(out), { timeout: 10000 }).toEqual([`-:profile:linkedin_url=${NEW}`]);
    await dd.locator(DD_LINKEDIN).click();
    await dd.keyboard.press("Control+A");
    await dd.keyboard.press("Backspace");
    await dd.keyboard.press("Tab");
    await expect.poll(() => queued(out), { timeout: 10000 }).toEqual([]);
  } finally {
    await out.close();
  }
});
