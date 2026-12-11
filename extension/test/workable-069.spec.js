// @vitest-environment happy-dom
// Workable (069 C, the Dec 10 tester): Fill and Apply for me left a required
// Yes/No question empty and said nothing, and Apply for me attached no résumé
// to Workable's "Import resume from" area. The page is a minimal hand-made
// copy (test/fixtures/workable-apply-069.html): no saved Workable page exists,
// so the live page still needs the tester to confirm.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { isResumeUpload } from "../src/autofill/resolve.js";
import { collectFields } from "../src/autofill/scan.js";
import { createSession } from "../src/autofill/session.js";
import { stepBoxes } from "../src/autofill/stepSheet.js";
import { FILE_WAITS, readField } from "../src/autofill/widgets.js";

const here = dirname(fileURLToPath(import.meta.url));
const load = () => new DOMParser().parseFromString(readFileSync(join(here, "fixtures", "workable-apply-069.html"), "utf8"), "text/html");
// What the page draws (happy-dom draws nothing): an inline display:none hides.
const visible = (el) => {
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) if (/display:\s*none/.test(n.getAttribute("style") || "")) return false;
  return true;
};
const PROFILE = { first_name: "Wren", last_name: "Calloway", phone: "503-555-0100" };
const EMAIL = "wren@example.com";
const resumeFile = () => new File(["%PDF-1.4 r"], "Wren_Calloway_Resume.pdf", { type: "application/pdf" });
const copy = () => ({ values: profileValues(PROFILE, EMAIL), answers: [], resumeFile: resumeFile() });
const DAILY = /Daily Drop/;

async function fill(doc) {
  const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible });
  const c = copy();
  await s.uploadResume(c);
  await s.fillKnown(c);
  return s;
}

beforeEach(() => Object.assign(FILE_WAITS, { listMs: 300, stepMs: 20 }));

describe("Workable: the required Yes/No question", () => {
  it("is read as required: the '*' is on its legend, not on Yes or No", () => {
    const q = collectFields(load(), { visible }).find((f) => DAILY.test(f.question));
    expect(q?.kind).toBe("radio");
    expect(q.hints.required).toBe(true);
  });

  it("left empty after Fill, it is listed for the user as required (once)", async () => {
    const s = await fill(load());
    const r = s.report();
    const rows = [...r.need_you, ...r.check].filter((c) => DAILY.test(c.label));
    expect(rows, JSON.stringify(r)).toHaveLength(1);
    expect(rows[0].required).toBe(true);
  }, 20000);

  it("answered on the page, it is no longer listed", async () => {
    const doc = load();
    const s = await fill(doc);
    doc.querySelector('input[name="QA_10501"][value="false"]').checked = true;
    expect(s.report().check.some((c) => DAILY.test(c.label))).toBe(false);
  }, 20000);

  it("Apply for me's step sheet says it's required and empty, so the run stops for it", async () => {
    const doc = load();
    const s = await fill(doc);
    const rows = stepBoxes(collectFields(doc, { visible }), readField, s.report());
    const row = rows.find((x) => DAILY.test(x.q));
    expect(row).toMatchObject({ required: true, a: "" });
  }, 20000);
});

describe("every required box still empty after a fill is said", () => {
  // A required box Job Catcher leaves quietly (a "preferred name" tick with no
  // preferred name in the profile): once the fill is done and it is still
  // empty, it's under Check these as "Required, still empty".
  const page = () =>
    new DOMParser().parseFromString(
      `<form><label for="fn">First name</label><input id="fn">
        <label><input type="checkbox" id="pref" required> I have a preferred name *</label></form>`,
      "text/html",
    );

  it("is listed under Check these as 'Required, still empty'", async () => {
    const s = await fill(page());
    const r = s.report();
    const row = r.check.find((c) => /preferred name/i.test(c.label));
    expect(row, JSON.stringify(r)).toMatchObject({ note: "Required, still empty", required: true, value: "", want: "" });
    expect(r.need_you.some((n) => /preferred name/i.test(n.label))).toBe(false);
  }, 20000);

  it("a box that shows up after the fill (the next step) waits for its own fill", async () => {
    const doc = new DOMParser().parseFromString(`<form><label for="fn">First name</label><input id="fn"></form>`, "text/html");
    const s = await fill(doc);
    doc.querySelector("form").insertAdjacentHTML("beforeend", `<label><input type="checkbox" id="pref" required> I have a preferred name *</label>`);
    expect(s.report().check).toEqual([]);
    await s.fillKnown(copy());
    expect(s.report().check.map((c) => c.note)).toEqual(["Required, still empty"]);
  }, 20000);

  it("never before a fill, and never once it's answered", async () => {
    const doc = page();
    const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible });
    expect(s.report().check).toEqual([]);
    await s.fillKnown(copy());
    doc.querySelector("#pref").checked = true;
    expect(s.report().check.some((c) => /preferred name/i.test(c.label))).toBe(false);
  }, 20000);
});

describe("Workable: the 'Import resume from' area", () => {
  it("its hidden file input is the résumé box", () => {
    const box = collectFields(load(), { visible }).find((f) => f.kind === "file");
    expect(box?.el.id).toBe("input_files_input");
    expect(isResumeUpload(box)).toBe(true);
  });

  it("a fill attaches the résumé there", async () => {
    const doc = load();
    const s = await fill(doc);
    expect(doc.querySelector("#input_files_input").files[0]?.name).toBe("Wren_Calloway_Resume.pdf");
    expect(s.report().resume).not.toBe("no_box");
  }, 20000);
});
