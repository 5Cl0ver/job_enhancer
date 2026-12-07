// Spec 055 row 4 in real Chromium: Workday's "Type to Add Skills" box the way
// the live one behaves (test/lab/workday-prompt-sim.js): results come from
// Workday's server a while after Enter, the ONE list stays open after a pick
// and keeps the last search's rows until the new ones come, the box is drawn
// again after a pick. Every skill Workday has goes in, the panel's count is
// the page's chips, the list is closed at the end; the résumé goes in once
// and never when the same file is already listed.
// - Public: the lab's My Experience page (Workday's recorded markup, invented
//   applicant and skills).
// - Private (the tester's saved My Experience pages in test/real-private/,
//   git-ignored; skipped when missing): the same live behavior put on them.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { launchExtension, ROOT } from "./support/launch.js";
import { privateRecordings, servePage } from "./support/real-pages.js";

let api;
let lab;
let ext;

const SIM = readFileSync(join(ROOT, "test", "lab", "workday-prompt-sim.js"), "utf8");
const recording = (prefix) => privateRecordings().find((r) => r.name.startsWith(prefix)) || null;

// A résumé's skills row like the tester's (twelve names once split). Workday
// has eleven, some by its own name ("Python (Programming Language)",
// "Microsoft Excel", "Data Center Infrastructure Management (DCIM)"); it has
// no "basic Airflow", and says so.
const SKILLS = ["Linux, server hardware, structured cabling, DCIM, Jira, SQL (PostgreSQL), Python (pandas), basic Airflow, AWS (S3, EC2), Excel, Power BI, TCP/IP"];
const ON_WORKDAY = [
  "Linux",
  "Server Hardware",
  "Structured Cabling",
  "Data Center Infrastructure Management (DCIM)",
  "Jira",
  "SQL",
  "Python (Programming Language)",
  "AWS",
  "Microsoft Excel",
  "Microsoft Power BI",
  "TCP/IP",
];

test.describe.configure({ timeout: 150_000 });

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
  api.state.answers = [];
  api.state.history = { work: [], education: [], skills: SKILLS, certifications: [], websites: [] };
  api.state.bundleVersion++;
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved"]);
    await chrome.storage.sync.set({ je_super: false });
  });
});

/** The Skills box's line in the fill: what the panel says about it. */
async function skillsLine(page) {
  const tabId = await ext.tabIdOf(page);
  const s = await ext.bg({ type: "getFillSession", tabId });
  const frames = Object.values(s?.frames || {});
  const need = frames.flatMap((f) => f.need_you || []).filter((f) => f.reason === "not_added");
  return { need, resume: frames.map((f) => f.resume).find(Boolean) };
}

const chips = (page) => page.evaluate(() => window.__wdSim.chips());

async function expectAllSkills(page, { had = [] } = {}) {
  const got = await chips(page);
  // Each one Workday has, once, by Workday's own name (and a chip the draft had).
  expect([...got].sort()).toEqual([...new Set([...ON_WORKDAY, ...had])].sort());
  const line = await skillsLine(page);
  // The panel says only what Workday really didn't have.
  expect(line.need.map((n) => n.names)).toEqual([["basic Airflow"]]);
  expect(line.need[0].untried).toBeUndefined();
  // The list is closed at the end.
  expect(await page.evaluate(() => window.__wdSim.open())).toBe(false);
  return line;
}

for (const [name, sim] of [
  ["\"No Items.\" till the answer comes", {}],
  ["the last search's rows till the answer comes, a click elsewhere closes it", { searching: "stale", outsideCloses: true, redraw: false, keepText: false }],
]) {
  test(`Workday skills, live-like (${name}): every skill Workday has goes in, the rest said, the list closed`, async () => {
    const page = await ext.context.newPage();
    await page.goto(lab.url(`/lab/workday-skills-055.html?wdSim=${encodeURIComponent(JSON.stringify(sim))}`));
    const res = await ext.autofill(page);
    expect(res.ok, res.problem).toBe(true);
    await expectAllSkills(page);
    // Each skill searched as itself, the box cleared between them (never "LinuxSQL").
    const searches = await page.evaluate(() => window.__wdSim.searches);
    expect(searches.every((q) => q.length <= 20)).toBe(true);
    await page.close();
  });
}

test("Workday résumé: the same file already listed (a draft: same name, same size) is never attached again; a new card gets it once", async () => {
  const bytes = api.state.resume.bytes.length;
  const page = await ext.context.newPage();
  await page.goto(lab.url(`/lab/workday-skills-055.html?draftResume=wren-calloway.pdf&draftSize=${bytes}%20bytes`));
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  expect(await page.evaluate(() => window.__wdSim.uploads)).toEqual([]);
  expect(await page.evaluate(() => window.__wdSim.uploadedNames())).toEqual(["wren-calloway.pdf"]);
  expect((await skillsLine(page)).resume).toBe("attached");
  // A second press: still once.
  await ext.autofill(page);
  expect(await page.evaluate(() => window.__wdSim.uploads)).toEqual([]);
  await page.close();

  const fresh = await ext.context.newPage();
  await fresh.goto(lab.url("/lab/workday-skills-055.html"));
  await ext.autofill(fresh);
  await ext.autofill(fresh);
  expect(await fresh.evaluate(() => window.__wdSim.uploads)).toEqual(["wren-calloway.pdf"]);
  expect(await fresh.evaluate(() => window.__wdSim.uploadedNames())).toEqual(["wren-calloway.pdf"]);
  await fresh.close();
});

test("Workday résumé: the same name with another size (another job's tailored résumé) is never sent over, never called attached: the user is asked to check it", async () => {
  // Tailored résumés share a name ("<Name> - Résumé.pdf"): job A's sits in the draft.
  const usual = api.state.resume;
  api.state.resume = { filename: "Wren Calloway - Résumé.pdf", bytes: Buffer.from("%PDF-1.4\n% invented résumé for job B\n") };
  api.state.bundleVersion++;
  // The résumé file Job Catcher holds is fetched again (another file now).
  const forget = () => ext.worker.evaluate(() => chrome.storage.local.remove("je_resume_bytes"));
  await forget();
  const page = await ext.context.newPage();
  await page.goto(lab.url(`/lab/workday-skills-055.html?draftResume=${encodeURIComponent("Wren Calloway - Résumé.pdf")}&draftSize=23.34%20KB`));
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  expect(await page.evaluate(() => window.__wdSim.uploads)).toEqual([]);
  const tabId = await ext.tabIdOf(page);
  const s = await ext.bg({ type: "getFillSession", tabId });
  const frames = Object.values(s?.frames || {});
  expect(frames.map((f) => f.resume).find(Boolean)).not.toBe("attached");
  const check = frames.flatMap((f) => f.need_you || []).find((n) => n.reason === "check_entry");
  expect(check?.note).toContain("A file named Wren Calloway - Résumé.pdf is already there");
  expect(check?.note).toContain("Delete it and press Fill");
  await page.close();
  api.state.resume = usual;
  api.state.bundleVersion++;
  await forget();
});

/** Open a saved page at its real address with the live Workday behavior on it. */
async function openRecorded(saved, before, arg) {
  // A saved address with a word taken out ("[ANSWER]") is no address: a stand-in tenant.
  const fix = (u) => String(u || "").replace(/\[[A-Z_]+\]/g, "tenant");
  const real = { ...saved, url: fix(saved.url), frames: saved.frames.map((f) => ({ ...f, url: fix(f.url) })) };
  const undo = await servePage(ext.context, real, api.url);
  const page = await ext.context.newPage();
  if (before) await page.addInitScript(before, arg);
  await page.addInitScript(SIM);
  await page.goto(real.url, { waitUntil: "domcontentloaded" });
  return { page, done: async () => (await page.close(), await undo()) };
}

for (const [prefix, had] of [
  ["1206-234619", "AWS"],
  ["1206-235154", "Python (Programming Language)"],
]) {
  test(`saved Workday My Experience ${prefix} (0.60.0), live-like skills box: every skill goes in, the résumé once`, async () => {
    const real = recording(prefix);
    test.skip(!real, "The tester's saved My Experience page isn't in test/real-private/.");
    // As the tester's page was: one résumé of the same name from the draft
    // (the saved page shows the second copy 0.60.0 added: taken off here).
    // Its shown size made our file's: it is this very file.
    const { page, done } = await openRecorded(real, ([name, size]) => {
      document.addEventListener("DOMContentLoaded", () => {
        const items = [...document.querySelectorAll('[data-automation-id="file-upload-item"]')];
        for (const extra of items.slice(1)) extra.remove();
        for (const n of document.querySelectorAll('[data-automation-id="file-upload-item-name"]')) {
          n.textContent = name;
          if (n.nextElementSibling) n.nextElementSibling.textContent = size;
        }
      });
    }, ["wren-calloway.pdf", `${api.state.resume.bytes.length} bytes`]);
    const res = await ext.autofill(page);
    expect(res.ok, res.problem).toBe(true);
    await expectAllSkills(page, { had: [had] });
    expect(await page.evaluate(() => window.__wdSim.uploads)).toEqual([]);
    expect(await page.evaluate(() => window.__wdSim.uploadedNames())).toEqual(["wren-calloway.pdf"]);
    await done();
  });
}
