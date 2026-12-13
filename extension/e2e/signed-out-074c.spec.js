// 074 C: learning while signed out. A new user with only Job Catcher, not
// signed in: what they type on an application is kept on this browser a
// moment after they finish a box (no Next, no leaving the page: a
// force-closed Chrome keeps it), fills the next application, and on sign-in
// one card names each answer and asks once whether to add them to the
// account. The panel signed out still has Fill. Real Greenhouse pages
// (test/real, structure real, text invented) at a Greenhouse address; the
// fake server; an invented applicant.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { PUBLIC_DIR, servePage } from "./support/real-pages.js";

const page = (file, url) => ({ url, frames: [{ url, html: readFileSync(join(PUBLIC_DIR, file), "utf8") }] });
// App A: LinkedIn, Website, How did you hear (like Grok's Discord). App B: LinkedIn, Website (like Datadog's embed).
const APP_A = page("greenhouse-c1-3.html", "https://job-boards.greenhouse.io/brightloop/jobs/4000000301");
const APP_B = page("greenhouse-c2-2.html", "https://job-boards.greenhouse.io/fernhillmedia/jobs/4000000302");
const LINKEDIN = "https://www.linkedin.example/in/alex-rivera-jc077";
const SITE = "https://alexrivera-qa.example.com";
const HEARD = "Job board (QA test)";
const A_LINKEDIN = "#question_68870544";
const A_SITE = "#question_68870545";
const A_HEARD = "#question_68870547";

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
  // A new account: nothing in the profile's links yet.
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
  await expect.poll(async () => !!(await out.fillState(p))?.form, { timeout: 10000 }).toBe(true);
  return p;
}

test("signed out: typed answers are kept a moment after each box is finished (no Next, no leaving), survive a restart, and fill the next application from the panel's Fill", async () => {
  test.setTimeout(90_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  // Both pages served by one route (a second route would refuse the first's).
  const undo = await servePage(out.context, { frames: [...APP_A.frames, ...APP_B.frames] }, api.url);
  try {
    const a = await open(out, APP_A);
    await a.locator(A_LINKEDIN).click();
    await a.keyboard.type(LINKEDIN);
    await a.locator(A_SITE).click(); // the LinkedIn box is finished
    await a.keyboard.type(SITE);
    await a.locator(A_HEARD).click();
    await a.keyboard.type(HEARD);
    await a.mouse.click(5, 5); // left the box (a box still being typed in is never kept)
    // Kept on this browser while the page is still open: nothing pressed, nothing left.
    await expect.poll(() => queued(out), { timeout: 10000 }).toEqual(expect.arrayContaining([`-:profile:linkedin_url=${LINKEDIN}`, `-:profile:portfolio_url=${SITE}`, `-:@how_heard=${HEARD}`]));
    // Never a half-typed value along the way.
    expect((await queued(out)).filter((e) => e.includes("linkedin_url"))).toHaveLength(1);

    // Chrome force-closed: no pagehide ever comes. (The worker starts again; storage stays.)
    await out.reload();
    await expect.poll(() => out.worker.evaluate(() => 1).catch(() => 0)).toBe(1);

    // Another company's application, still signed out: the panel has Fill.
    const b = await open(out, APP_B);
    const panel = await panelFor(out, b);
    await expect(panel.getByText("Signed out: answers you type are kept on this browser.")).toBeVisible({ timeout: 8000 });
    await expect(panel.getByRole("button", { name: "Connect to Job Enhancer" })).toBeVisible();
    // Needs an account: shown off, with why (081 B).
    await expect(panel.getByRole("button", { name: /Save this page/ })).toBeDisabled();
    await expect(panel.getByText("Sign in to save this page for testing.")).toBeVisible();
    await panel.getByRole("button", { name: "Fill", exact: true }).click();
    await expect(b.locator("#question_70137789")).toHaveValue(LINKEDIN, { timeout: 15000 });
    await expect(b.locator("#question_70137790")).toHaveValue(SITE);
    // Nothing reached any account.
    expect(api.calls("/v1/users/me/custom-answers").filter((c) => c.method === "PUT")).toEqual([]);
    expect(api.calls("/v1/users/me/application-profile").filter((c) => c.method === "PUT")).toEqual([]);
    await Promise.all([a.close(), b.close(), panel.close()]);
  } finally {
    await undo();
    await out.close();
  }
});

test("signing in while still on the page: what was just typed is kept first, the card names each answer, and Add puts them in the account", async () => {
  test.setTimeout(90_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  const undo = await servePage(out.context, APP_A, api.url);
  try {
    const a = await open(out, APP_A);
    await a.locator(A_HEARD).click();
    await a.keyboard.type(HEARD);
    await a.locator(A_LINKEDIN).click();
    await a.keyboard.type(LINKEDIN); // still typing in it: never blurred, never idle
    // Signed in from the panel right away, without leaving the page.
    const panel = await panelFor(out, a);
    expect(await out.bg({ type: "login", email: "wren@example.com", password: "pw" })).toMatchObject({ ok: true });
    await panel.reload();
    const ask = panel.getByTestId("signed-out-answers");
    await expect(ask).toContainText("2 answers were given on this browser while signed out", { timeout: 10000 });
    await expect(ask).toContainText(`LinkedIn Profile: ${LINKEDIN}`);
    await expect(ask).toContainText(`How did you hear about this job?: ${HEARD}`);
    // Nothing added by itself.
    expect(api.state.profile.linkedin_url).toBeNull();
    await ask.getByRole("button", { name: "Add", exact: true }).click();
    await expect(ask).toContainText("Added to your account.");
    // Really in the account: the profile's LinkedIn, and the answer in My answers.
    await expect.poll(() => api.state.profile.linkedin_url, { timeout: 8000 }).toBe(LINKEDIN);
    await expect.poll(() => api.state.answers.find((x) => x.question_key === "@how_heard")?.answer).toBe(HEARD);
    const puts = api.calls("/v1/users/me/application-profile").filter((c) => c.method === "PUT");
    expect(puts.map((c) => c.body)).toEqual([{ linkedin_url: LINKEDIN }]);
    // Never a profile key sent as an answer.
    expect(api.state.answers.some((x) => x.question_key.startsWith("profile:"))).toBe(false);
    await expect.poll(() => queued(out)).toEqual([]);
    await Promise.all([a.close(), panel.close()]);
  } finally {
    await undo();
    await out.close();
  }
});

test("signed in: a pause never saves (no half-typed answers, no double save) — leaving the page saves once, as before", async () => {
  test.setTimeout(60_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: true });
  const undo = await servePage(out.context, APP_A, api.url);
  try {
    const a = await open(out, APP_A);
    await a.locator(A_HEARD).click();
    await a.keyboard.type(HEARD);
    await a.locator(A_LINKEDIN).click(); // the box is finished; then a long pause
    await a.waitForTimeout(3500);
    const puts = () => api.calls("/v1/users/me/custom-answers").filter((c) => c.method === "PUT");
    expect(puts()).toEqual([]);
    expect(await queued(out)).toEqual([]);
    await a.close(); // leaving: learned as before
    await expect.poll(() => api.state.answers.find((x) => x.question_key === "@how_heard")?.answer, { timeout: 8000 }).toBe(HEARD);
    expect(puts()).toHaveLength(1);
  } finally {
    await undo();
    await out.close();
  }
});

// ---- Review of #216 ---------------------------------------------------------

test("review 1: signed in with no copy held yet, a hand-typed profile value never replaces the profile without a tap", async () => {
  test.setTimeout(60_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: true });
  const undo = await servePage(out.context, APP_A, api.url);
  try {
    api.state.profile.linkedin_url = "https://www.linkedin.example/in/kept";
    // The copy can't be read yet (just signed in, the app slow): none held.
    api.override("/v1/autofill/bundle", { status: 500 });
    await out.worker.evaluate(() => chrome.storage.local.remove("je_autofill"));
    const a = await open(out, APP_A);
    const tabId = await out.tabIdOf(a);
    await a.locator(A_LINKEDIN).click();
    await a.keyboard.type(LINKEDIN);
    await a.locator(A_SITE).click();
    await a.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
    // Offered for a tap instead.
    await expect.poll(async () => (await out.bg({ type: "getFillSession", tabId }))?.pending?.profile?.linkedin_url, { timeout: 8000 }).toBe(LINKEDIN);
    expect(api.calls("/v1/users/me/application-profile").filter((c) => c.method === "PUT")).toEqual([]);
    expect(api.state.profile.linkedin_url).toBe("https://www.linkedin.example/in/kept");
    await a.close();
  } finally {
    await undo();
    await out.close();
  }
});

test("review 2: an answer noticed before the sign-in but arriving after it waits for Add (never saved by itself)", async () => {
  test.setTimeout(60_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  const undo = await servePage(out.context, APP_A, api.url);
  try {
    const a = await open(out, APP_A);
    const tabId = await out.tabIdOf(a);
    const before = Date.now() - 1000;
    expect(await out.bg({ type: "login", email: "wren@example.com", password: "pw" })).toMatchObject({ ok: true });
    // The page's send, made before the sign-in, lands now.
    await out.worker.evaluate(
      ({ tabId, at, heard }) =>
        chrome.scripting.executeScript({
          target: { tabId },
          args: [at, heard],
          func: (at, heard) => chrome.runtime.sendMessage({ type: "answersNoticed", answers: [{ question_key: "@how_heard", question_text: "How did you hear about this job?", answer: heard }], site: location.host, at }),
        }),
      { tabId, at: before, heard: HEARD },
    );
    await expect.poll(() => queued(out), { timeout: 8000 }).toEqual([`-:@how_heard=${HEARD}`]);
    expect(api.state.answers).toEqual([]);
    await a.close();
  } finally {
    await undo();
    await out.close();
  }
});

test("review 3: Add fills only the profile's empty fields; a different value waits for its own tap", async () => {
  test.setTimeout(60_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  const undo = await servePage(out.context, APP_A, api.url);
  try {
    api.state.profile.linkedin_url = "https://www.linkedin.example/in/kept";
    const a = await open(out, APP_A);
    await a.locator(A_LINKEDIN).click();
    await a.keyboard.type(LINKEDIN);
    await a.locator(A_SITE).click();
    await a.keyboard.type(SITE);
    await a.locator(A_HEARD).click();
    await expect.poll(() => queued(out), { timeout: 10000 }).toEqual(expect.arrayContaining([`-:profile:linkedin_url=${LINKEDIN}`, `-:profile:portfolio_url=${SITE}`]));
    expect(await out.bg({ type: "login", email: "wren@example.com", password: "pw" })).toMatchObject({ ok: true });
    const panel = await panelFor(out, a);
    const ask = panel.getByTestId("signed-out-answers");
    await ask.getByRole("button", { name: "Add", exact: true }).click();
    await expect.poll(() => api.state.profile.portfolio_url, { timeout: 8000 }).toBe(SITE);
    expect(api.calls("/v1/users/me/application-profile").filter((c) => c.method === "PUT").map((c) => c.body)).toEqual([{ portfolio_url: SITE }]);
    expect(api.state.profile.linkedin_url).toBe("https://www.linkedin.example/in/kept");
    const tabId = await out.tabIdOf(a);
    await expect.poll(async () => (await out.bg({ type: "getFillSession", tabId }))?.pending?.profile?.linkedin_url).toBe(LINKEDIN);
    await Promise.all([a.close(), panel.close()]);
  } finally {
    await undo();
    await out.close();
  }
});

test("review 4: a pause while still in the box keeps nothing; a box finished is kept; a box emptied is taken back", async () => {
  test.setTimeout(60_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  const undo = await servePage(out.context, APP_A, api.url);
  try {
    const a = await open(out, APP_A);
    await a.locator(A_HEARD).click();
    await a.keyboard.type("Job bo"); // a pause mid-word, still in the box
    await a.waitForTimeout(3500);
    expect(await queued(out)).toEqual([]);
    await a.keyboard.type("ard");
    await a.locator(A_LINKEDIN).click(); // finished
    await expect.poll(() => queued(out), { timeout: 8000 }).toEqual(["-:@how_heard=Job board"]);
    await a.locator(A_HEARD).fill("");
    await a.locator(A_LINKEDIN).click();
    await expect.poll(() => queued(out), { timeout: 8000 }).toEqual([]);
    await a.close();
  } finally {
    await undo();
    await out.close();
  }
});

test("re-check 2: a box emptied is taken back also when its answer is kept for this company only", async () => {
  test.setTimeout(60_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  const undo = await servePage(out.context, APP_A, api.url);
  try {
    const a = await open(out, APP_A);
    await a.locator("#question_68870548").click();
    await a.keyboard.type("90,000 per year");
    await a.mouse.click(5, 5);
    // Kept for this company only (a pay question): "<site>|question".
    await expect.poll(async () => (await queued(out)).some((e) => /\|what is your desired salary/.test(e)), { timeout: 8000 }).toBe(true);
    await a.locator("#question_68870548").fill("");
    await a.mouse.click(5, 5);
    await expect.poll(() => queued(out), { timeout: 8000 }).toEqual([]);
    await a.close();
  } finally {
    await undo();
    await out.close();
  }
});
