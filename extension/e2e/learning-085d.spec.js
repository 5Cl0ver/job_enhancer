// Spec 085-D (C, Learning) on the answer matcher's path (084), in real
// Chromium with the real panel and the fake server, which keeps what the new
// path saves as the server does (fake-api.js `keepSaves`):
//   - a correction on one site, tapped in "Update your profile?", fills a
//     different wording of the same field on another site;
//   - a new question answered on one site fills by itself on another;
//   - a sensitive answer typed on one site waits for the tap: it is never
//     filled on another site until the user says so.
// (Today's path has its own: learn-everywhere.spec.js.) Invented applicant only.
import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { APPLICANT_084, PERSON, startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { servePage } from "./support/real-pages.js";

let api;
let ext;
let index0;
const FIELDS = JSON.parse(readFileSync(APPLICANT_084, "utf8")).fields;

test.describe.configure({ timeout: 120_000 });

test.beforeAll(async () => {
  api = await startFakeApi();
  index0 = api.state.matchIndex;
  ext = await launchExtension({ apiUrl: api.url });
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

let unserve = null;
test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.answers = [];
  api.state.taught = [];
  api.state.matcher = { mode: "on", ai: "off" };
  api.state.fields = structuredClone(FIELDS);
  api.state.matchIndex = index0;
  api.state.keepSaves = true;
  api.state.resolve = unknownForShift;
  api.state.profileSaves = [];
  api.state.fillRecords = [];
  api.state.bundleVersion++;
  await ext.worker.evaluate(() =>
    chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved", "je_match_index", "je_resolve_cache", "je_wording_links", "je_answer_queue"]),
  );
  unserve = await servePage(ext.context, { frames: [{ url: X_URL, html: X_PAGE }, { url: Y_URL, html: Y_PAGE }] }, api.url);
});

test.afterEach(async () => {
  await unserve?.();
  unserve = null;
});

const SHIFT = "Which shift suits you best?";
/** The server's word: the shift question is no field's (a new question); anything else, today's path. */
function unknownForShift(b) {
  return {
    matches: b.questions.map((q) => ({ id: q.id, transform: null, runner_up: null, ai: null, answer: null, ...(q.text === SHIFT ? { field_key: null, layer: null, score: 0, decision: "unknown" } : { field_key: null, layer: null, score: 0, decision: "fallback" }) })),
    ai: "off",
  };
}

const group = (name, legend, choices) =>
  `  <fieldset><legend>${legend}</legend>${choices.map((c, n) => `<label><input type="radio" name="${name}" id="${name}${n}" value="${c}"> ${c}</label>`).join("")}</fieldset>`;
const VETERAN = ["I am a protected veteran", "I am not a protected veteran", "I decline to answer"];
const form = (title, boxes) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>
<h1>${title}</h1>
<form id="application" action="/thanks" method="post">
${boxes.map(([id, label, choices]) => (choices ? group(id, label, choices) : `  <label for="${id}">${label}</label><input id="${id}" name="${id}" type="text">`)).join("\n")}
  <button type="submit">Submit application</button>
</form></body></html>`;

const X_URL = "https://jobs.larkspur.example/apply/field-tech";
const X_PAGE = form("Apply: Field Service Technician at Larkspur", [
  ["fn", "First name"],
  ["phone", "Phone number"],
  ["shift", SHIFT],
  ["vet", "Protected veteran status", VETERAN],
]);
// Another company's site: the same fields, asked in other words.
const Y_URL = "https://careers.ospreyworks.example/jobs/7/apply";
const Y_PAGE = form("Apply: Line Technician at Osprey Works", [
  ["given", "First name"],
  ["mobile", "Mobile number"],
  ["shift", SHIFT],
  ["vet", "Veteran status", VETERAN],
]);

async function open(url) {
  const page = await ext.context.newPage();
  await page.goto(url, { waitUntil: "domcontentloaded" });
  return page;
}

async function panelFor(page) {
  const panel = await ext.context.newPage();
  await panel.setViewportSize({ width: 400, height: 1100 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${await ext.tabIdOf(page)}`);
  return panel;
}

/** A fresh copy of the profile for the next fill (the bundle is asked again). */
async function freshCopy() {
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill"]));
}

test("a correction on one site, tapped in Update your profile?, fills another wording of the field on another site", async () => {
  const x = await open(X_URL);
  expect((await ext.autofill(x)).ok).toBe(true);
  await expect(x.locator("#phone")).toHaveValue(PERSON.profile.phone);
  await x.locator("#phone").fill("555-010-9911");
  await x.evaluate(() => window.dispatchEvent(new Event("pagehide")));

  // A changed answer is never saved by itself (D49): it waits for the tap.
  const panel = await panelFor(x);
  await expect(panel.getByText("Update your profile?")).toBeVisible({ timeout: 10_000 });
  await expect(panel.locator("label").filter({ hasText: "555-010-9911" }).locator("input[type=checkbox]")).toBeVisible();
  expect(api.state.profileSaves.filter((s) => s.path === "/v1/profile/fields/contact.phone")).toEqual([]);
  await panel.getByRole("button", { name: "Save to my profile" }).click();
  await expect.poll(() => api.state.fields["contact.phone"]?.value, { timeout: 10_000 }).toBe("555-010-9911");
  await Promise.all([x.close(), panel.close()]);

  await freshCopy();
  const y = await open(Y_URL);
  expect((await ext.autofill(y)).ok).toBe(true);
  await expect(y.locator("#mobile")).toHaveValue("555-010-9911");
  await expect(y.locator("#given")).toHaveValue(PERSON.profile.first_name);
  await y.close();
});

test("a new question answered on one site fills by itself on another; a sensitive answer typed there waits for the tap", async () => {
  const x = await open(X_URL);
  expect((await ext.autofill(x)).ok).toBe(true);
  await expect(x.locator("#fn")).toHaveValue(PERSON.profile.first_name);
  await expect(x.locator("#shift")).toHaveValue("");
  await expect(x.locator("input[name=vet]:checked")).toHaveCount(0);
  await x.locator("#shift").fill("Nights");
  await x.locator("#vet1").click();
  await x.evaluate(() => window.dispatchEvent(new Event("pagehide")));

  // The new question is saved at once, for every site.
  await expect
    .poll(() => api.state.profileSaves.filter((s) => s.path === "/v1/profile/form-answers").flatMap((s) => s.body.items.map((i) => i.value)), { timeout: 15_000 })
    .toContain("Nights");
  // The sensitive one waits in the panel; nothing about it went to the server.
  const panel = await panelFor(x);
  // 090 FR-108: a first sensitive answer asks "Save for next time?".
  await expect(panel.getByText("Save for next time?")).toBeVisible({ timeout: 10_000 });
  // Its row in that card: a tick box beside the answer.
  await expect(panel.locator("label").filter({ hasText: "I am not a protected veteran" }).locator("input[type=checkbox]")).toBeVisible();
  const sent = JSON.stringify(api.state.profileSaves);
  expect(sent).not.toContain("protected veteran");
  expect(api.state.fields["selfid.veteran"]).toBeUndefined();
  await Promise.all([x.close(), panel.close()]);

  await freshCopy();
  const y = await open(Y_URL);
  expect((await ext.autofill(y)).ok).toBe(true);
  await expect(y.locator("#shift")).toHaveValue("Nights");
  await expect(y.locator("input[name=vet]:checked")).toHaveCount(0);
  await y.close();
});
