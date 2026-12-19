// Real pages only (spec 053): the built extension fills REAL application pages
// with the invented applicant, and prints what it did on every box.
//
// - Public pages (test/real/*.html, saved from real job sites): their
//   box-by-box result is compared with test/real/baseline.json, so a change in
//   what Job Catcher does on a real page shows in the PR. After a deliberate
//   change, write the new baseline with REAL_BASELINE=update and commit it.
//   Beside each page's legacy result, `matcher_on` keeps the answer matcher's
//   counts (spec 084, T037): the press and the boxes filled with the switch on;
//   rewrite them with MATCHER_BASELINE=update. Each update keeps the other's part.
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
const UPDATE_084 = process.env.MATCHER_BASELINE === "update";

/** A page's legacy result as baseline.json keeps it (no `matcher_on`). */
const legacyOf = ({ press, boxes }) => ({ press, boxes });

// The applicant's start is "2 weeks" from today: on a day when that date
// reads both ways (2 January / 1 February), a box that doesn't say its format
// is rightly left ("date_order", widgets.js pickerAnswer). That is the
// calendar, not a change: such a box counts as the baseline's fill on those
// days only (CI on 2026-12-19 failed Ashby's start date this way).
const NOTICE_DAY = new Date(Date.now() + 14 * 86_400_000);
const NOTICE_SWAPS = NOTICE_DAY.getDate() <= 12 && NOTICE_DAY.getDate() !== NOTICE_DAY.getMonth() + 1;
const KEPT = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : {};
function calendarFair(name, out) {
  const base = KEPT[name]?.boxes;
  if (!NOTICE_SWAPS || UPDATE || !base || !/^filled \d+, left \d+$/.test(out.press)) return out;
  let moved = 0;
  const boxes = out.boxes.map((line, i) => {
    const cut = line.lastIndexOf(" | ");
    if (line.slice(cut + 3) !== "left for you (date_order)" || base[i] !== `${line.slice(0, cut)} | filled (profile)`) return line;
    moved++;
    return base[i];
  });
  if (!moved) return out;
  const [, f, l] = /^filled (\d+), left (\d+)$/.exec(out.press);
  return { press: `filled ${Number(f) + moved}, left ${Number(l) - moved}`, boxes };
}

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
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved", "je_match_index", "je_resolve_cache", "je_wording_links"]));
  const undo = await servePage(ext.context, real, api.url);
  const page = await ext.context.newPage();
  try {
    await page.goto(real.url, { waitUntil: "domcontentloaded" });
    const res = await ext.autofill(page).catch((e) => ({ ok: false, problem: String(e.message || e) }));
    const tabId = await ext.tabIdOf(page);
    const { report } = await ext.bg({ type: "scanReport", tabId });
    if (then) await then(page, tabId);
    return calendarFair(real.name, { press: res.ok ? `filled ${res.filled}, left ${res.need}` : `no fill: ${res.problem || "?"}`, boxes: boxLines(report) });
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
    // The answer matcher's counts stay as they were (MATCHER_BASELINE rewrites them).
    const kept = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : {};
    for (const name of Object.keys(now)) if (kept[name]?.matcher_on) now[name].matcher_on = kept[name].matcher_on;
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
    expect(now[real.name], `${real.name} changed: if on purpose, run with REAL_BASELINE=update and commit baseline.json`).toEqual(legacyOf(before[real.name]));
  }
});

/** What every box of every frame holds now, in page order (the same page twice gives the same order). */
async function controls(page) {
  const out = [];
  for (const [n, frame] of page.frames().entries()) {
    const got = await frame
      .evaluate(() =>
        [...document.querySelectorAll("input, select, textarea")]
          .filter((el) => !["hidden", "file", "submit", "button", "image", "reset"].includes((el.type || "").toLowerCase()))
          .map((el) => {
            const value =
              el.type === "checkbox" || el.type === "radio" ? (el.checked ? "checked" : "") : el.tagName === "SELECT" ? (el.selectedIndex > 0 ? el.options[el.selectedIndex].text : "") : el.value;
            return { name: el.name || el.id || el.getAttribute("aria-label") || "", value: String(value || "").trim() };
          }),
      )
      .catch(() => []);
    got.forEach((c, i) => out.push({ at: `${n}:${i}`, ...c }));
  }
  return out;
}

const filledCount = (boxes) => boxes.filter((l) => / \| filled \(/.test(l)).length;

// Boxes today's path fills that the new path leaves for a SAFETY reason
// (plan.md "Intended differences" item 2: unsure_match, confirm_sensitive,
// never_fill), each looked at by hand: the page, the box's question as its
// line starts, and the page's own name for the box.
const SAFETY_LEAVES = [
  // A sensitive field found only by a near wording (D26 rule 3): the user picks it in "Which is this?".
  { page: "lever-a-1", question: "Will you now or in the future require sponsorship for employment visa status", reason: "unsure_match", control: "cards[00000000-0000-4000-a000-000000000002][field1]" },
];
// Boxes the new path fills that today's path leaves, each judged right by hand
// for the invented applicant (fake-api.js PERSON): the page, the page's own
// name for the box, and what goes in.
const NEW_FILLS = [
  // "Sponsorship: Do you require sponsorship, or will you require sponsorship in the…" (a pattern rule, D50): the applicant needs none.
  { page: "lever-a-2", control: "cards[00000000-0000-4000-a000-000000000001][field2]", value: "No" },
];
const SAFETY = new Set(["unsure_match", "confirm_sensitive", "never_fill"]);

// The answer matcher on (spec 084, T030, SC-002): every public page is filled
// twice, today's path and then the new one, from the same applicant (the
// server's answers replayed from test/real/resolve_084.json). The new path
// fills at least as many boxes as the baseline, never changes what today's
// path put in a box, fills a sensitive field only from a confirmed answer,
// and never fills a field into a kind of box its type can't live in.
test("public real pages with the answer matcher on: at least the baseline, no wrong sensitive fill, no type mismatch", async () => {
  test.skip(UPDATE, "Writing the baseline: today's path only.");
  test.setTimeout(1_200_000);
  const before = JSON.parse(readFileSync(BASELINE, "utf8"));
  const index = api.state.matchIndex;
  const kindsOf = (type, key) => index.type_compat.fields?.[key] || index.type_compat.types[type] || [];
  const widget = { text: "text", editable: "textarea", textarea: "textarea", select: "select", combobox: "combobox", radio: "radio", buttons: "radio", checkbox: "checkbox", checkbox_list: "checkbox", date: "date", month: "date", spin: "date", chips: "chips", file: "file" };
  api.state.resolveMisses = [];
  const problems = [];
  const added = [];
  const counts = {};
  try {
    for (const real of publicPages()) {
      api.state.matcher = null;
      let legacy = [];
      await replay(real, async (page) => {
        legacy = await controls(page);
      });
      api.state.matcher = { mode: "on", ai: "off" };
      api.state.fillRecords = [];
      let now = [];
      const out = await replay(real, async (page) => {
        now = await controls(page);
      });
      // The press's fill record (what each box was filled from): said when the page goes.
      if (out.press.startsWith("filled"))
        await expect
          .poll(() => api.state.fillRecords.length, { timeout: 15_000 })
          .toBeGreaterThanOrEqual(1)
          .catch(() => problems.push(`${real.name}: no fill record`));
      const baseline = before[real.name].boxes;
      const want = filledCount(baseline);
      const got = filledCount(out.boxes);
      counts[real.name] = { press: out.press, filled: got };
      // The new path's counts beside the legacy ones (T037): a change shows in the PR.
      const kept = before[real.name].matcher_on;
      if (!UPDATE_084 && !kept) problems.push(`${real.name}: baseline.json has no matcher_on counts: run with MATCHER_BASELINE=update and commit it`);
      else if (!UPDATE_084 && (kept.press !== out.press || kept.filled !== got))
        problems.push(`${real.name}: with the matcher on ${out.press}, filled ${got}; baseline.json says ${kept.press}, filled ${kept.filled}: if on purpose, run with MATCHER_BASELINE=update and commit it`);
      console.log(`\n${real.name} (${real.ats}) with the matcher on · ${out.press} · filled ${got} (baseline ${want})\n${out.boxes.map((l) => `  - ${l}`).join("\n")}`);
      // A box the baseline filled and the new path left for a safety reason: only the ones looked at.
      let safe = 0;
      out.boxes.forEach((line, i) => {
        // "question | kind | decision" (a question may hold " | " itself).
        const cut = line.lastIndexOf(" | ");
        const box = line.slice(0, cut);
        const label = box.slice(0, box.lastIndexOf(" | "));
        const reason = /^left for you \((\w+)\)/.exec(line.slice(cut + 3))?.[1];
        if (!SAFETY.has(reason) || !/ \| filled \(/.test(baseline[i] || "") || !baseline[i].startsWith(`${box} | `)) return;
        if (SAFETY_LEAVES.some((s) => s.page === real.name && s.reason === reason && line.startsWith(s.question))) safe++;
        else problems.push(`${real.name}: "${label}" left (${reason}) where the baseline filled it: look at it, then list it in SAFETY_LEAVES`);
      });
      if (got + safe < want) problems.push(`${real.name}: filled ${got}, fewer than the baseline's ${want}`);
      // Never a different answer in a box today's path filled; a new fill only as judged.
      for (const [i, c] of now.entries()) {
        const was = legacy[i];
        const left = SAFETY_LEAVES.some((s) => s.page === real.name && s.control === c.name) && !c.value;
        if (was?.value && c.value !== was.value && !left) problems.push(`${real.name}: box ${c.at} (${c.name}) holds "${c.value}", today's path put "${was.value}"`);
        else if (!was?.value && c.value) {
          added.push(`${real.name}: box ${c.at} (${c.name}) = "${c.value}"`);
          if (!NEW_FILLS.some((n) => n.page === real.name && n.control === c.name && n.value === c.value)) problems.push(`${real.name}: box ${c.at} (${c.name}) newly filled with "${c.value}": judge it, then list it in NEW_FILLS`);
        }
      }
      for (const b of api.state.fillRecords.flatMap((r) => r.boxes || [])) {
        if (!b.field_key || b.field_key === "custom" || !["verified", "did_not_stick", "invalid", "changed_by_user"].includes(b.outcome)) continue;
        const f = index.fields[b.field_key];
        if (!f) continue;
        // A sensitive field only from the applicant's own confirmed answer.
        if (f.sensitive && !api.state.fields[b.field_key]?.confirmed) problems.push(`${real.name}: sensitive ${b.field_key} filled (${b.match_layer}) with no confirmed answer`);
        // Never a field into a box its type can't live in (type_compat.json).
        if (!kindsOf(f.type, b.field_key).some((k) => widget[k] === b.widget)) problems.push(`${real.name}: ${b.field_key} (${f.type}) filled into a ${b.widget} box`);
      }
    }
  } finally {
    api.state.matcher = null;
  }
  if (UPDATE_084 && !problems.length && !api.state.resolveMisses.length) {
    for (const [name, c] of Object.entries(counts)) before[name].matcher_on = c;
    writeFileSync(BASELINE, JSON.stringify(before, null, 2) + "\n");
    console.log(`\nThe answer matcher's counts written: ${BASELINE}`);
  }
  console.log(`\nBoxes the new path filled that today's path left:\n${added.map((l) => `  - ${l}`).join("\n") || "  (none)"}`);
  expect(api.state.resolveMisses, "test/real/resolve_084.json lacks these questions: run with REAL_RESOLVE=update (and BACKEND_PYTHON) and commit it").toEqual([]);
  expect(problems).toEqual([]);
});

// The answer matcher in shadow (spec 084, SC-006, T039): every public page
// fills box for box as the baseline (nothing a user sees changes), and the
// comparison asks without the AI and sends a report holding no value.
test("public real pages with the answer matcher in shadow: the same as the baseline, a report with no value", async () => {
  test.skip(UPDATE || UPDATE_084, "Writing the baseline: today's path only.");
  test.setTimeout(1_200_000);
  const before = JSON.parse(readFileSync(BASELINE, "utf8"));
  const secrets = [PERSON.email, PERSON.profile.first_name, PERSON.profile.last_name, PERSON.profile.phone, PERSON.profile.address_line1, PERSON.profile.linkedin_url].filter(Boolean);
  api.state.resolveMisses = [];
  const asked = api.calls("/v1/profile/resolve").length;
  const problems = [];
  try {
    for (const real of publicPages()) {
      api.state.matcher = { mode: "shadow", ai: "on" };
      api.state.shadowReports = [];
      // A page with boxes sends its report after the fill, from the open page: wait for it there.
      const boxed = !/^(no fill|filled 0, left 0$)/.test(before[real.name].press);
      const out = await replay(real, async () => {
        if (!boxed) return;
        await expect
          .poll(() => api.state.shadowReports.length, { timeout: 20_000 })
          .toBeGreaterThanOrEqual(1)
          .catch(() => problems.push(`${real.name}: no shadow report`));
      });
      if (JSON.stringify(out) !== JSON.stringify(legacyOf(before[real.name]))) problems.push(`${real.name}: in shadow ${out.press}, not the baseline's ${before[real.name].press} box for box`);
      const sent = JSON.stringify(api.state.shadowReports);
      for (const v of secrets) if (sent.includes(v)) problems.push(`${real.name}: the shadow report holds "${v}"`);
      for (const r of api.state.shadowReports) if (r.host !== "") problems.push(`${real.name}: a report names ${r.host}`);
    }
    for (const c of api.calls("/v1/profile/resolve").slice(asked)) if (c.body.ai !== false) problems.push("a shadow resolve call asked with the AI");
  } finally {
    api.state.matcher = null;
  }
  expect(api.state.resolveMisses, "test/real/resolve_084.json lacks these questions: run with REAL_RESOLVE=update (and BACKEND_PYTHON) and commit it").toEqual([]);
  expect(problems).toEqual([]);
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
