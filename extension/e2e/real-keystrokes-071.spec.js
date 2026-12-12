// 071 B, "Real keystrokes", in real Chromium with the lab's own scripts
// running: boxes that keep ONLY a person's real input (event.isTrusted) —
// Workday's month / year boxes as a tester met them on a real Workday, a list
// that opens only for a person's click, a text box that keeps only real keys.
//
// "See it fail first": the same pages are filled by the build on main (0.68.0,
// built from git) and stay empty there; this build, with Chrome's optional
// "debugger" permission granted, fills them with Chrome's own keys and clicks
// and checks them. The "debugger" permission is a required one (0.78.1); the
// allowed runs start with the user's yes already given (launch.js `typingOn`).
// Without it, nothing is typed and the panel offers "Allow typing".
// Invented applicant and companies only.
import { test, expect } from "@playwright/test";
import { startFakeApi, PERSON } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { buildLegacy, launchExtension } from "./support/launch.js";

/** main before 071 B: Job Catcher 0.68.0 (PR #203). */
const MAIN = "cf8167d8";
const P = PERSON.profile;
// The invented résumé the Workday step is filled from (as in autofill-sections.spec.js).
const HISTORY = {
  work: [
    { title: "Platform Engineer (Cloud & Tooling)", company: "Brightfold Labs", location: "Harborview, OR", start_month: 3, start_year: 2023, end_month: null, end_year: null, current: true, description: "Built CI/CD pipelines." },
    { title: "Support Analyst", company: "Quillstone", location: "Salem, OR", start_month: 1, start_year: 2020, end_month: 2, end_year: 2023, current: false, description: "Helped 200 users." },
  ],
  education: [{ school: "Harborview Community College", degree: "Associate", field_of_study: "Computer Science", start_year: 2017, end_year: 2019 }],
  skills: [],
  certifications: [],
  websites: [],
};

let api;
let lab;

test.beforeAll(async () => {
  api = await startFakeApi();
  lab = await startLabServer();
});

test.afterAll(async () => {
  await lab?.close();
  await api?.close();
});

function fresh(ext) {
  api.reset();
  api.clearCalls();
  api.state.answers = [];
  api.state.taught = [];
  api.state.fillRecords = [];
  api.state.history = HISTORY;
  api.state.promoted = true;
  api.state.bundleVersion++;
  return Promise.all([ext.seedSignedIn(), ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill", "je_fill_records", "je_typing_not_now", "je_typing_off"]))]);
}

/** One press on each page; what the pages took. */
async function fillBoth(ext) {
  await fresh(ext);
  await ext.worker.evaluate(() => chrome.storage.sync.set({ je_super: false })); // one press per page
  const plain = await ext.context.newPage();
  await plain.goto(lab.url("/lab/real-keystrokes-071.html"));
  const r1 = await ext.autofill(plain);
  const workday = await ext.context.newPage();
  await workday.goto(lab.url("/lab/workday-sections.html?trusted"));
  const r2 = await ext.autofill(workday);
  await workday.waitForTimeout(800);
  return {
    plain,
    workday,
    presses: [r1, r2],
    plainData: await plain.evaluate(() => window.__formData()),
    workdayData: await workday.evaluate(() => window.__formData()),
    degree: await workday.locator("#e1-degree").innerText(),
  };
}

test.describe("on main (0.68.0): script-made input only", () => {
  let ext;
  test.beforeAll(async () => {
    test.setTimeout(180_000); // the first run builds main from git
    ext = await launchExtension({ apiUrl: api.url, from: buildLegacy(MAIN) });
  });
  test.afterAll(async () => ext?.close());

  test("the boxes that keep only real input stay empty: Workday's dates, the list, the postal code", async () => {
    test.setTimeout(90_000);
    const r = await fillBoth(ext);
    expect(r.presses.every((p) => p.ok)).toBe(true);
    // The control box takes a script's value: the fill did run.
    await expect(r.plain.locator("#first")).toHaveValue(P.first_name);
    expect(r.plainData.zip).toBeUndefined();
    expect(r.plainData.country).toBeUndefined();
    await expect(r.plain.locator("#zip")).toHaveValue("");
    expect(r.workdayData["w1-from-m"]).toBeUndefined();
    expect(r.workdayData["w1-from-y"]).toBeUndefined();
    expect(r.degree).toBe("Select One");
    // The rest of the Workday step still went in the usual way.
    await expect(r.workday.locator("#w1-company")).toHaveValue("Brightfold Labs");
    await r.plain.close();
    await r.workday.close();
  });
});

test.describe("0.69.0 with Chrome's own typing allowed", () => {
  let ext;
  test.beforeAll(async () => {
    ext = await launchExtension({ apiUrl: api.url, typingOn: true });
  });
  test.afterAll(async () => ext?.close());

  test("typed and clicked with Chrome's own input, then checked; the record says 'trusted'; detached after the press", async () => {
    test.setTimeout(90_000);
    const r = await fillBoth(ext);
    expect(r.presses.every((p) => p.ok)).toBe(true);

    // The text box that keeps only real keys, and the list that opens only for a real click.
    await expect(r.plain.locator("#zip")).toHaveValue(P.postal_code);
    expect(r.plainData.zip).toBe(P.postal_code);
    expect(r.plainData.country).toBe("United States");
    await expect(r.plain.locator("#country")).toHaveText("United States");
    await expect(r.plain.locator("#first")).toHaveValue(P.first_name);

    // Workday's From / To month and year parts, as the tester typed them by hand.
    expect(r.workdayData["w1-from-m"]).toBe("03");
    expect(r.workdayData["w1-from-y"]).toBe("2023");
    expect(r.workdayData["w2-to-m"]).toBe("02");
    expect(r.workdayData["w2-to-y"]).toBe("2023");
    expect(r.workdayData["e1-to-y"]).toBe("2019");
    expect(r.degree).toBe("Associate's Degree");
    // Never two lists open, none left open.
    expect(await r.workday.evaluate(() => window.__maxOpen())).toBe(1);
    expect(await r.workday.evaluate(() => window.__openNow())).toBe(0);

    // Chrome's debugger is gone once the press is done (its bar with it).
    const attached = await ext.worker.evaluate(async () => (await chrome.debugger.getTargets()).filter((t) => t.attached && t.extensionId === chrome.runtime.id).length);
    expect(attached).toBe(0);

    // Typed by Job Catcher, never taken for the user's own edits (Undo still works).
    const tabId = await ext.tabIdOf(r.plain);
    const s = await ext.bg({ type: "getFillSession", tabId });
    const entries = Object.values(s.frames || {}).flatMap((f) => f.entries || []);
    expect(entries.map((e) => e.label)).toEqual(expect.arrayContaining(["Postal code", "Country"]));

    // The fill record, sent as the step is left: the rung, a fixed word, never a value.
    await r.plain.locator("#next").click();
    await r.plain.close();
    await expect.poll(() => api.state.fillRecords.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
    const boxes = api.state.fillRecords.flatMap((x) => x.boxes || []);
    expect(boxes.filter((b) => b.method === "trusted").length).toBeGreaterThanOrEqual(2);
    expect(boxes.find((b) => b.meaning === "first_name")).toMatchObject({ outcome: "verified", method: "set" });
    const sent = JSON.stringify(api.calls("/v1/extension/fill-records").map((c) => c.body));
    for (const secret of [P.postal_code, P.first_name, "Tidewater"]) expect(sent.includes(secret), `a fill record must never hold "${secret}"`).toBe(false);
    await r.workday.close();
  });

  test("a box the user is in when they press is never typed into", async () => {
    test.setTimeout(60_000);
    await fresh(ext);
    const page = await ext.context.newPage();
    await page.goto(lab.url("/lab/real-keystrokes-071.html"));
    await page.locator("#zip").focus();
    await ext.autofill(page);
    await page.waitForTimeout(500);
    expect((await page.evaluate(() => window.__formData())).zip).toBeUndefined();
    // The list beside it is still filled.
    await expect(page.locator("#country")).toHaveText("United States");
    await page.close();
  });

  test("turned off in Settings: nothing typed, no card", async () => {
    test.setTimeout(60_000);
    await fresh(ext);
    await ext.worker.evaluate(() => chrome.storage.local.set({ je_typing_off: true }));
    const page = await ext.context.newPage();
    await page.goto(lab.url("/lab/real-keystrokes-071.html"));
    await ext.autofill(page);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.__formData())).toEqual({ first: P.first_name });
    const state = await ext.bg({ type: "getTypingState", tabId: await ext.tabIdOf(page) });
    expect(state).toMatchObject({ state: "off", need: 0 });
    await page.close();
  });
});

test.describe("0.69.0 with Chrome's own typing allowed: never a real Enter", () => {
  let ext;
  test.beforeAll(async () => {
    ext = await launchExtension({ apiUrl: api.url, typingOn: true });
  });
  test.afterAll(async () => ext?.close());

  test("an answer with a line break goes into a one-line box with a space: the form is never sent", async () => {
    test.setTimeout(60_000);
    await fresh(ext);
    api.state.answers = [{ question_key: "which shift do you prefer", question_text: "Which shift do you prefer?", answer: "Mornings\nweekends too" }];
    api.state.bundleVersion++;
    const sent = lab.submissions.length;
    const page = await ext.context.newPage();
    await page.goto(lab.url("/lab/real-keystrokes-071.html"));
    await ext.autofill(page);
    await page.waitForTimeout(800);
    expect(page.url()).toContain("/lab/real-keystrokes-071.html");
    expect(lab.submissions.length).toBe(sent);
    await expect(page.locator("#shift")).toHaveValue("Mornings weekends too");
    await page.close();
  });
});

test.describe("0.69.0 before it's allowed", () => {
  let ext;
  test.beforeAll(async () => {
    ext = await launchExtension({ apiUrl: api.url });
  });
  test.afterAll(async () => ext?.close());

  test("nothing typed; the panel asks once with Allow typing / Not now, and Not now is quiet for a week", async () => {
    test.setTimeout(60_000);
    await fresh(ext);
    const page = await ext.context.newPage();
    await page.goto(lab.url("/lab/real-keystrokes-071.html"));
    const res = await ext.autofill(page);
    expect(res.ok).toBe(true);
    expect(await page.evaluate(() => window.__formData())).toEqual({ first: P.first_name });
    // Never attached before the user says yes.
    expect(await ext.worker.evaluate(async () => (await chrome.debugger.getTargets()).filter((t) => t.attached && t.extensionId === chrome.runtime.id).length)).toBe(0);

    const tabId = await ext.tabIdOf(page);
    expect(await ext.bg({ type: "getTypingState", tabId })).toMatchObject({ state: "ask", need: 2 });
    const panel = await ext.context.newPage();
    await panel.setViewportSize({ width: 380, height: 760 });
    await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${tabId}`);
    const card = panel.getByTestId("typing-card");
    await expect(card).toContainText("2 boxes need Job Catcher to type like you.");
    await expect(card).toContainText("debugging this browser");
    await expect(card.getByRole("button", { name: "Allow typing" })).toBeVisible();
    await card.getByRole("button", { name: "Not now" }).click();
    await expect(card).toHaveCount(0);
    const until = await ext.worker.evaluate(async () => (await chrome.storage.local.get("je_typing_not_now")).je_typing_not_now);
    expect(until - Date.now()).toBeGreaterThan(6.9 * 24 * 3600_000);
    // Retyping isn't possible before the yes: the background refuses.
    expect(await ext.bg({ type: "typeLikeYou", tabId })).toMatchObject({ ok: false });
    await panel.close();
    await page.close();
  });
  test("Allow typing in the panel, with the manifest as shipped: the boxes are typed (0.78.1)", async () => {
    // 0.78.0 listed "debugger" as optional, which Chrome drops at load: the
    // press always said "Chrome didn't allow it" and nothing was typed.
    test.setTimeout(90_000);
    await fresh(ext);
    const page = await ext.context.newPage();
    await page.goto(lab.url("/lab/real-keystrokes-071.html"));
    expect((await ext.autofill(page)).ok).toBe(true);
    const tabId = await ext.tabIdOf(page);
    const panel = await ext.context.newPage();
    await panel.setViewportSize({ width: 380, height: 760 });
    await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${tabId}`);
    const card = panel.getByTestId("typing-card");
    await card.getByRole("button", { name: "Allow typing" }).click();
    // The real side panel sits beside the page; here it's a tab in front of it.
    await page.bringToFront();
    await expect(card).toHaveCount(0, { timeout: 30_000 });
    await expect(page.locator("#zip")).toHaveValue(P.postal_code);
    await expect(page.locator("#country")).toHaveText("United States");
    expect(await ext.bg({ type: "getTypingState", tabId })).toMatchObject({ state: "granted" });
    await panel.close();
    await page.close();
  });
  test("Allow typing never types into a box the user clicked into after the fill", async () => {
    test.setTimeout(60_000);
    await fresh(ext);
    await ext.worker.evaluate(() => chrome.storage.local.remove("je_typing_on"));
    const page = await ext.context.newPage();
    await page.goto(lab.url("/lab/real-keystrokes-071.html"));
    expect((await ext.autofill(page)).ok).toBe(true);
    await page.locator("#zip").click();
    const tabId = await ext.tabIdOf(page);
    expect(await ext.bg({ type: "setTyping", on: true })).toMatchObject({ ok: true, state: "granted" });
    await page.bringToFront();
    await ext.bg({ type: "typeLikeYou", tabId });
    expect((await page.evaluate(() => window.__formData())).zip).toBeUndefined();
    await expect(page.locator("#country")).toHaveText("United States");
    await page.close();
  });
  test("Allow typing never types into a box the user tabbed into after the fill", async () => {
    test.setTimeout(60_000);
    await fresh(ext);
    await ext.worker.evaluate(() => chrome.storage.local.remove("je_typing_on"));
    const page = await ext.context.newPage();
    await page.goto(lab.url("/lab/real-keystrokes-071.html"));
    expect((await ext.autofill(page)).ok).toBe(true);
    // Keyboard only: into the box before the zip, then Tab onto the zip.
    await page.locator("#first").focus();
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("zip");
    const tabId = await ext.tabIdOf(page);
    await ext.bg({ type: "setTyping", on: true });
    await page.bringToFront();
    await ext.bg({ type: "typeLikeYou", tabId });
    expect((await page.evaluate(() => window.__formData())).zip).toBeUndefined();
    await page.close();
  });
});
