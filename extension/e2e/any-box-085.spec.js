// 085 B1 — any box, never seen before, in real Chromium with the built
// extension. With the answer matcher's switch on, boxes a library draws with
// ARIA roles alone are filled and read back; a box no driver works is listed
// for the user with why ("unknown_widget"), its shape (never its words) in
// the fill record; an agreement is never ticked. With the switch off, none of
// it: the page fills as before.
//   - Ant Design 5 itself (test/lab/any-box-085: its Switch, DatePicker and
//     Slider), checked by what the PAGE's form state holds.
//   - Library markup with the library's click behaviour (test/fixtures/
//     *-085.html: Headless UI, Radix, a date in parts, an always-open list,
//     a search box with suggestions).
// The server's resolve answers "fallback" for every question here, so
// today's reading decides each box. Invented applicant only.
import { test, expect } from "@playwright/test";
import { PERSON, startFakeApi } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { launchExtension } from "./support/launch.js";
import { boxLines } from "./support/real-pages.js";
import { normalizeQuestion } from "../src/autofill/classify/answers.js";
import { siteKey } from "../src/autofill/hosts.js";

let api;
let lab;
let ext;

test.describe.configure({ timeout: 120_000 });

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

const fallback = (b) => ({ matches: b.questions.map((q) => ({ id: q.id, field_key: null, layer: null, score: 0, decision: "fallback", transform: null, runner_up: null, ai: null, answer: null })), ai: "off" });

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.answers = [];
  api.state.taught = [];
  api.state.matcher = null;
  api.state.resolve = fallback;
  api.state.resolveMisses = [];
  api.state.fillRecords = [];
  api.state.bundleVersion++;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved", "je_match_index", "je_resolve_cache", "je_wording_links", "je_answer_queue"]));
});

/** A kept answer: for this page's site (a tick box is ticked only from one), or for every site. */
const kept = (q, answer, url = null) => ({ question_key: url ? `${siteKey(url)}|${normalizeQuestion(q)}` : normalizeQuestion(q), question_text: q, answer });

/** Fill a page with the switch on (or off), and say what Job Catcher did on each box. */
async function fill(path, { on = true, answers = [] } = {}) {
  api.state.matcher = on ? { mode: "on", ai: "off" } : null;
  api.state.answers = answers;
  api.state.bundleVersion++;
  const page = await ext.context.newPage();
  await page.goto(lab.url(path), { waitUntil: "domcontentloaded" });
  await page.locator("form").first().waitFor();
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  // A box decided late (the matcher's server answer) is filled a moment after the press.
  await page.waitForTimeout(1500);
  const { report } = await ext.bg({ type: "scanReport", tabId: await ext.tabIdOf(page) });
  return { page, lines: boxLines(report) };
}

const line = (lines, start) => lines.find((l) => l.startsWith(start)) || "";
const in14Days = () => {
  const d = new Date();
  d.setDate(d.getDate() + 14);
  const p2 = (n) => String(n).padStart(2, "0");
  return { iso: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, mdy: `${p2(d.getMonth() + 1)}/${p2(d.getDate())}/${d.getFullYear()}` };
};

test("Ant Design itself: the switch and the typed date are filled and held by the form; the agreement, the read-only calendar and the slider are the user's", async () => {
  const url = lab.url("/lab/any-box-085/index.html");
  const { page, lines } = await fill("/lab/any-box-085/index.html", { answers: [kept("Are you available for overtime?", "Yes", url), kept("I agree to the privacy policy", "Yes", url)] });
  console.log(lines.join("\n"));
  const data = await page.evaluate(() => window.__formData());
  expect(data.first_name).toBe(PERSON.profile.first_name);
  expect(data.overtime).toBe(true);
  // Never an agreement, whatever was kept for it.
  expect(data.privacy).toBeFalsy();
  expect(line(lines, "I agree to the privacy policy")).toMatch(/left for you \(consent\)/);
  // The start date: the notice period's date, typed in the box's own format, held by the form.
  expect(data.start).toBe(in14Days().iso);
  await expect(page.locator('input[placeholder="MM/DD/YYYY"]')).toHaveValue(in14Days().mdy);
  // Never clicked through a calendar: the read-only one and the slider are listed with why.
  expect(data.interview).toBeNull();
  expect(line(lines, "Preferred interview date")).toMatch(/left for you \(unknown_widget\)/);
  expect(line(lines, "How much travel")).toMatch(/left for you \(unknown_widget\)/);
  await page.close();
  // The record: their shape, never their words.
  await expect.poll(() => api.state.fillRecords.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  const odd = api.state.fillRecords.flatMap((r) => r.boxes || []).filter((b) => b.reason_code === "unknown_widget");
  expect(odd.map((b) => b.driver).sort()).toEqual(["u_div_sl_v", "u_input_ro_r"]);
  expect(JSON.stringify(api.state.fillRecords)).not.toMatch(/interview|travel/i);
});

test("Ant Design itself, the switch off: the drawn boxes are left as they were", async () => {
  const url = lab.url("/lab/any-box-085/index.html");
  const { page, lines } = await fill("/lab/any-box-085/index.html", { on: false, answers: [kept("Are you available for overtime?", "Yes", url)] });
  const data = await page.evaluate(() => window.__formData());
  expect(data.first_name).toBe(PERSON.profile.first_name);
  expect(data.overtime).toBeFalsy();
  expect(lines.some((l) => /unknown_widget/.test(l))).toBe(false);
  await page.close();
});

test("Headless UI and Radix markup: drawn radios, switches and checkboxes filled and read back; 'I agree' and 'I certify' never ticked", async () => {
  const hl = lab.url("/fixtures/headlessui-085.html");
  const a = await fill("/fixtures/headlessui-085.html", { answers: [kept("Which shift do you prefer?", "Night shift"), kept("Are you willing to relocate?", "Yes", hl), kept("I agree to the privacy policy", "Yes", hl)] });
  await expect(a.page.locator("#headlessui-radio-r4")).toHaveAttribute("aria-checked", "true");
  await expect(a.page.locator("#headlessui-radio-r2")).toHaveAttribute("aria-checked", "false");
  await expect(a.page.locator("#headlessui-switch-r6")).toHaveAttribute("aria-checked", "true");
  await expect(a.page.locator("#headlessui-switch-r8")).toHaveAttribute("aria-checked", "false");
  await a.page.close();

  const rx = lab.url("/fixtures/radix-085.html");
  const b = await fill("/fixtures/radix-085.html", { answers: [kept("Can you work weekends?", "Yes", rx), kept("Which languages do you speak?", "English, Spanish"), kept("I certify that the information above is true and complete", "Yes", rx)] });
  console.log(b.lines.join("\n"));
  await expect(b.page.locator("#radix-r2")).toHaveAttribute("aria-checked", "true");
  await expect(b.page.locator("#radix-r6")).toHaveAttribute("aria-checked", "false");
  // One box per drawn checkbox: never its hidden copy too.
  expect(b.lines.filter((l) => l.startsWith("Do you hold a current forklift certification?"))).toHaveLength(1);
  await b.page.close();
});

test("a date in parts, a typed date, an always-open list and a search box: each filled and read back, or left with why", async () => {
  const { mdy } = in14Days();
  const d = await fill("/fixtures/split-date-085.html");
  console.log(d.lines.join("\n"));
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const when = new Date();
  when.setDate(when.getDate() + 14);
  await expect(d.page.locator("#avail_m option:checked")).toHaveText(months[when.getMonth()]);
  await expect(d.page.locator("#avail_d option:checked")).toHaveText(String(when.getDate()));
  await expect(d.page.locator("#avail_y option:checked")).toHaveText(String(when.getFullYear()));
  // A date of birth is only the user's: one box, left for them (the matcher's "you haven't answered this").
  expect(line(d.lines, "Date of birth")).toMatch(/left for you \((sensitive|no_answer|confirm_sensitive)\)/);
  await expect(d.page.locator('select[name="dob_year"]')).toHaveValue("");
  await d.page.close();

  const m = await fill("/fixtures/mui-085.html");
  await expect(m.page.locator("#mui-start")).toHaveValue(mdy);
  expect(line(m.lines, "Expected graduation date")).toMatch(/left for you \(unknown_widget\)/);
  await m.page.close();

  const r = await fill("/fixtures/aria-085.html", { answers: [kept("Where would you like to work?", "Hybrid"), kept("School", "Fernwick State University"), kept("Certification", "Certified Fleet Manager")] });
  console.log(r.lines.join("\n"));
  await expect(r.page.locator("#opt-hybrid")).toHaveAttribute("aria-selected", "true");
  await expect(r.page.locator("#school")).toHaveValue("Fernwick State University");
  // Suggestions showed, none of them the answer: nothing typed is left behind.
  await expect(r.page.locator("#cert")).toHaveValue("");
  expect(line(r.lines, "How much travel")).toMatch(/unknown_widget/);
  await r.page.close();
});
