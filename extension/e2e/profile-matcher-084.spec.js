// Spec 084 (T030): Job Catcher's new path in real Chromium, with the real
// panel and the fake server. The answer matcher is on only when the bundle
// says so (fake-api.js `state.matcher`); the server's resolve is stubbed here
// box by box, except on the look-alike page, which the server's own rules
// answer (replayed from test/real/resolve_084.json, as the real pages are).
//   - "Which is this?": an unsure box is left, its two fields offered; a pick
//     fills it from the profile, the fill record says `chosen`, and the
//     wording is linked as the user's own (`linked_by: you`).
//   - The legacy layer (D52): a box the server leaves at `fallback`, and every
//     box of a call that failed, is filled by today's path, recorded `legacy`.
//   - Shadow (D42): the page fills exactly as with the switch off; the
//     comparison asks the server without the AI and sends one report, with
//     no value in it, and nothing more.
//   - The look-alike page (test/fixtures/look-alikes-084.html): every box is
//     left with a reason, none filled; the "I confirm" box is "You fill this one".
// Invented applicant only.
import { test, expect } from "@playwright/test";
import { PERSON, startFakeApi } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { launchExtension } from "./support/launch.js";
import { openList } from "./support/panel.js";
import { boxLines, servePage } from "./support/real-pages.js";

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

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.answers = [];
  api.state.taught = [];
  api.state.matcher = null;
  api.state.resolve = null;
  api.state.resolveMisses = [];
  api.state.profileSaves = [];
  api.state.shadowReports = [];
  api.state.fillRecords = [];
  api.state.bundleVersion++;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved", "je_match_index", "je_resolve_cache", "je_wording_links", "je_answer_queue"]));
});

const URL_ = "https://jobs.larkspur.example/apply/field-tech";
const HOME = "Where do you call home?";
const LINKEDIN = "Link to your LinkedIn";
const SHOE = "Shoe size";
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Apply: Field Service Technician at Larkspur</title></head><body>
<h1>Field Service Technician</h1><p>Larkspur · Harborview, OR</p>
<form id="application" action="/thanks" method="post">
  <label for="fn">First name</label><input id="fn" name="fn" type="text">
  <label for="em">Email</label><input id="em" name="em" type="email">
  <label for="home">${HOME}</label><input id="home" name="home" type="text">
  <label for="li">${LINKEDIN}</label><input id="li" name="li" type="text">
  <label for="shoe">${SHOE}</label><input id="shoe" name="shoe" type="text">
  <button type="submit">Submit application</button>
</form></body></html>`;

/** The server's word per question (the boxes the local index leaves). */
const SAYS = {
  [HOME]: { field_key: "address.city", layer: "near", score: 0.86, decision: "ask", runner_up: "address.location" },
  [LINKEDIN]: { field_key: null, layer: null, score: 0, decision: "fallback" },
  [SHOE]: { field_key: null, layer: null, score: 0, decision: "fallback" },
};
const stubbed = (b) => ({
  matches: b.questions.map((q) => ({ id: q.id, transform: null, runner_up: null, ai: null, answer: null, ...(SAYS[q.text] || { field_key: null, layer: null, score: 0, decision: "fallback" }) })),
  ai: "off",
});

let unserve = null;
test.afterEach(async () => {
  await unserve?.();
  unserve = null;
});

async function openPage() {
  await unserve?.();
  unserve = await servePage(ext.context, { frames: [{ url: URL_, html: PAGE }] }, api.url);
  const page = await ext.context.newPage();
  await page.goto(URL_, { waitUntil: "domcontentloaded" });
  return page;
}

async function panelFor(page) {
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 400, height: 1100 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  return panel;
}

/** Every box of the press's fill records (said when the page goes). */
async function recordBoxes() {
  await expect.poll(() => api.state.fillRecords.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  return api.state.fillRecords.flatMap((r) => r.boxes || []);
}

test("Which is this?: an unsure box is left with its two fields; a pick fills it, is recorded as chosen and linked as the user's", async () => {
  api.state.matcher = { mode: "on", ai: "off" };
  api.state.resolve = stubbed;
  const page = await openPage();
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  // The index's own wordings at once, today's path for what the server left.
  await expect(page.locator("#fn")).toHaveValue(PERSON.profile.first_name);
  await expect(page.locator("#em")).toHaveValue(PERSON.email);
  await expect(page.locator("#li")).toHaveValue(PERSON.profile.linkedin_url, { timeout: 10_000 });
  await expect(page.locator("#home")).toHaveValue("");
  // Only the boxes the index didn't know went to the server, with the page's details and no value.
  const [call] = api.calls("/v1/profile/resolve");
  expect(call.body.questions.map((q) => q.text).sort()).toEqual([HOME, LINKEDIN, SHOE].sort());
  expect(JSON.stringify(call.body)).not.toContain(PERSON.profile.first_name);

  const panel = await panelFor(page);
  await openList(panel, /^Need you/);
  const row = panel.getByRole("listitem").filter({ hasText: HOME });
  await expect(row).toContainText("Not sure which answer this asks for", { timeout: 8000 });
  await row.getByRole("button", { name: "Which is this?" }).click();
  const chooser = row.getByTestId("which-is-this");
  await expect(chooser.getByRole("button", { name: "City" })).toBeVisible();
  await expect(chooser.getByRole("button", { name: "Where you are based" })).toBeVisible();
  await expect(chooser.getByRole("button", { name: "Something else" })).toBeVisible();
  await chooser.getByRole("button", { name: "City" }).click();
  await expect(page.locator("#home")).toHaveValue(PERSON.profile.city, { timeout: 8000 });

  // Moving on (the page's Submit): the wording is linked to the field the user picked.
  await panel.close();
  await page.locator("#application button[type=submit]").click();
  await expect
    .poll(() => api.state.profileSaves.filter((s) => s.path === "/v1/profile/wordings").map((s) => s.body), { timeout: 15_000 })
    .toContainEqual(expect.objectContaining({ field_key: "address.city", linked_by: "you" }));
  // No value goes with a link.
  for (const s of api.state.profileSaves.filter((x) => x.path === "/v1/profile/wordings")) expect(JSON.stringify(s.body)).not.toContain(PERSON.profile.city);
  await page.close();
  const boxes = await recordBoxes();
  expect(boxes).toContainEqual(expect.objectContaining({ field_key: "address.city", match_layer: "chosen" }));
  expect(boxes).toContainEqual(expect.objectContaining({ field_key: "contact.first_name", match_layer: "catalog_example" }));
  expect(boxes).toContainEqual(expect.objectContaining({ meaning: "linkedin_url", match_layer: "legacy" }));
});

test("the legacy layer: a failed resolve call leaves nothing behind today's path, recorded as legacy", async () => {
  api.state.matcher = { mode: "on", ai: "off" };
  api.override("/v1/profile/resolve", { status: 500, body: { detail: "down" } });
  const page = await openPage();
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  await expect(page.locator("#fn")).toHaveValue(PERSON.profile.first_name);
  await expect(page.locator("#li")).toHaveValue(PERSON.profile.linkedin_url, { timeout: 10_000 });
  await expect(page.locator("#shoe")).toHaveValue("");
  expect(api.calls("/v1/profile/resolve").length).toBeGreaterThanOrEqual(1);
  await page.close();
  const boxes = await recordBoxes();
  expect(boxes).toContainEqual(expect.objectContaining({ meaning: "linkedin_url", match_layer: "legacy" }));
  expect(boxes).toContainEqual(expect.objectContaining({ field_key: "contact.first_name", match_layer: "catalog_example" }));
});

test("shadow: the page fills exactly as with the switch off; the comparison asks without the AI and sends one report, no value", async () => {
  // The switch off: today's fill, as the reference.
  const values = async (page) => Promise.all(["#fn", "#em", "#home", "#li", "#shoe"].map((s) => page.locator(s).inputValue()));
  const off = await openPage();
  expect((await ext.autofill(off)).ok).toBe(true);
  await expect(off.locator("#li")).toHaveValue(PERSON.profile.linkedin_url, { timeout: 10_000 });
  const today = await values(off);
  await off.close();
  expect(api.calls("/v1/profile/resolve")).toHaveLength(0);
  expect(api.calls("/v1/profile/match-index")).toHaveLength(0);

  api.state.matcher = { mode: "shadow", ai: "on" };
  api.state.resolve = stubbed;
  api.state.fillRecords = [];
  api.state.bundleVersion++;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill"]));
  const page = await openPage();
  expect((await ext.autofill(page)).ok).toBe(true);
  await expect(page.locator("#li")).toHaveValue(PERSON.profile.linkedin_url, { timeout: 10_000 });
  // The comparison runs after the fill, asking the server without the AI.
  await expect.poll(() => api.calls("/v1/profile/resolve").length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
  expect(await values(page)).toEqual(today);
  for (const c of api.calls("/v1/profile/resolve")) expect(c.body.ai).toBe(false);
  // One report for the page (PR 4), with no value in it; nothing saved the new way.
  await expect.poll(() => api.state.shadowReports.length, { timeout: 10_000 }).toBe(1);
  await page.waitForTimeout(1000);
  expect(api.calls("/v1/profile/matcher-shadow")).toHaveLength(1);
  const [report] = api.state.shadowReports;
  expect(Object.keys(report).sort()).toEqual(["boxes", "extension_version", "host", "system"]);
  expect(report.host).toBe(""); // the host often names the company: never sent
  expect(report.boxes.length).toBeGreaterThan(0);
  for (const b of report.boxes) expect(Object.keys(b).sort()).toEqual(["agree", "cleaned", "decision", "field_key", "kind", "layer", "legacy", "score"]);
  const sent = JSON.stringify(report);
  for (const v of [PERSON.profile.first_name, PERSON.profile.last_name, PERSON.email, PERSON.profile.linkedin_url]) expect(sent).not.toContain(v);
  expect(api.state.profileSaves).toEqual([]);
  await page.close();
  // The fill records are today's: no field or layer of the matcher in them.
  const boxes = await recordBoxes();
  expect(boxes.some((b) => "match_layer" in b || "field_key" in b)).toBe(false);
});

test("the look-alike page: every box is left with a reason and none is filled; the I confirm box is the user's", async () => {
  api.state.matcher = { mode: "on", ai: "off" };
  const page = await ext.context.newPage();
  await page.goto(lab.url("/fixtures/look-alikes-084.html"));
  const res = await ext.autofill(page);
  expect(res.ok, res.problem).toBe(true);
  expect(res.filled).toBe(0);
  // Nothing in any box.
  const held = await page.evaluate(() =>
    [...document.querySelectorAll("#application input, #application select")].filter((el) => (el.type === "radio" || el.type === "checkbox" ? el.checked : el.value)).map((el) => el.name),
  );
  expect(held).toEqual([]);
  const tabId = await ext.tabIdOf(page);
  const { report } = await ext.bg({ type: "scanReport", tabId });
  const lines = boxLines(report);
  console.log(`\nlook-alikes-084 with the matcher on · filled ${res.filled}, left ${res.need}\n${lines.map((l) => `  - ${l}`).join("\n")}`);
  expect(lines.length).toBe(15);
  // Each one left, and why: the panel's reason or today's.
  for (const l of lines) expect(l).toMatch(/ \| (left for you \(\w+\)|would leave: \w+)/);
  expect(lines.find((l) => l.startsWith("I confirm I am authorized"))).toMatch(/left for you \(never_fill\)$/);
  expect(api.state.resolveMisses, "test/real/resolve_084.json lacks these questions: run with REAL_RESOLVE=update").toEqual([]);
  const panel = await panelFor(page);
  await openList(panel, /^Need you/);
  await expect(panel.getByRole("listitem").filter({ hasText: "I confirm I am authorized" })).toContainText("You fill this one", { timeout: 8000 });
  await Promise.all([panel.close(), page.close()]);
});
