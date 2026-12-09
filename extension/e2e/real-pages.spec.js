// Real pages only (spec 053): the built extension fills REAL application pages
// with the invented applicant, and prints what it did on every box.
//
// - Public pages (test/real/*.html, saved from real job sites): their
//   box-by-box result is compared with test/real/baseline.json, so a change in
//   what Job Catcher does on a real page shows in the PR. After a deliberate
//   change, write the new baseline with REAL_BASELINE=update and commit it.
// - The owner's private recordings (test/real-private/, git-ignored): filled
//   and printed only. With none there (CI), that test is skipped.
import { test, expect } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PERSON, startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { PUBLIC_DIR, boxLines, privateRecordings, publicPages, servePage } from "./support/real-pages.js";

const BASELINE = join(PUBLIC_DIR, "baseline.json");
const UPDATE = process.env.REAL_BASELINE === "update";

let api;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

/**
 * Open one real page at its address, press Autofill, and read what Job
 * Catcher did on each box. `then(page, tabId)` runs on the filled page.
 */
async function replay(real, then = null) {
  // Every page starts from the same applicant: nothing learned on an earlier one.
  api.reset();
  api.state.answers = [];
  api.state.taught = [];
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved"]));
  const undo = await servePage(ext.context, real, api.url);
  const page = await ext.context.newPage();
  try {
    await page.goto(real.url, { waitUntil: "domcontentloaded" });
    const res = await ext.autofill(page).catch((e) => ({ ok: false, problem: String(e.message || e) }));
    const tabId = await ext.tabIdOf(page);
    const { report } = await ext.bg({ type: "scanReport", tabId });
    if (then) await then(page, tabId);
    return { press: res.ok ? `filled ${res.filled}, left ${res.need}` : `no fill: ${res.problem || "?"}`, boxes: boxLines(report) };
  } finally {
    await page.close();
    await undo();
  }
}

test("Save this page for testing: a filled real page is saved with nothing personal, and replays", async () => {
  const real = publicPages().find((p) => p.name === "jazzhr-a-1");
  let preview = null;
  const first = await replay(real, async (_page, tabId) => {
    const res = await ext.bg({ type: "recordPage", tabId });
    expect(res.ok, res.error).toBe(true);
    preview = res.preview;
    expect(api.state.recordings).toHaveLength(0); // nothing leaves before Send
    expect(await ext.bg({ type: "sendRecording", tabId })).toEqual({ ok: true });
  });
  // The filled name, email, phone and address were all replaced.
  expect(preview.replaced).toBeGreaterThanOrEqual(6);
  expect(preview.boxes).toBe(first.boxes.length);
  const [{ body }] = api.state.recordings.slice(-1);
  const all = JSON.stringify(body);
  for (const v of ["Wren", "Calloway", PERSON.email, PERSON.profile.phone, PERSON.profile.address_line1, "Harborview", "97000"]) {
    expect(all, `"${v}" left the browser`).not.toContain(v);
  }
  expect(body.frames[0].html).toContain('value="[FIRST_NAME]"');
  expect(body.frames[0].html).toContain("data-jec-box=");
  expect(body.frames[0].html).not.toMatch(/<script/i);
  expect(body.url).toBe(real.url);
  // The saved page is a page Job Catcher reads again: the same boxes.
  const again = await replay({ name: "saved", url: body.url, frames: body.frames.map((f) => ({ url: f.url, html: f.html })) });
  expect(again.boxes.map((l) => l.split(" | ")[0])).toEqual(first.boxes.map((l) => l.split(" | ")[0]));
});

// Every page is filled, then left to settle and re-read (spec 060): a few minutes for them all.
test.describe.configure({ timeout: 300_000 });

test("public real pages: box-by-box, compared with the baseline", async () => {
  const pages = publicPages();
  expect(pages.length).toBeGreaterThan(0);
  const now = {};
  for (const real of pages) {
    const out = await replay(real);
    now[real.name] = out;
    console.log(`\n${real.name} (${real.ats}) · ${out.press}\n${out.boxes.map((l) => `  - ${l}`).join("\n")}`);
  }
  if (UPDATE) {
    writeFileSync(BASELINE, JSON.stringify(now, null, 2) + "\n");
    console.log(`\nBaseline written: ${BASELINE}`);
    return;
  }
  // No baseline is a failure, never a pass: write one on purpose.
  expect(existsSync(BASELINE), "test/real/baseline.json is missing: run with REAL_BASELINE=update and commit it").toBe(true);
  const before = JSON.parse(readFileSync(BASELINE, "utf8"));
  // Every page found a form, and filled the same boxes the same way as the baseline.
  for (const real of pages) {
    expect(now[real.name].boxes.length, `${real.name}: Job Catcher read no boxes`).toBeGreaterThan(0);
    expect(now[real.name], `${real.name} changed: if on purpose, run with REAL_BASELINE=update and commit baseline.json`).toEqual(before[real.name]);
  }
});

test("the owner's private recordings: box-by-box", async () => {
  const recs = privateRecordings();
  test.skip(recs.length === 0, "No private recordings in test/real-private/ (download them from Admin > Saved test pages).");
  // A saved page with no box at all (ADP's Review step) has nothing to fill: skipped, said.
  const hasBoxes = (real) => real.frames.some((f) => /<(input|select|textarea)\b/i.test(f.html || ""));
  for (const real of recs) {
    if (!hasBoxes(real)) {
      console.log(`\n${real.name} · no boxes on the saved page: skipped`);
      continue;
    }
    const out = await replay(real);
    console.log(`\n${real.name} · ${real.url} · ${out.press}\n${out.boxes.map((l) => `  - ${l}`).join("\n")}`);
    // What Job Catcher did when the page was recorded, beside it.
    const then = (real.recorded.frames || []).flatMap((f) => (f.boxes || []).map((b) => `${b.label} | ${b.kind} | ${b.decision}`));
    if (then.length) console.log(`  when recorded:\n${then.map((l) => `    - ${l}`).join("\n")}`);
    expect(out.boxes.length, `${real.name}: Job Catcher read no boxes`).toBeGreaterThan(0);
  }
});
