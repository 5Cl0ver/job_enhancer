// SmartRecruiters (spec 054 A3, A4): the résumé goes in the form's own Resume
// box (inside the site's drop-zone component), never the "Easy Apply" box
// above it that rewrites the whole form from a file; Experience and Education
// that only offer an "Add" button are listed for the user with a reason.
//
// - Public: test/real/smartrecruiters-054a-1.html, cut from the tester's
//   recorded page (tags, attributes and data-test names kept; every word,
//   name and company invented).
// - Private: the tester's own recording of the same page
//   (test/real-private/1204-205548-…, git-ignored); skipped when it's missing.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { PUBLIC_DIR, boxLines, privateRecordings, servePage } from "./support/real-pages.js";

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

test.describe.configure({ timeout: 90_000 });

const HISTORY = {
  work: [
    { title: "Field Technician", company: "Tidewell Labs", location: "Harborview, OR", start_month: 3, start_year: 2021, end_month: null, end_year: null, current: true, description: "" },
    { title: "Help Desk Analyst", company: "Bramble & Finch", location: "", start_month: 6, start_year: 2018, end_month: 2, end_year: 2021, current: false, description: "" },
  ],
  education: [{ school: "Harborview Community College", degree: "Associate", field_of_study: "Electronics", start_year: 2016, end_year: 2018 }],
  skills: [],
  certifications: [],
  websites: [],
};

/** Fill one page at its address; what Job Catcher did, and the files in each box. */
async function fill(real) {
  api.reset();
  api.state.history = HISTORY;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill", "je_autofill_pending", "je_autofill_saved"]));
  const undo = await servePage(ext.context, real, api.url);
  const page = await ext.context.newPage();
  try {
    await page.goto(real.url, { waitUntil: "domcontentloaded" });
    const res = await ext.autofill(page);
    expect(res.ok, res.problem).toBe(true);
    const tabId = await ext.tabIdOf(page);
    const { report } = await ext.bg({ type: "scanReport", tabId });
    const session = await ext.bg({ type: "getFillSession", tabId });
    // The file in each upload box, by its id (the boxes live in shadow roots).
    const files = await page.evaluate(() => {
      const out = {};
      const walk = (root) => {
        for (const el of root.querySelectorAll("*")) {
          if (el.matches("input[type=file]")) out[el.id] = el.files?.[0]?.name || "";
          if (el.shadowRoot) walk(el.shadowRoot);
        }
      };
      walk(document);
      return out;
    });
    return { boxes: boxLines(report), need: Object.values(session?.frames || {}).flatMap((f) => f?.need_you || []), files };
  } finally {
    await page.close();
    await undo();
  }
}

function check(out) {
  console.log(out.boxes.join("\n"));
  // A3: the résumé is in the Resume box; the Easy Apply box is left alone.
  expect(out.files["spl-dropzone-file-input-1"]).toBe("wren-calloway.pdf");
  expect(out.files["spl-dropzone-file-input-2"]).toBe("");
  // A4: Experience and Education, Add-only here, are listed with a reason.
  const added = out.need.filter((n) => n.reason === "add_entries").map((n) => n.label);
  expect(added).toEqual(["Experience", "Education"]);
  for (const n of out.need.filter((x) => x.reason === "add_entries")) expect(n.note).toMatch(/your résumé has \d/i);
}

test("SmartRecruiters (public page cut from the real one): résumé attached, Add-only sections listed", async () => {
  const file = join(PUBLIC_DIR, "smartrecruiters-054a-1.html");
  const html = readFileSync(file, "utf8");
  const url = /real-page ats=\S+ url=(\S+)/.exec(html)[1];
  check(await fill({ url, frames: [{ url, html }] }));
});

test("SmartRecruiters (the tester's recording): résumé attached, Add-only sections listed", async () => {
  const real = privateRecordings().find((r) => /smartrecruiters/.test(r.name));
  test.skip(!real, "The tester's SmartRecruiters recording isn't in test/real-private/.");
  check(await fill(real));
});
