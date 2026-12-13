// 080 B: the signed-out → sign-in path the 0.79.0 tester took (Grok,
// 2026-12-12), on the real Discord and Datadog Greenhouse recordings
// (test/real-private, git-ignored: skipped when missing), replayed at their
// real addresses; the shipped manifest; the panel's own buttons.
import { test, expect } from "@playwright/test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { PRIVATE_DIR, servePage } from "./support/real-pages.js";

const fileOf = (prefix) => (existsSync(PRIVATE_DIR) ? readdirSync(PRIVATE_DIR).find((f) => f.startsWith(prefix) && f.endsWith(".json")) : null);
const DISCORD_FILE = fileOf("1213-025944");
const DATADOG_FILE = fileOf("1213-025634");
const HAVE = !!DISCORD_FILE && !!DATADOG_FILE;

/** A recording's top frame, at the address the tester had open; what was typed in it when saved is cleared. */
function recorded(file, url) {
  if (!HAVE) return null;
  const body = JSON.parse(readFileSync(join(PRIVATE_DIR, file), "utf8"));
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
const DD_LINKEDIN = "#question_59674544";
const LINKEDIN = "https://www.linkedin.com/in/wren-tester-qa079";
const HEARD = "Discord careers page (QA test 079)";

test.skip(!HAVE, "needs the tester's 0.79.0 Greenhouse recordings in test/real-private");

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

async function panelFor(out, tabPage) {
  const p = await out.context.newPage();
  await p.setViewportSize({ width: 380, height: 1400 });
  await p.goto(`chrome-extension://${out.extensionId}/dist/panel/index.html?tab=${await out.tabIdOf(tabPage)}`);
  return p;
}

async function open(out, real) {
  const p = await out.context.newPage();
  await p.goto(real.url, { waitUntil: "domcontentloaded" });
  await expect.poll(async () => !!(await out.fillState(p))?.form, { timeout: 15000 }).toBe(true);
  return p;
}

async function typeIn(p, sel, text) {
  await p.locator(sel).click();
  await p.keyboard.type(text);
  await p.keyboard.press("Tab");
}

const serveBoth = (out) => servePage(out.context, { frames: [...DISCORD.frames, ...DATADOG.frames] }, api.url);

async function signInOnPanel(panel) {
  await panel.getByRole("button", { name: /sign in with a password/i }).click();
  await panel.getByLabel(/email/i).fill("wren@example.com");
  await panel.getByLabel(/password/i).fill("pw");
  await panel.getByRole("button", { name: /^sign in$/i }).click();
}

/** Discord's two answers typed signed out, then Datadog open with the panel beside it, Fill pressed. */
async function discordThenDatadog(out) {
  await serveBoth(out);
  const d = await open(out, DISCORD);
  await typeIn(d, D_LINKEDIN, LINKEDIN);
  await typeIn(d, D_HEARD, HEARD);
  await d.waitForTimeout(4000);
  const dd = await open(out, DATADOG);
  const panel = await panelFor(out, dd);
  await expect(panel.getByText("Signed out: answers you type are kept on this browser.")).toBeVisible({ timeout: 10000 });
  await panel.getByRole("button", { name: "Fill", exact: true }).click();
  await expect(dd.locator(DD_LINKEDIN)).toHaveValue(LINKEDIN, { timeout: 15000 });
  return { d, dd, panel };
}

test("B3: signed out, the kept 'How did you hear' answer left out on Datadog is said, with why", async () => {
  test.setTimeout(120_000);
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    const { panel } = await discordThenDatadog(out);
    const note = panel.getByTestId("signed-out-note");
    await expect(note).toContainText("Filled 1 box.", { timeout: 15000 });
    const left = panel.getByTestId("signed-out-left");
    await expect(left).toContainText("How did you hear about this opportunity?", { timeout: 10000 });
    // Another job's source is never used here (079 C7), and the panel says so.
    await expect(left).toContainText(`You said “${HEARD}” before. Where you found this job isn't known here, so it isn't used.`);
  } finally {
    await out.close();
  }
});

test("B2: just signed in beside Datadog with Smart boost ON in the app: never 'Turn on Smart boost'", async () => {
  test.setTimeout(120_000);
  api.state.smartBoost = true;
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    const { panel } = await discordThenDatadog(out);
    // The account's settings haven't come yet (a waking server): as the
    // tester's console showed, no "je_autofill" on this browser.
    api.override("/v1/autofill/bundle", { status: 503, body: { detail: "waking up" } });
    await signInOnPanel(panel);
    const ask = panel.getByTestId("signed-out-answers");
    await expect(ask).toBeVisible({ timeout: 15000 });
    await ask.getByRole("button", { name: "Add", exact: true }).click();
    await expect(ask).toContainText("Added to your account.");
    expect(await out.worker.evaluate(async () => (await chrome.storage.local.get("je_autofill")).je_autofill?.smart_boost)).toBeUndefined();
    // The cards for Datadog's open questions, as the tester saw them.
    await expect(panel.getByTestId("quick-cards").or(panel.getByText("Need you")).first()).toBeVisible({ timeout: 15000 });
    await panel.waitForTimeout(4000);
    await expect(panel.getByTestId("quick-boost-off")).toHaveCount(0);
  } finally {
    await out.close();
  }
});

test("B2: with Smart boost really OFF in the app, the nudge still shows", async () => {
  test.setTimeout(120_000);
  api.state.smartBoost = false;
  const out = await launchExtension({ apiUrl: api.url, signedIn: false });
  try {
    const { panel } = await discordThenDatadog(out);
    await signInOnPanel(panel);
    const ask = panel.getByTestId("signed-out-answers");
    await expect(ask).toBeVisible({ timeout: 15000 });
    await ask.getByRole("button", { name: "Add", exact: true }).click();
    await expect(ask).toContainText("Added to your account.");
    await expect(panel.getByTestId("quick-boost-off")).toBeVisible({ timeout: 20000 });
  } finally {
    await out.close();
  }
});
