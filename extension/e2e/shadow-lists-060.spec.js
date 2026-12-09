// Spec 060 D: dropdowns drawn by web components inside open shadow roots
// (test/lab/shadow-lists-060.html, the structure some applicant systems use):
// the box a person presses is a div with role="button" and aria-expanded in
// the component's shadow root, its choices custom elements with
// role="option" in a pane hidden until it's pressed (sometimes moved into
// another component while open).
//
// Such a box is read as a list, filled from the profile and read back; when
// its choice isn't there, or the list can't be opened, it is listed under
// Need you — never missing, never "Filled". Real Chromium, the real
// extension, the fake server. Invented applicant only.
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { launchExtension } from "./support/launch.js";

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
  api.state.answers = [];
  api.state.taught = [];
  api.state.bundleVersion++;
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved"]);
    await chrome.storage.sync.set({ je_super: false }); // one press per test
  });
});

/** Press Autofill on the lab page; what the page holds and what Job Catcher says about each box. */
async function fill(query = "") {
  const page = await ext.context.newPage();
  await page.goto(lab.url(`/lab/shadow-lists-060.html${query}`));
  expect((await ext.autofill(page)).ok).toBe(true);
  const tabId = await ext.tabIdOf(page);
  const { report } = await ext.bg({ type: "scanReport", tabId });
  const s = await ext.bg({ type: "getFillSession", tabId });
  const frames = Object.values(s?.frames || {});
  return {
    page,
    data: await page.evaluate(() => window.__formData()),
    open: await page.evaluate(() => window.__open()),
    boxes: (report?.frames || []).flatMap((f) => f.fields || []),
    filled: frames.flatMap((f) => f.entries || []),
    need: frames.flatMap((f) => f.need_you || []),
  };
}

const labelled = (list, re) => list.filter((x) => re.test(x.label || ""));

test("a list inside shadow roots is read, filled from the profile and read back", async () => {
  const { page, data, open, boxes, filled, need } = await fill();
  // Read: each list once, by its question; its own filter box is never a question.
  expect(labelled(boxes, /^State \/ Territory$/).map((b) => b.kind)).toEqual(["combobox"]);
  expect(labelled(boxes, /^Country$/).map((b) => b.kind)).toEqual(["combobox"]);
  expect(labelled(boxes, /^Preferred shift$/).map((b) => b.kind)).toEqual(["combobox"]);
  expect(labelled(boxes, /filter your options/i)).toEqual([]);
  // Filled: the profile's state, and its country from a pane moved elsewhere while open.
  expect(data.state).toBe("OR");
  expect(data.country).toBe("US");
  expect(labelled(filled, /^State \/ Territory$/).map((e) => e.value)).toEqual(["OR - Oregon"]);
  expect(labelled(filled, /^Country$/).map((e) => e.value)).toEqual(["United States"]);
  expect(labelled(need, /^(State|Country)/)).toEqual([]);
  // A question the profile can't answer: listed for the user, nothing chosen.
  expect(data.shift).toBe("");
  expect(labelled(need, /^Preferred shift$/)).toHaveLength(1);
  expect(labelled(filled, /^Preferred shift$/)).toEqual([]);
  // Every list is closed again.
  expect(open).toBe(0);
  await page.close();
});

test("the profile's state isn't in the list: listed under Need you, nothing chosen", async () => {
  const { page, data, open, boxes, filled, need } = await fill("?missing=1");
  expect(labelled(boxes, /^State \/ Territory$/).map((b) => b.kind)).toEqual(["combobox"]);
  expect(data.state).toBe("");
  expect(labelled(filled, /^State \/ Territory$/)).toEqual([]);
  expect(labelled(need, /^State \/ Territory$/)).toHaveLength(1);
  expect(open).toBe(0);
  await page.close();
});

test("a list that won't open: listed under Need you, never Filled", async () => {
  const { page, data, boxes, filled, need } = await fill("?stuck=1");
  expect(labelled(boxes, /^State \/ Territory$/).map((b) => b.kind)).toEqual(["combobox"]);
  expect(data.state).toBe("");
  expect(labelled(filled, /^State \/ Territory$/)).toEqual([]);
  expect(labelled(need, /^State \/ Territory$/)).toHaveLength(1);
  // The other lists are still filled.
  expect(data.country).toBe("US");
  await page.close();
});
