// 085 E "forms it could not see": boxes the live run left silent because
// Job Catcher never saw them. Real Chromium, the built extension, the fake
// server, lab pages shaped like the recorded real ones (structure kept, every
// personal value replaced). Invented applicant only.
import { test, expect } from "@playwright/test";
import { startFakeApi, PERSON } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { ROOT, launchExtension } from "./support/launch.js";
import { boxLines, servePage } from "./support/real-pages.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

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
  api.setDelay(0);
  api.clearCalls();
  api.state.aiFill = {};
});

test("SmartRecruiters-style: boxes drawn late inside shadow roots are found and filled", async () => {
  const page = await ext.context.newPage();
  await page.goto(lab.url("/lab/shadow-late-085e.html"));
  // The form is reported once its boxes appear (they appear ~3 s in, with no
  // change to the page's own document), and one press fills them.
  const res = await ext.autofill(page);
  expect(res.ok).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__formData())).toEqual({
    first: "Wren",
    last: "Calloway",
    email: PERSON.email,
    confirm: PERSON.email,
  });
  await page.close();
});

/** A recorded real page (test/fixtures/085e/, personal values stripped) served at its address, pressed once. */
async function replay(file) {
  const html = readFileSync(join(ROOT, "test", "fixtures", "085e", file), "utf8");
  const url = /real-page ats=\S+ url=(\S+)/.exec(html)[1];
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved", "je_match_index", "je_resolve_cache", "je_wording_links"]));
  const undo = await servePage(ext.context, { name: file, url, frames: [{ url, html }] }, api.url);
  const page = await ext.context.newPage();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    const res = await ext.autofill(page);
    const tabId = await ext.tabIdOf(page);
    const { report } = await ext.bg({ type: "scanReport", tabId });
    const s = await ext.bg({ type: "getFillSession", tabId });
    const frames = Object.values(s?.frames || {});
    return {
      res,
      lines: boxLines(report),
      need: frames.flatMap((f) => f.need_you || []),
      filled: frames.flatMap((f) => f.entries || []),
    };
  } finally {
    await page.close();
    await undo();
  }
}

const line = (lines, re) => lines.filter((l) => re.test(l));

test("Pinpoint: the self-ID lists, the date in parts and each Yes/No question are seen and named", async () => {
  const { lines } = await replay("pinpoint-1.html");
  // The self-ID lists (react-select with no search box: a see-through
  // focus box) are seen, each left for the user as a self-ID question.
  for (const q of ["Gender", "Ethnicity", "Age Bracket", "Disability", "Veteran Status"]) {
    expect(lines.filter((l) => l === `${q} | combobox | left for you (sensitive)`)).toHaveLength(1);
  }
  // The date in parts: never silent (the profile has no start date: each part asked).
  expect(line(lines, /available for employment\? - (Day|Month|Year) \| select/).every((l) => /left for you/.test(l))).toBe(true);
  // Every Yes/No question by its own words; the agreement is the user's.
  expect(line(lines, /^3\. Questions/)).toEqual([]);
  expect(line(lines, /^Are you legally authorized to work in the United States\? \| radio \(2\) \| filled \(profile\)$/)).toHaveLength(1);
  expect(line(lines, /^Allow us to process your personal information\. \| checkbox \(1\) \| left for you \(consent\)$/)).toHaveLength(1);
  expect(line(lines, /^Country \| combobox/)).toHaveLength(1);
});

test("Teamtailor: a form locked until its qualifying questions are answered (every box tabindex=-1) is still read and filled", async () => {
  const { lines } = await replay("teamtailor-1.html");
  // Never dropped as spam traps: the profile's boxes filled, the rest listed.
  for (const q of ["First name", "Last name", "Email", "Phone"]) {
    expect(lines.filter((l) => l === `${q} | text | filled (profile)`)).toHaveLength(1); // (091: the "Required" mark is no part of the question)
  }
  expect(line(lines, /^What are your salary expectations.*\| textarea \| left for you/)).toHaveLength(1);
  expect(line(lines, /^How many years of B2B SaaS Experience.*\| left for you/)).toHaveLength(1);
});
