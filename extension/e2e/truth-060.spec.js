// Spec 060 C, "Truth": Filled means filled, every fill is measured (never
// the values), and an out-of-date Job Catcher always says so.
//
// The lab's form (test/lab/truth-060.html) misbehaves the way real sites do,
// with its own scripts running: a box re-written after it's typed, a box the
// site flags as not valid, a maximum length, a box emptied after it's left.
// Real Chromium, the real panel, the fake server. Invented applicant only.
import { test, expect } from "@playwright/test";
import { startFakeApi, PERSON } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { launchExtension } from "./support/launch.js";
import { openList } from "./support/panel.js";

let api;
let lab;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  lab = await startLabServer();
  ext = await launchExtension({ apiUrl: api.url });
});

test.afterAll(async () => {
  await ext?.close();
  await lab?.close();
  await api?.close();
});

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.answers = [];
  api.state.taught = [];
  api.state.latest = null;
  api.state.minFill = null;
  api.state.fillRecords = [];
  api.state.fillRecordsStatus = null;
  api.state.bundleVersion++;
  await ext.seedSignedIn();
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill", "je_latest", "je_min_fill", "je_hello_at", "je_version_at", "je_fill_records"]));
});

// A closed tab's fill record is sent a moment after the tab is gone. Let it
// land before the next test empties the fake server, so one test's late
// record is never counted as the next one's. (A record the test left waiting
// on purpose — the server refusing — is cleared by beforeEach: not waited for.)
test.afterEach(async () => {
  const waiting = () => ext.worker.evaluate(async () => ((await chrome.storage.local.get("je_fill_records")).je_fill_records || []).length);
  await expect
    .poll(waiting, { timeout: 5_000 })
    .toBe(0)
    .catch(() => {});
});

async function panelFor(page) {
  const p = await ext.context.newPage();
  await p.setViewportSize({ width: 380, height: 900 });
  // Every line the status ever shows, so a test can say what was on screen and when.
  await p.addInitScript(() => {
    window.__lines = [];
    const note = () => {
      const el = document.querySelector('[data-testid="fill-status"]');
      const text = (el?.textContent || "").trim();
      // The count on the "Check these" line (spec 061: its rows can be folded away).
      const line = document.querySelector('h3 button[aria-label^="Check these"]')?.getAttribute("aria-label") || "";
      const flagged = Math.max(Number(line.match(/\((\d+)\)/)?.[1] || 0), document.querySelectorAll('[data-testid="check-note"]').length);
      if (text && window.__lines.at(-1)?.text !== text) window.__lines.push({ text, flagged });
    };
    new MutationObserver(note).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await p.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  return p;
}

const SHOTS = process.env.JEC_SHOTS || "";
const P = PERSON.profile;

/** The rows under a list's line ("Check these", "Need you"), opened (spec 061: the lines can start folded). */
async function section(panel, title) {
  await openList(panel, new RegExp(`^${title}`));
  return panel.locator("section, div").filter({ has: panel.getByRole("heading", { name: new RegExp(`^${title}`) }) }).last();
}

test("Filled means filled: re-written, flagged, cut and emptied boxes are never listed as Filled", async () => {
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/truth-060.html"));
  const panel = await panelFor(page);
  await panel.getByRole("button", { name: /Autofill this page/ }).click();
  await expect(panel.getByTestId("fill-status")).toContainText("Done", { timeout: 15_000 });

  // What the page really holds.
  await expect(page.locator("#first")).toHaveValue(P.first_name);
  await expect(page.locator("#street")).toHaveValue(P.address_line1.toUpperCase());
  await expect(page.locator("#last")).toHaveValue(P.last_name.slice(0, 4));
  await expect(page.locator("#phone")).toHaveValue("");
  // The site's own word in place of the postal code: never left there as "filled".
  await expect(page.locator("#zip")).not.toHaveValue("N/A");

  // (a) re-written 200 ms after typing, (b) flagged by the site: Check these, with why.
  const check = await section(panel, "Check these");
  await expect(check).toContainText("Address line 1");
  await expect(check).toContainText("The site changed this after it was filled");
  await expect(check).toContainText("Email");
  await expect(check).toContainText("The site says this isn't valid: Use your Marrow Bay address.");
  // (d) emptied after it was left, and the swapped postal code: Need you, with why.
  const need = await section(panel, "Need you");
  await expect(need).toContainText("Phone");
  await expect(need).toContainText("The page emptied it after it was filled");
  await expect(need).toContainText("Postal code");
  await expect(need).toContainText("This box didn't take the answer");
  // (c) cut to the site's maximum length, and the plain box: the only two filled.
  await expect(panel.getByRole("heading", { name: "Filled and checked (2)" })).toBeVisible();
  await openList(panel, /^Filled and checked/);
  const filled = panel.locator("ul").filter({ hasText: "First name" }).first();
  await expect(filled).toContainText("Last name");
  await expect(filled).not.toContainText("Address line 1");
  await expect(filled).not.toContainText("Email");
  await expect(filled).not.toContainText("Phone");
  await expect(filled).not.toContainText("Postal code");

  // "Done" was never on screen before the re-check: the line said it was
  // checking, and the first "Done" already had the flagged rows beside it.
  const lines = await panel.evaluate(() => window.__lines);
  const done = lines.findIndex((l) => l.text.startsWith("Done"));
  expect(done).toBeGreaterThan(0);
  expect(lines.slice(0, done).some((l) => /Double-checking/.test(l.text))).toBe(true);
  expect(lines[done].flagged).toBeGreaterThanOrEqual(2);
  if (SHOTS) await panel.screenshot({ path: `${SHOTS}/truth-060-panel.png`, fullPage: true });
  await Promise.all([page.close(), panel.close()]);
});

test("a box the site re-writes later than the settle wait still ends up under Check these", async () => {
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/truth-060.html?slow=1"));
  const panel = await panelFor(page);
  await panel.getByRole("button", { name: /Autofill this page/ }).click();
  await expect(panel.getByTestId("fill-status")).toContainText("Done", { timeout: 15_000 });
  await expect(page.locator("#street")).toHaveValue(P.address_line1.toUpperCase(), { timeout: 5000 });
  const check = await section(panel, "Check these");
  await expect(check).toContainText("Address line 1", { timeout: 8000 });
  await expect(check).toContainText("The site changed this after it was filled");
  await expect(await section(panel, "Need you")).toContainText("Phone", { timeout: 8000 });
  await Promise.all([page.close(), panel.close()]);
});

test("a Fix from the panel is read again too: one the site re-writes is Check these, never Filled", async () => {
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/truth-060.html"));
  const panel = await panelFor(page);
  await panel.getByRole("button", { name: /Autofill this page/ }).click();
  await expect(panel.getByTestId("fill-status")).toContainText("Done", { timeout: 15_000 });
  // The user fixes the street from the panel: the site upper-cases that too.
  const tabId = await ext.tabIdOf(page);
  const session = await ext.bg({ type: "getFillSession", tabId });
  const street = Object.values(session.frames || {}).flatMap((f) => f.entries || []).find((e) => /Address line 1/.test(e.label));
  expect(street).toBeTruthy();
  const r = await ext.worker.evaluate(([t, id]) => chrome.tabs.sendMessage(t, { type: "fillAction", action: "fix", id, value: "40 Quay Road", remember: false }, { frameId: 0 }), [tabId, street.id]);
  expect(r.ok).toBe(true);
  await expect(page.locator("#street")).toHaveValue("40 QUAY ROAD");
  const check = await section(panel, "Check these");
  await expect(check).toContainText("40 QUAY ROAD");
  await expect(check).toContainText("The site changed this after it was filled");
  await Promise.all([page.close(), panel.close()]);
});

test("every fill is measured: one record when the step is left, outcomes per box, never a value", async () => {
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/truth-060.html"));
  expect((await ext.autofill(page)).ok).toBe(true);
  // Nothing is sent while the step is still on show.
  expect(api.state.fillRecords).toEqual([]);
  // The user changes a box Job Catcher filled, then presses the site's Next and leaves.
  await page.locator("#first").click();
  await page.keyboard.press("End");
  await page.keyboard.type("ley");
  await page.locator("#next").click();
  await page.close();
  await expect.poll(() => api.state.fillRecords.length, { timeout: 10_000 }).toBe(1);
  const rec = api.state.fillRecords[0];
  const version = await ext.worker.evaluate(() => chrome.runtime.getManifest().version);
  expect(rec).toMatchObject({ version, system: "generic", host: "localhost", step_index: 0, step_kind: "contact", trigger: "press", job_confidence: "none", saved_job_id: null });
  expect(rec.install_id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  // 085-D: "Help others fill faster" is on unless turned off, and the record says so.
  expect(rec.shared).toBe(true);
  expect(rec.duration_ms).toBeGreaterThan(0);
  const by = Object.fromEntries(rec.boxes.map((b) => [b.meaning, b]));
  expect(by.first_name).toMatchObject({ outcome: "changed_by_user", source: "profile", widget: "text" });
  expect(by.last_name).toMatchObject({ outcome: "verified", source: "profile" });
  expect(by.email).toMatchObject({ outcome: "invalid", reason_code: "site_error" });
  expect(by.address_line1).toMatchObject({ outcome: "did_not_stick", reason_code: "site_changed" });
  expect(by.phone).toMatchObject({ outcome: "did_not_stick", source: "profile", reason_code: "didnt_stick" });
  expect(by.postal_code).toMatchObject({ outcome: "did_not_stick", source: "profile", reason_code: "rejected" });
  // SECURITY: ids and fixed words only. Nothing typed, no label, no address.
  const sent = JSON.stringify(api.calls("/v1/extension/fill-records").map((c) => c.body));
  for (const secret of [P.first_name, P.last_name, "Call", P.phone, "555", P.address_line1, "Ferry", P.postal_code, PERSON.email, "Marrow", "Address line", "truth-060", "/lab/"]) {
    expect(sent.includes(secret), `a fill record must never hold "${secret}"`).toBe(false);
  }
  for (const b of rec.boxes) expect(Object.keys(b).sort()).toEqual(["meaning", "method", "outcome", "reason_code", "source", "widget"]);
});

test("offline or asleep: the record waits in storage and goes later, once", async () => {
  api.state.fillRecordsStatus = 503;
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/truth-060.html"));
  expect((await ext.autofill(page)).ok).toBe(true);
  await page.close();
  const queued = () => ext.worker.evaluate(async () => ((await chrome.storage.local.get("je_fill_records")).je_fill_records || []).length);
  await expect.poll(queued, { timeout: 10_000 }).toBe(1);
  await expect.poll(() => api.calls("/v1/extension/fill-records").length, { timeout: 10_000 }).toBeGreaterThan(0);
  expect(api.state.fillRecords).toEqual([]);
  // The app answers again: the next time Job Catcher talks to it, the record goes.
  api.state.fillRecordsStatus = null;
  const panel = await ext.context.newPage();
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html`);
  await expect.poll(() => api.state.fillRecords.length, { timeout: 10_000 }).toBe(1);
  await expect.poll(queued).toBe(0);
  await panel.close();
});

test("out of date: one line on top of every view says so, with Update", async () => {
  api.state.latest = "9.9.9";
  const version = await ext.worker.evaluate(() => chrome.runtime.getManifest().version);
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/truth-060.html"));
  const panel = await panelFor(page);
  const line = panel.getByTestId("update-banner");
  await expect(line.getByTestId("update-line")).toHaveText(`You're on ${version} — newest is 9.9.9`, { timeout: 10_000 });
  // On every view.
  for (const name of ["My Jobs", "Write", "Me", "This page"]) {
    await panel.getByRole("navigation", { name: "Job Catcher" }).getByRole("button", { name }).click();
    await expect(line.getByTestId("update-line")).toBeVisible();
  }
  // Update opens the way to do it.
  await expect(line.getByTestId("update-steps")).toHaveCount(0);
  await line.getByRole("button", { name: "Update" }).click();
  await expect(line.getByRole("button", { name: "Download 9.9.9" })).toBeVisible();
  await expect(line.getByRole("button", { name: "Reload Job Catcher" })).toBeVisible();
  // Newer than the minimum: it still fills.
  await expect(panel.getByTestId("must-update")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: /Autofill this page/ })).toBeEnabled();
  if (SHOTS) await panel.screenshot({ path: `${SHOTS}/truth-060-update-line.png` });
  await Promise.all([page.close(), panel.close()]);
});

test("older than the minimum: Fill refuses everywhere and the panel says Update Job Catcher to fill", async () => {
  api.state.latest = "99.1.0";
  api.state.minFill = "99.0.0";
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/truth-060.html"));
  const panel = await panelFor(page);
  await expect(panel.getByTestId("must-update")).toHaveText("Update Job Catcher to fill", { timeout: 10_000 });
  await expect(panel.getByTestId("update-steps")).toBeVisible(); // the way out is already open
  await expect(panel.getByRole("button", { name: /Autofill this page/ })).toBeDisabled();
  await expect(panel.getByTestId("fill-needs-update")).toContainText("Update Job Catcher to fill");
  // The press itself is refused in the background (the toolbar, the shortcut)…
  const pressed = await ext.autofill(page);
  expect(pressed).toMatchObject({ ok: false, problem: "update" });
  await expect(panel.getByTestId("fill-status")).toContainText("Update Job Catcher to fill");
  // …and so is the page's own reader, asked directly (a step filled by itself).
  const tabId = await ext.tabIdOf(page);
  const direct = await ext.worker.evaluate((t) => chrome.tabs.sendMessage(t, { type: "runAutofill", force: true }, { frameId: 0 }), tabId);
  expect(direct).toMatchObject({ ok: false, outdated: true });
  for (const id of ["first", "last", "email", "phone", "street", "zip"]) await expect(page.locator(`#${id}`)).toHaveValue("");
  expect(api.state.fillRecords).toEqual([]);
  // A Fix (or any panel press that writes) is refused the same way…
  expect(await ext.bg({ type: "fillAction", tabId, frameId: 0, action: "fix", id: "any", value: "x" })).toMatchObject({ ok: false, reason: "update" });
  // …and so is pointing at a box: its question still shows (the page's
  // reader never trips over the missing copy), and the answer says why not.
  await panel.getByRole("button", { name: "Teach a box", exact: true }).click();
  await expect(panel.getByTestId("pointing")).toBeVisible();
  const box = await page.locator("#phone").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 });
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const ask = panel.getByTestId("what-goes-here");
  await expect(ask).toBeVisible({ timeout: 5000 });
  await ask.getByLabel("The answer").fill("555-010-0000");
  await ask.getByRole("button", { name: /Always use this|Use this/ }).first().click();
  await expect(ask.getByText(/Update Job Catcher to fill/)).toBeVisible();
  await expect(page.locator("#phone")).toHaveValue("");
  expect(api.state.taught).toEqual([]);
  await panel.getByRole("button", { name: "Stop pointing" }).click();
  if (SHOTS) await panel.screenshot({ path: `${SHOTS}/truth-060-must-update.png` });

  // The minimum is lifted: it fills again.
  api.state.minFill = null;
  await ext.worker.evaluate(() => chrome.storage.local.remove("je_hello_at"));
  await panel.reload();
  await expect(panel.getByTestId("must-update")).toHaveCount(0, { timeout: 10_000 });
  await panel.getByRole("button", { name: /Autofill this page/ }).click();
  await expect(page.locator("#first")).toHaveValue(P.first_name, { timeout: 10_000 });
  await Promise.all([page.close(), panel.close()]);
});
