// @vitest-environment happy-dom
// 074 B "panel you can trust": the pure rules behind the panel fixes, from
// the 0.77.0 tester's real run (Grok, 2026-12-11). The private recordings in
// test/real-private/ are read when present (git-ignored; skipped in CI).
// Invented companies and places only.
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { aiAskable } from "../src/autofill/classify/aiPacket.js";
import { hasValue } from "../src/autofill/widgets.js";
import { extractJob } from "../src/extract/index.js";
import { cleanLocation } from "../src/extract/util.js";

const PRIVATE = join(dirname(fileURLToPath(import.meta.url)), "real-private");
const recording = (prefix) => {
  if (!existsSync(PRIVATE)) return null;
  const f = readdirSync(PRIVATE).find((n) => n.startsWith(prefix) && n.endsWith(".json"));
  return f ? JSON.parse(readFileSync(join(PRIVATE, f), "utf8")) : null;
};
const parse = (html) => new DOMParser().parseFromString(html, "text/html");

describe("7: a posting's placeholder place is no place", () => {
  // iCIMS's job data for a remote job (the tester's Peraton posting saved as
  // "UNAVAILABLE, UNAVAILABLE, US").
  const icims = (extra = "") =>
    parse(`<h1 class="iCIMS_Header">Field Services Technician</h1>
      <script type="application/ld+json">{"@type":"JobPosting","title":"UNAVAILABLE","hiringOrganization":{"name":"Northwind Example"},"jobLocation":{"address":{"addressLocality":"UNAVAILABLE","addressRegion":"UNAVAILABLE","addressCountry":"US"}}${extra}}</script>`);

  it("UNAVAILABLE / N/A / TBD parts are left out", () => {
    expect(cleanLocation("UNAVAILABLE, UNAVAILABLE, US")).toBe("US");
    expect(cleanLocation("N/A, TBD, Canada")).toBe("Canada");
    expect(cleanLocation("Harborview, OR; UNAVAILABLE, UNAVAILABLE")).toBe("Harborview, OR");
    expect(cleanLocation("UNAVAILABLE")).toBe("");
    // A real place stays as it is.
    expect(cleanLocation("Harborview, OR, US")).toBe("Harborview, OR, US");
  });

  it("the saved job's place: 'US', and 'Remote, US' when the posting says remote", () => {
    const url = "https://careers-northwind.icims.com/jobs/1/field-services-technician/job";
    expect(extractJob(icims(), url).location).toBe("US");
    const remote = extractJob(icims(`,"jobLocationType":"TELECOMMUTE"`), url);
    expect(remote.location).toBe("Remote, US");
    expect(remote.is_remote).toBe(true);
  });
});

describe("1: the AI is never asked for a sign-in name or a social link", () => {
  const box = (question, hints = {}) => ({ kind: "text", question, options: [], hints: { id: "x", name: "x", ...hints } });
  it("iCIMS 'Login' (autocomplete=username) and Lever 'Twitter URL' stay the user's", () => {
    expect(aiAskable(box("Login", { autocomplete: "username", id: "PersonProfileFields.Login" }))).toBe(false);
    expect(aiAskable(box("Twitter URL"))).toBe(false);
    expect(aiAskable(box("GitHub profile"))).toBe(false);
    // A real work question still goes.
    expect(aiAskable(box("License/Cert Type"))).toBe(true);
  });

  it("the tester's Lever page: 'Twitter URL' was a box the rules left (the AI's only question there)", () => {
    const rec = recording("1212-070527");
    if (!rec) return; // private recording not here (CI)
    const tw = rec.frames[0].boxes.find((b) => b.label === "Twitter URL");
    expect(tw).toMatchObject({ kind: "text", decision: "not a profile question" });
  });
});

describe("6: Ashby's résumé box: a file shown attached is not 'still empty'", () => {
  // The tester's SugarAI page (saved before the upload), at its real Ashby
  // markup; after the upload Ashby empties its file box and shows, in the
  // same part (Grok's page dump): the file's name, "Delete file", "Replace".
  const page = () => {
    const rec = recording("1212-070105");
    if (!rec) return null;
    const doc = parse(rec.frames[0].html);
    const el = doc.getElementById("_systemfield_resume");
    return { doc, el, field: { kind: "file", el, question: "Resume", hints: { required: true } } };
  };

  it("before the upload: empty (the drop zone's 'Upload file' is no file)", () => {
    const p = page();
    if (!p) return; // private recording not here (CI)
    expect(p.el.closest(".ashby-application-form-input-file")).toBeTruthy();
    expect(hasValue(p.field)).toBe(false);
  });

  it("after Ashby read it: 'Resume.pdf · Delete file · Replace' holds the résumé", () => {
    const p = page();
    if (!p) return;
    const zone = p.el.closest(".ashby-application-form-input-file");
    zone.querySelector(".ashby-application-form-input-file-dropzone")?.remove();
    zone.insertAdjacentHTML("beforeend", `<div><p>Wren_Calloway_Resume.pdf</p><button type="button" aria-label="Delete file"></button></div><div><button type="button">Replace</button><p>or drag and drop here</p></div>`);
    expect(p.el.files?.length || 0).toBe(0);
    expect(hasValue(p.field)).toBe(true);
  });

  it("another box's file never counts (the autofill-from-résumé box above it)", () => {
    const p = page();
    if (!p) return;
    const other = p.doc.querySelector(".ashby-application-form-autofill-input-root input[type=file]");
    expect(other).toBeTruthy();
    expect(hasValue({ kind: "file", el: other, question: "Autofill from resume", hints: {} })).toBe(false);
  });
});
