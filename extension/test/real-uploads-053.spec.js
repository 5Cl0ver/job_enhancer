// @vitest-environment happy-dom
// The job's own résumé and cover letter into the right upload boxes on REAL
// applicant pages (053 B): Greenhouse, JazzHR, Jobvite. The fixtures in
// test/real are saved public pages (structure real, text replaced). Each
// test plays the site's own reaction (its script was dropped) in a line or
// two, said where it's done.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectFields, jobviteButton, uploadReveal } from "../src/autofill/scan.js";
import { isCoverLetterUpload, isResumeUpload, isSharedUpload } from "../src/autofill/resolve.js";
import { createSession } from "../src/autofill/session.js";
import { FILE_WAITS } from "../src/autofill/widgets.js";

const here = dirname(fileURLToPath(import.meta.url));
const load = (name) => new DOMParser().parseFromString(readFileSync(join(here, "real", name), "utf8"), "text/html");
// What the pages' own style sheets hide (happy-dom draws nothing): JazzHR's
// ".none", Angular's ".ng-hide" (Jobvite) and the phone box's closed country
// list are display:none; Greenhouse's and Jobvite's 1px file boxes are boxes
// a browser still draws.
const HIDDEN = /(^|\s)(none|ng-hide|iti__hide)(\s|$)/;
function* ancestors(el) {
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) yield n;
}
const visible = (el) => !el.closest("[hidden]") && el.getAttribute("type") !== "hidden" && ![...ancestors(el)].some((n) => HIDDEN.test(n.getAttribute?.("class") || ""));
const files = (doc) => collectFields(doc, { visible }).filter((f) => f.kind === "file");

const resumeFile = () => new File(["%PDF-1.4 r"], "Wren_Calloway_Resume.pdf", { type: "application/pdf" });
const letterFile = () => new File(["%PDF-1.4 c"], "Wren_Calloway_Cover_Letter.pdf", { type: "application/pdf" });
const copy = () => ({ values: { first_name: "Wren", last_name: "Calloway", email: "wren@example.com", phone: "555-0100" }, answers: [], resumeFile: resumeFile(), coverLetterFile: letterFile() });
const fill = async (doc) => {
  const s = createSession({ doc, send: vi.fn(async () => ({})), visible });
  const c = copy();
  await s.uploadResume(c);
  await s.fillKnown(c);
  return s;
};

beforeEach(() => Object.assign(FILE_WAITS, { listMs: 300, stepMs: 20 }));

describe("Greenhouse (job-boards form)", () => {
  it("finds the résumé box and the cover letter box, each for its own file", () => {
    const boxes = files(load("greenhouse-b-1.html"));
    const resume = boxes.find((f) => f.el.id === "resume");
    const letter = boxes.find((f) => f.el.id === "cover_letter");
    expect(resume && isResumeUpload(resume)).toBe(true);
    expect(isCoverLetterUpload(resume)).toBe(false);
    expect(letter && isCoverLetterUpload(letter)).toBe(true);
    expect(isResumeUpload(letter)).toBe(false);
    expect(boxes.some(isSharedUpload)).toBe(false);
    // Its Attach button opens the file picker: never pressed.
    expect(boxes.some((f) => f.reveal)).toBe(false);
  });

  it("a fill puts the résumé in Resume/CV and the letter in Cover Letter", async () => {
    const doc = load("greenhouse-b-1.html");
    // Greenhouse's own script: the chosen file's name shows in its box.
    for (const input of doc.querySelectorAll(".file-upload input[type=file]")) {
      input.addEventListener("change", () => {
        const p = doc.createElement("p");
        p.textContent = input.files[0]?.name || "";
        input.closest(".file-upload__wrapper").append(p);
      });
    }
    await fill(doc);
    expect(doc.querySelector("#resume").files[0]?.name).toBe("Wren_Calloway_Resume.pdf");
    expect(doc.querySelector("#cover_letter").files[0]?.name).toBe("Wren_Calloway_Cover_Letter.pdf");
  }, 20000);
});

describe("JazzHR (applytojob form)", () => {
  // JazzHR's own script: "Attach resume" shows the upload box.
  const page = () => {
    const doc = load("jazzhr-b-1.html");
    doc.querySelector("#resumator-choose-upload").addEventListener("click", (e) => {
      e.preventDefault();
      doc.querySelector("#resumator-resume-upload-wrapper").classList.remove("none");
      doc.querySelector("#resumator-resume-paste-wrapper").classList.add("none");
    });
    return doc;
  };

  it("finds the résumé box hidden until Attach resume is pressed (and there's no letter box)", () => {
    const boxes = files(page());
    expect(boxes).toHaveLength(1);
    expect(isResumeUpload(boxes[0])).toBe(true);
    expect(isCoverLetterUpload(boxes[0])).toBe(false);
    expect(boxes[0].reveal?.id).toBe("resumator-choose-upload");
  });

  it("a fill presses Attach resume, so the file goes in where the user sees it", async () => {
    const doc = page();
    await fill(doc);
    expect(doc.querySelector("#resumator-resume-value").files[0]?.name).toBe("Wren_Calloway_Resume.pdf");
    expect(doc.querySelector("#resumator-resume-upload-wrapper").classList.contains("none")).toBe(false);
  }, 20000);

  it("never over the user's choice to paste the résumé", async () => {
    const doc = page();
    doc.querySelector("#resumator-resume-paste-wrapper").classList.remove("none");
    doc.querySelector("#resumator-resumetext-value").value = "Wren Calloway\nSupport lead";
    expect(uploadReveal(doc.querySelector("#resumator-resume-value"), doc.querySelector("#resumator-resume"), visible)).toBe(null);
    await fill(doc);
    expect(doc.querySelector("#resumator-resume-upload-wrapper").classList.contains("none")).toBe(true);
  }, 20000);
});

describe("LinkedIn Easy Apply (behind sign-in: markup from public projects only)", () => {
  // Easy Apply can't be saved without signing in. Only the classes, ids, names
  // and words these public projects read from the live page are used, nothing else:
  // - github.com/nicolomantini/LinkedIn-Easy-Apply-Bot easyapplybot.py: ids
  //   containing "jobs-document-upload-file-input-upload-resume" and
  //   "jobs-document-upload-file-input-upload-cover-letter"
  // - github.com/LucasFaudman/linkedin-ai liautomator.py: label
  //   class="jobs-document-upload__upload-button" with "Upload cover letter";
  //   input[name='file'] whose id holds "cover-letter"
  // - github.com/tmwclaxton/autoapplycv linkedin-easy-apply-fields.js:
  //   ".js-jobs-document-upload__container input[type=file]", "Upload resume"
  // - github.com/joaosilvalopes/linkedin-easy-apply-bot selectors/index.ts:
  //   ".jobs-easy-apply-modal", "label[class*='jobs-document-upload']"
  const box = (what, label) => `
    <div class="js-jobs-document-upload__container">
      <label class="jobs-document-upload__upload-button" for="jobs-document-upload-file-input-upload-${what}">${label}</label>
      <input id="jobs-document-upload-file-input-upload-${what}" name="file" type="file" class="hidden">
    </div>`;
  const page = () => new DOMParser().parseFromString(`<div class="jobs-easy-apply-modal" role="dialog">${box("resume", "Upload resume")}${box("cover-letter", "Upload cover letter")}</div>`, "text/html");
  const seen = (el) => el.getAttribute("class") !== "hidden";

  it("the résumé box is the résumé's, the cover letter box the letter's", () => {
    const boxes = collectFields(page(), { visible: seen }).filter((f) => f.kind === "file");
    const resume = boxes.find((f) => /resume/.test(f.el.id));
    const letter = boxes.find((f) => /cover-letter/.test(f.el.id));
    expect(resume && isResumeUpload(resume)).toBe(true);
    expect(isCoverLetterUpload(resume)).toBe(false);
    expect(letter && isCoverLetterUpload(letter)).toBe(true);
    expect(isResumeUpload(letter)).toBe(false);
  });

  it("a fill puts each file in its own box", async () => {
    const doc = page();
    const s = createSession({ doc, send: vi.fn(async () => ({})), visible: seen });
    const c = copy();
    await s.uploadResume(c);
    await s.fillKnown(c);
    expect(doc.querySelector("#jobs-document-upload-file-input-upload-resume").files[0]?.name).toBe("Wren_Calloway_Resume.pdf");
    expect(doc.querySelector("#jobs-document-upload-file-input-upload-cover-letter").files[0]?.name).toBe("Wren_Calloway_Cover_Letter.pdf");
  }, 20000);
});

describe("Jobvite (apply page, step 1)", () => {
  // The tenant the owner applied on shows "Additional Files"; this one keeps
  // it hidden until its settings ask for a letter (Angular's ng-show).
  const page = ({ letter = true } = {}) => {
    const doc = load("jobvite-b-1.html");
    if (letter) doc.querySelector(".jv-additional-files").classList.remove("ng-hide");
    // Jobvite's own script: the file's name is listed once it's uploaded.
    for (const input of doc.querySelectorAll(".jv-add-attachment input[type=file]")) {
      input.addEventListener("change", () => {
        const li = doc.createElement("li");
        li.textContent = input.files[0]?.name || "";
        doc.querySelector(".jv-file-list").append(li);
      });
    }
    return doc;
  };

  it("each hidden pop-up's box belongs to its own button: Resume, then Cover Letter", () => {
    const doc = page();
    const [a, b] = doc.querySelectorAll(".jv-add-attachment[role=dialog] input[type=file]");
    expect(jobviteButton(a).getAttribute("attachment-label")).toBe("Resume");
    expect(jobviteButton(b).getAttribute("attachment-label")).toBe("Cover Letter");
    const boxes = files(doc);
    const resume = boxes.find((f) => f.el === a);
    const letter = boxes.find((f) => f.el === b);
    expect(resume && isResumeUpload(resume)).toBe(true);
    expect(isCoverLetterUpload(resume)).toBe(false);
    expect(letter && isCoverLetterUpload(letter)).toBe(true);
    expect(isResumeUpload(letter)).toBe(false);
  });

  it("a fill puts the résumé and the letter in, each in its own box", async () => {
    const doc = page();
    await fill(doc);
    const [a, b] = doc.querySelectorAll(".jv-add-attachment[role=dialog] input[type=file]");
    expect(a.files[0]?.name).toBe("Wren_Calloway_Resume.pdf");
    expect(b.files[0]?.name).toBe("Wren_Calloway_Cover_Letter.pdf");
  }, 20000);

  it("no letter box shown: only the résumé, never the letter in its place", async () => {
    const doc = page({ letter: false });
    await fill(doc);
    const [a, b] = doc.querySelectorAll(".jv-add-attachment[role=dialog] input[type=file]");
    expect(a.files[0]?.name).toBe("Wren_Calloway_Resume.pdf");
    expect(b.files?.length || 0).toBe(0);
  }, 20000);

  it("pop-ups and buttons that don't pair up one to one: no guess", () => {
    const doc = page();
    doc.querySelector('button[attachment-label="Cover Letter"]').remove();
    const [a] = doc.querySelectorAll(".jv-add-attachment[role=dialog] input[type=file]");
    expect(jobviteButton(a)).toBe(null);
    expect(files(doc)).toHaveLength(0);
  });
});
