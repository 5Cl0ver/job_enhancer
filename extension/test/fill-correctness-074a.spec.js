// @vitest-environment happy-dom
// 074 A — fill correctness, from Grok's real-person test of Job Catcher
// 0.77.0 (Dec 2026). Each bug is shown first on the tester's REAL saved
// pages: the private recordings in test/real-private/ are read when present
// (never in CI); the markup inlined below is cut from them, every name and
// address replaced. Invented applicant only.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectFields, fieldId } from "../src/autofill/scan.js";
import { mapKeptAnswer } from "../src/autofill/classify/optionMatch.js";
import { degreePick } from "../src/autofill/classify/degree.js";
import { ownSensitiveKind, resolve } from "../src/autofill/resolve.js";
import { normalizeQuestion } from "../src/autofill/classify/answers.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { requiredErrors } from "../src/autofill/sections/workday.js";
import { fillSections } from "../src/autofill/sections/index.js";
import { createSession } from "../src/autofill/session.js";
import { FILE_WAITS } from "../src/autofill/widgets.js";

const here = dirname(fileURLToPath(import.meta.url));
const PRIVATE = join(here, "real-private");
const recording = (prefix) => {
  if (!existsSync(PRIVATE)) return null;
  const f = readdirSync(PRIVATE).find((n) => n.startsWith(prefix) && n.endsWith(".json"));
  return f ? JSON.parse(readFileSync(join(PRIVATE, f), "utf8")) : null;
};
const parse = (html) => new DOMParser().parseFromString(html.startsWith("<!") || /<html/i.test(html.slice(0, 200)) ? html : `<!doctype html><html><body>${html}</body></html>`, "text/html");
const session = (doc, send = vi.fn(async () => ({ ok: true }))) => createSession({ doc, send, visible: () => true, userEdited: () => false });

// ---- 1. Workday's date card --------------------------------------------------

/** NVIDIA's "From" date of Work Experience 1 (the tester's My Experience page), emptied as it was before the card. */
const WD_FROM = `
<div data-automation-id="applyFlowPage"><div role="group" aria-labelledby="Work-Experience-1-panel" data-fkit-id="workExperience-22--null">
<h4 id="Work-Experience-1-panel">Work Experience 1</h4>
<div data-automation-id="formField-jobTitle" data-fkit-id="workExperience-22--jobTitle"><label for="workExperience-22--jobTitle">Job Title</label><input type="text" id="workExperience-22--jobTitle" name="jobTitle" aria-required="true" value="Data Center Technician II"></div>
<div data-automation-id="formField-startDate" data-fkit-id="workExperience-22--startDate" class="css-gvoll6"><fieldset class="css-1s9yhc"><legend><label id="label145" class="css-1ud5i8o"><span>From<abbr aria-hidden="true" class="css-1fc83zd">*</abbr></span></label></legend><div class="css-15rz5ap"><div><div aria-hidden="true" id="hiddenDateValueId-workExperience-22--startDate" class="css-i19yjz">current value is MM/YYYY</div><div id="workExperience-22--startDate" aria-labelledby="hiddenDateValueId-workExperience-22--startDate" role="group" data-automation-id="dateInputWrapper" class="css-184a86a"><div tabindex="-1" class="css-16gtr0q"><div class="css-16fr0y2" id="workExperience-22--startDate-dateSectionMonth"><div aria-hidden="true" id="workExperience-22--startDate-dateSectionMonth-display" data-automation-id="dateSectionMonth-display" class="css-yezobt">MM</div><input role="spinbutton" aria-describedby="helpText-workExperience-22--startDate" aria-label="Month" aria-valuemax="12" aria-valuemin="1" aria-valuetext="MM" aria-required="true" id="workExperience-22--startDate-dateSectionMonth-input" tabindex="0" data-automation-id="dateSectionMonth-input" class="css-72im0m"></div><div class="css-glihkz">/</div><div class="css-16ij98c" id="workExperience-22--startDate-dateSectionYear"><div aria-hidden="true" id="workExperience-22--startDate-dateSectionYear-display" data-automation-id="dateSectionYear-display" class="css-yezobt">YYYY</div><input role="spinbutton" aria-label="Year" aria-valuemax="9999" aria-valuemin="1" aria-valuetext="YYYY" aria-required="true" id="workExperience-22--startDate-dateSectionYear-input" tabindex="-1" data-automation-id="dateSectionYear-input" class="css-72im0m"></div></div><div aria-label="Calendar" aria-describedby="" data-automation-id="dateIcon" role="button" tabindex="0" class="css-hdh0bo"><span class="css-8qepr6"></span></div></div><div hidden="" id="helpText-workExperience-22--startDate">use right and left arrows to navigate spin buttons</div></div><div class="css-0"></div></div></fieldset></div>
</div></div>`;

/**
 * Workday's date parts as they behave: ArrowUp / ArrowDown step the number
 * (its own way to commit one), and Workday draws the part in its display
 * beside the box. Text that isn't a number (what a plain text write puts in)
 * is never drawn: the page shows "MM" still. `deaf`: a page that takes nothing.
 */
function workdayParts(doc, { deaf = false } = {}) {
  for (const input of doc.querySelectorAll('input[role="spinbutton"]')) {
    const max = Number(input.getAttribute("aria-valuemax"));
    const display = input.parentElement.querySelector('[data-automation-id$="-display"]');
    const draw = () => {
      if (deaf) return;
      const n = Number.parseInt(input.value, 10);
      if (/^\d+$/.test(input.value.trim()) && n >= 1 && n <= max) display.textContent = max === 9999 ? String(n) : String(n).padStart(2, "0");
    };
    input.addEventListener("keydown", (e) => {
      if (deaf || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      const n = Number.parseInt(input.value || "0", 10) + (e.key === "ArrowUp" ? 1 : -1);
      if (n < 1 || n > max) return;
      input.value = max === 9999 ? String(n) : String(n).padStart(2, "0");
      draw();
    });
    input.addEventListener("input", draw);
    input.addEventListener("change", draw);
  }
  return doc;
}

const monthOf = (doc, id = "workExperience-22--startDate") => doc.getElementById(`${id}-dateSectionMonth-display`).textContent;
const yearOf = (doc, id = "workExperience-22--startDate") => doc.getElementById(`${id}-dateSectionYear-display`).textContent;

/** The From card, as a fill leaves it: the box Workday calls required and empty. */
function fromCard(doc) {
  const el = doc.getElementById("workExperience-22--startDate-dateSectionMonth-input");
  const listed = requiredErrors(doc).find((f) => f.el === el);
  return listed || { id: fieldId(el), el, kind: "text", question: "Work Experience 1 · From", mark: el, hints: {} };
}

describe("074 A1: Workday's date card writes the date through its parts, and checks it", () => {
  it("the real page's From date is two parts, month and year (the recording)", () => {
    const rec = recording("1212-063000");
    if (!rec) return; // private recording not here (CI)
    const doc = parse(rec.frames[0].html);
    const w = doc.getElementById("workExperience-22--startDate");
    expect(w.getAttribute("data-automation-id")).toBe("dateInputWrapper");
    // What the card left on the tester's page: "MM/2012", "Invalid Date: 12/".
    expect(monthOf(doc)).toBe("MM");
    expect(yearOf(doc)).toBe("2012");
    expect(doc.getElementById("error1-workExperience-22--startDate").textContent).toMatch(/Invalid Date: 12\//);
  });

  for (const typed of ["01/2023", "1/2023", "2023-01", "Jan 2023", "January 2023", "01-2023", "1 / 2023"]) {
    it(`"${typed}" typed on the card shows 01/2023 on the page`, async () => {
      const doc = workdayParts(parse(WD_FROM));
      const s = session(doc);
      const card = fromCard(doc);
      await s.scan();
      const r = await s.fix(card.id, typed);
      expect(r.ok).toBe(true);
      expect([monthOf(doc), yearOf(doc)]).toEqual(["01", "2023"]);
      expect(doc.getElementById("workExperience-22--startDate-dateSectionMonth-input").value).toBe("01");
      expect(doc.getElementById("workExperience-22--startDate-dateSectionYear-input").value).toBe("2023");
    });
  }

  it("the same from the tester's real page (its garbled MM/2012 put right)", async () => {
    const rec = recording("1212-063000");
    if (!rec) return;
    const doc = workdayParts(parse(rec.frames[0].html));
    const s = session(doc);
    s.scan();
    const r = await s.fix(fieldId(doc.getElementById("workExperience-22--startDate-dateSectionMonth-input")), "01/2023");
    expect(r.ok).toBe(true);
    expect([monthOf(doc), yearOf(doc)]).toEqual(["01", "2023"]);
  });

  it("a year alone where the box needs a month: asks for the month, writes nothing", async () => {
    const doc = workdayParts(parse(WD_FROM));
    const s = session(doc);
    const r = await s.fix(fromCard(doc).id, "2023");
    expect(r.ok).toBe(false);
    expect(r.say).toBe("Add the month, e.g. 01/2023");
    expect([monthOf(doc), yearOf(doc)]).toEqual(["MM", "YYYY"]);
  });

  it("words that aren't a date: said, nothing written", async () => {
    const doc = workdayParts(parse(WD_FROM));
    const s = session(doc);
    for (const typed of ["soon", "13/2023", "MM/2023", "00/2023"]) {
      const r = await s.fix(fromCard(doc).id, typed);
      expect(r.ok, typed).toBe(false);
      expect(r.say, typed).toMatch(/month|date/i);
    }
    expect(doc.getElementById("workExperience-22--startDate-dateSectionMonth-input").value).toBe("");
  });

  it("a page that doesn't show the date after the write: never 'went in', said so, put back", async () => {
    const doc = workdayParts(parse(WD_FROM), { deaf: true });
    const s = session(doc);
    const r = await s.fix(fromCard(doc).id, "01/2023");
    expect(r.ok).toBe(false);
    expect(r.say).toMatch(/didn't show 01\/2023/);
    expect(doc.getElementById("workExperience-22--startDate-dateSectionMonth-input").value).toBe("");
    expect(doc.getElementById("workExperience-22--startDate-dateSectionYear-input").value).toBe("");
  });

  it("a date Workday drew again (or dropped) after the write is never checked on the removed boxes (review)", async () => {
    const doc = workdayParts(parse(WD_FROM));
    const s = session(doc);
    const card = fromCard(doc);
    // Workday takes the year, then throws the whole date away (a re-draw gone wrong).
    const year = doc.getElementById("workExperience-22--startDate-dateSectionYear-input");
    year.addEventListener("focusout", () => setTimeout(() => doc.getElementById("workExperience-22--startDate")?.remove(), 0));
    const r = await s.fix(card.id, "01/2023");
    expect(r.ok).toBe(false);
    expect(r.say).toMatch(/didn't show 01\/2023/);
  });

  it("'Use saved answer' and 'Add to profile' take the same path", async () => {
    for (const how of ["useText", "useProfile"]) {
      const doc = workdayParts(parse(WD_FROM));
      const s = session(doc);
      const id = fromCard(doc).id;
      const r = how === "useText" ? await s.useText(id, "03/2021") : await s.useProfile(id, ["03/2021"]);
      expect(r.ok, how).toBe(true);
      expect([monthOf(doc), yearOf(doc)], how).toEqual(["03", "2021"]);
    }
  });
});

// ---- 2. Years-only résumé dates ----------------------------------------------

describe("074 A2: a résumé date with only a year: the card comes with the year, the month is asked", () => {
  const copyWith = (work) => ({ values: {}, answers: [], taught: [], history: { work, education: [], skills: [], certifications: [], websites: [] }, languages: [] });

  it("Fill writes no month it doesn't know; the From card holds 'MM/2023' for the user to finish", async () => {
    const doc = workdayParts(parse(WD_FROM));
    const s = session(doc);
    await fillSections(doc, copyWith([{ title: "Data Center Technician II", company: "Example Cloud Co.", start_year: 2023, current: true }]), { session: s, auto: false, userEdited: () => false, wait: () => Promise.resolve() });
    // Never a month made up.
    expect([monthOf(doc), yearOf(doc)]).toEqual(["MM", "YYYY"]);
    const card = s.report().need_you.find((n) => n.label === "Work Experience 1 · From");
    expect(card).toMatchObject({ prefill: "MM/2023", required: true });
    expect(card.note).toMatch(/2023/);
    // The user puts the month in place of MM: it goes in.
    const r = await s.fix(card.id, "03/2023");
    expect(r.ok).toBe(true);
    expect([monthOf(doc), yearOf(doc)]).toEqual(["03", "2023"]);
  });

  it("left as it came ('MM/2023'): the month is asked for, nothing written", async () => {
    const doc = workdayParts(parse(WD_FROM));
    const s = session(doc);
    await fillSections(doc, copyWith([{ title: "Tech", company: "Example Co.", start_year: 2023, current: true }]), { session: s, auto: false, userEdited: () => false, wait: () => Promise.resolve() });
    const card = s.report().need_you.find((n) => n.label === "Work Experience 1 · From");
    const r = await s.fix(card.id, card.prefill);
    expect(r).toMatchObject({ ok: false, say: "Add the month, e.g. 01/2023" });
  });
});

// ---- 3. The site's résumé reader never leaves its email in the boxes ---------

describe("074 A3: after Job Catcher's résumé upload, the site's reading never keeps the résumé's email", () => {
  beforeEach(() => Object.assign(FILE_WAITS, { listMs: 300, stepMs: 20 }));
  const PROFILE_EMAIL = "wren@example.com";
  const RESUME_EMAIL = "wren.resume@example.org";
  const seen = (el) => !el.closest("[hidden], [data-jec-hidden]");
  const resumeFile = () => new File(["%PDF-1.4 r"], "Wren_Calloway_Resume.pdf", { type: "application/pdf" });
  const copy = () => ({ values: { first_name: ["Wren"], last_name: ["Calloway"], email: [PROFILE_EMAIL] }, answers: [], resumeFile: resumeFile() });
  /** iCIMS's own résumé reading, as it acts live: once the file is in, Email AND Login get the résumé's address. */
  const readsResume = (doc) => {
    doc.getElementById("PortalProfileFields.Resume_File").addEventListener("change", () => {
      doc.getElementById("PersonProfileFields.Email").value = RESUME_EMAIL;
      doc.getElementById("PersonProfileFields.Login").value = RESUME_EMAIL;
    });
    return doc;
  };
  // Canon's Basic Info step (cut from the recording: its résumé box, Email and Login, names replaced).
  const CANON = `<form>
    <div class="iCIMS_ResumeSection" role="group" aria-labelledby="label_PortalProfileFields.Resume_File"><label id="label_PortalProfileFields.Resume_File">Or please select your resume from one of the following:</label>
      <label for="PortalProfileFields.Resume_File">My Computer</label><input id="PortalProfileFields.Resume_File" name="PortalProfileFields.Resume_File" type="file" class="iCIMS_Forms_Global iCIMS_Forms_File"></div>
    <div class="iCIMS_FieldRow_PersonProfileFields.Email"><label tabindex="-1" id="label_PersonProfileFields.Email" for="PersonProfileFields.Email">Email</label><span class="Field_Required"><span class="Field_RequiredStar">* </span></span>
      <input type="email" id="PersonProfileFields.Email" name="PersonProfileFields.Email" class="iCIMS_Forms_EmailField form-control" aria-required="true" maxlength="128" autocomplete="email" value="${PROFILE_EMAIL}"></div>
    <div role="group"><h2>Create a login</h2><div class="iCIMS_FieldRow_PersonProfileFields.Login"><label tabindex="-1" id="label_PersonProfileFields.Login" for="PersonProfileFields.Login">Login</label><span class="Field_Required"><span class="Field_RequiredStar">* </span></span>
      <input type="text" id="PersonProfileFields.Login" name="PersonProfileFields.Login" class="iCIMS_Forms_TextField form-control" aria-required="true" maxlength="128" autocomplete="username"></div>
      <label for="pw">Password</label><input type="password" id="pw" name="PersonProfileFields.Password" autocomplete="new-password"></div>
  </form>`;
  const run = async (doc, edited = new Set()) => {
    const s = createSession({ doc, send: vi.fn(async () => ({})), visible: seen, userEdited: (el) => edited.has(el) });
    const c = copy();
    await s.uploadResume(c);
    await s.fillKnown(c);
    return s;
  };

  it("the tester's page holds the résumé box, Email (type=email) and Login (autocomplete=username)", () => {
    const rec = recording("1212-064234");
    if (!rec) return;
    const doc = parse(rec.frames.find((f) => f.html.includes("PersonProfileFields.Login")).html);
    expect(doc.getElementById("PortalProfileFields.Resume_File").type).toBe("file");
    expect(doc.getElementById("PersonProfileFields.Email").type).toBe("email");
    expect(doc.getElementById("PersonProfileFields.Login").getAttribute("autocomplete")).toBe("username");
  });

  it("Email and Login both hold the user's address again after the fill", async () => {
    const doc = readsResume(parse(CANON));
    doc.getElementById("pw").value = "";
    await run(doc);
    expect(doc.getElementById("PersonProfileFields.Email").value).toBe(PROFILE_EMAIL);
    expect(doc.getElementById("PersonProfileFields.Login").value).toBe(PROFILE_EMAIL);
    // A password box is never touched.
    expect(doc.getElementById("pw").value).toBe("");
  });

  it("the same on the tester's real Canon and Peraton pages", { timeout: 60_000 }, async () => {
    for (const prefix of ["1212-064234", "1212-065240"]) {
      const rec = recording(prefix);
      if (!rec) continue;
      const doc = readsResume(parse(rec.frames.find((f) => f.html.includes("PersonProfileFields.Login")).html));
      doc.getElementById("PersonProfileFields.Email").value = PROFILE_EMAIL;
      await run(doc);
      expect(doc.getElementById("PersonProfileFields.Email").value, prefix).toBe(PROFILE_EMAIL);
      expect(doc.getElementById("PersonProfileFields.Login").value, prefix).toBe(PROFILE_EMAIL);
    }
  });

  it("a box the user typed in is theirs: never put back", async () => {
    const doc = readsResume(parse(CANON));
    const login = doc.getElementById("PersonProfileFields.Login");
    const edited = new Set([login]);
    doc.getElementById("PortalProfileFields.Resume_File").addEventListener("change", () => (login.value = "wren-own-login"));
    await run(doc, edited);
    expect(login.value).toBe("wren-own-login");
  });

  it("'Use mine' on the Email box puts the user's address in the Login box the reader changed too", async () => {
    const doc = parse(CANON);
    const s = createSession({ doc, send: vi.fn(async () => ({})), visible: seen, userEdited: () => false });
    // The reading landed after the fill (not caught by it): both hold the résumé's address.
    await s.fillKnown(copy());
    doc.getElementById("PersonProfileFields.Email").value = RESUME_EMAIL;
    doc.getElementById("PersonProfileFields.Login").value = RESUME_EMAIL;
    await s.fillKnown(copy());
    const check = s.report().check.find((c) => c.label === "Email");
    expect(check).toBeTruthy();
    expect((await s.useWanted(check.id)).ok).toBe(true);
    expect(doc.getElementById("PersonProfileFields.Email").value).toBe(PROFILE_EMAIL);
    expect(doc.getElementById("PersonProfileFields.Login").value).toBe(PROFILE_EMAIL);
  });
});

// ---- 4. Veteran: the saved "I am not a veteran" on lists about protected veterans

describe("074 A4: a saved 'I am not a veteran' answers a protected-veteran list — negation always kept", () => {
  // Ashby's (SugarAI) and Lever's (Redhorse) real lists, word for word.
  const ASHBY = ["I identify as one or more of the classifications of protected veteran listed above", "I am not a protected veteran", "I decline to self-identify for protected veteran status"];
  const LEVER = ["Select ...", ...ASHBY];
  const ICIMS = ["I IDENTIFY AS ONE OR MORE OF THE CLASSIFICATIONS OF PROTECTED VETERAN LISTED ABOVE", "I AM NOT A PROTECTED VETERAN", "I DON'T WISH TO ANSWER"];
  const map = (answer, options, question = "Veteran Status") => mapKeptAnswer({ answer }, { options, question, kind: "veteran" })?.label ?? null;

  it("the tester's saved 'I AM NOT A VETERAN' picks 'I am not a protected veteran' (Ashby, Lever, iCIMS)", () => {
    for (const list of [ASHBY, LEVER, ICIMS]) expect(map("I AM NOT A VETERAN", list)).toMatch(/^I am not a protected veteran$/i);
    expect(map("I am not a veteran", ASHBY)).toBe("I am not a protected veteran");
    expect(map("Not a veteran", ASHBY)).toBe("I am not a protected veteran");
  });

  it("the lists' 'I decline to self-identify for protected veteran status' is their decline", () => {
    expect(map("Decline to answer", ASHBY)).toBe("I decline to self-identify for protected veteran status");
    expect(map("I DON'T WISH TO ANSWER", ASHBY)).toBe("I decline to self-identify for protected veteran status");
  });

  it("never the other way: 'not a veteran' is never 'protected' nor 'I identify as one or more…'", () => {
    for (const list of [ASHBY, LEVER, ICIMS]) {
      for (const a of ["I AM NOT A VETERAN", "I am not a protected veteran", "Not a veteran"]) expect(map(a, list), a).not.toMatch(/identify as one or more|^i am a protected/i);
    }
    expect(map("I AM NOT A VETERAN", ["I am a protected veteran", "I am not a protected veteran"])).toBe("I am not a protected veteran");
  });

  it("a veteran's answers never become 'not a protected veteran', nor 'not a veteran'", () => {
    for (const a of ["I am a veteran", "Veteran", "I identify as one or more of the classifications of protected veteran listed above", "I am a protected veteran", "Yes"]) {
      expect(map(a, ASHBY), a).not.toBe("I am not a protected veteran");
    }
    expect(map("I am a protected veteran", ASHBY)).toBe("I identify as one or more of the classifications of protected veteran listed above");
    expect(map("I am a veteran", ASHBY)).toBeNull();
    // "Not a protected veteran" never says "not a veteran" (a veteran may be one).
    expect(map("I am not a protected veteran", ["I am a veteran", "I am not a veteran"])).toBeNull();
  });

  it("a list that also says 'a veteran, just not protected': 'not a veteran' is never guessed into it", () => {
    expect(map("I AM NOT A VETERAN", [...ASHBY, "I identify as a veteran, just not a protected veteran"])).toBeNull();
  });
});

describe("074 A4: iCIMS' veteran radio group has its question (never 'Unlabelled field')", () => {
  // Canon's Self-ID step (cut from the recording: the group as drawn, in iCIMS' long notice).
  const CANON_VET = `<form><span><br>2. If you believe you belong to any of the categories of protected veterans listed above, please indicate by checking the appropriate box below.<br><br><span class="iCIMS_Forms_Global customFieldContainer iCIMS_Forms_RadioGroup iCIMS_Forms_QVeteran"><input type="radio" id="icims_f_Veteran_ProtectedVeteran" name="icims_f_Veteran" value="ProtectedVeteran"></span> I IDENTIFY AS ONE OR MORE OF THE CLASSIFICATIONS OF PROTECTED VETERAN LISTED ABOVE<br><br><span class="iCIMS_Forms_Global customFieldContainer iCIMS_Forms_RadioGroup iCIMS_Forms_QVeteran"><input type="radio" id="icims_f_Veteran_NotProtectedVeteran" name="icims_f_Veteran" value="NotProtectedVeteran"></span> I AM NOT A PROTECTED VETERAN<br><br><span class="iCIMS_Forms_Global customFieldContainer iCIMS_Forms_RadioGroup iCIMS_Forms_QVeteran"><input type="radio" id="icims_f_Veteran_optout" name="icims_f_Veteran" value="optout"></span> I DON'T WISH TO ANSWER<br><br></span>
    <span>3. Submission of this information is voluntary and refusal to provide it will not subject you to any adverse treatment. ${"The information provided will be used only in ways that are not inconsistent with the Act. ".repeat(6)}</span></form>`;
  const vet = (doc) => collectFields(doc, { visible: (el) => !el.closest("[hidden], [data-jec-hidden]") }).find((f) => f.hints?.name === "icims_f_Veteran" || /icims_f_Veteran/.test(f.options?.[0]?.el?.name || ""));

  it("reads as 'Veteran status', a veteran question (the user's own)", () => {
    const f = vet(parse(CANON_VET));
    expect(f.question).toBe("Veteran status");
    expect(ownSensitiveKind(f)).toBe("veteran");
  });

  it("the same on the tester's recorded page", () => {
    const rec = recording("1212-064938");
    if (!rec) return;
    const fr = rec.frames.find((x) => (x.html || "").includes("icims_f_Veteran"));
    const f = vet(parse(fr.html));
    expect(f.question).toBe("Veteran status");
    expect(ownSensitiveKind(f)).toBe("veteran");
  });
});

// ---- 5. A military / government job question is no veteran status -----------

describe("074 A5: 'a member of the military or a government employee' never takes the saved veteran answer", () => {
  // Peraton's question, word for word (its iCIMS list: Yes / No).
  const PERATON = "Are you currently a member of the military or employee of the federal or a state or local government, or have you held such a position in the past 5 years?";
  const box = (question, options = ["Yes", "No"]) => ({ question, kind: "combobox", options: options.map((label) => ({ label })), hints: { required: true }, key: normalizeQuestion(question) });
  const answers = [
    { question_key: "@sensitive_veteran", answer: "I AM NOT A VETERAN", question_text: "Do you identify as one of the following protected veterans" },
  ];

  it("the tester's page asks it (the recording)", () => {
    const rec = recording("1212-065240");
    if (!rec) return;
    expect(rec.frames.some((f) => (f.html || "").includes(PERATON))).toBe(true);
  });

  it("is not a veteran question: the saved veteran answer is neither filled, offered nor its hint", () => {
    const f = box(PERATON);
    expect(ownSensitiveKind(f)).toBe("");
    const d = resolve(f, { values: profileValues({}, "wren@example.com"), answers });
    expect(d.values).toBeUndefined();
    expect(d.key).not.toBe("sensitive_veteran");
    expect(d.hint?.answer).not.toBe("I AM NOT A VETERAN");
  });

  it("Intel's government-employee question neither", () => {
    expect(ownSensitiveKind(box("7) Are you a current Federal, State or Local Government employee, or a former military officer?"))).toBe("");
  });

  it("the real veteran questions still are (the tester's own lists)", () => {
    expect(ownSensitiveKind(box("Please indicate your veteran status.", ["I AM NOT A VETERAN", "I AM A VETERAN"]))).toBe("veteran");
    expect(ownSensitiveKind(box("Do you identify as one of the following protected veterans (Disabled Veteran, Recently Separated Veteran, Active Duty Wartime or Campaign Badge Veteran, Armed Forces Service Medal Veteran)?", ["Yes", "No"]))).toBe("veteran");
    expect(ownSensitiveKind(box("Veteran Status", ["I am not a protected veteran"]))).toBe("veteran");
  });
});

// ---- 7. Small wrong fills ----------------------------------------------------

describe("074 A7: a degree list never takes a near degree (A.A.S. is not 'Associate of Science')", () => {
  // Canon's iCIMS Degree/Diploma list, word for word (the recording's choices).
  const CANON_DEGREES = ["— Make a Selection —", "G.E.D.", "High School Diploma", "Associate of Science (AS)", "Bachelor of Arts (BA)", "Bachelor of Business Admin (BBA)", "Bachelor of Fine Arts (BFA)", "Bachelor of Science (BS)", "Doctor of Medicine (MD)", "Doctor of Philosophy (PHD)", "Juris Doctor (JD)", "Master of Business Admin (MBA)", "Master of Liberal Arts (MLA)", "Master of Science (MS)", "None"];
  const page = (options) => parse(`<form><label for="deg">Degree</label><select id="deg">${options.map((o, i) => `<option value="${i ? `d${i}` : ""}">${o}</option>`).join("")}</select></form>`);
  const fill = async (degree, options = CANON_DEGREES) => {
    const doc = page(options);
    const s = session(doc);
    await s.fillKnown({ values: profileValues({}, "wren@example.com", new Date(), { education: [{ school: "Maplewood CC", degree }] }), answers: [] });
    const el = doc.getElementById("deg");
    return { picked: el.options[el.selectedIndex].textContent, s };
  };

  it("the recorded list is Canon's (the recording)", () => {
    const rec = recording("1212-064328");
    if (!rec) return;
    const html = rec.frames.map((f) => f.html || "").join("");
    for (const o of CANON_DEGREES.slice(1)) expect(html).toContain(`title="${o}"`);
  });

  for (const degree of ["A.A.S.", "AAS", "Associate of Applied Science", "A.A.S. Computer Information Systems"]) {
    it(`"${degree}" leaves Canon's list for the user (it has no Applied Science)`, async () => {
      const { picked, s } = await fill(degree);
      expect(picked).toBe("— Make a Selection —");
      expect(s.report().need_you.map((n) => n.label)).toContain("Degree");
    });
  }

  it("'Associate of Applied Science' is picked where the list has it", async () => {
    const { picked } = await fill("A.A.S.", [...CANON_DEGREES, "Associate of Applied Science (AAS)"]);
    expect(picked).toBe("Associate of Applied Science (AAS)");
  });

  it("an A.S. still picks Associate of Science; a B.S. Bachelor of Science", async () => {
    expect((await fill("A.S.")).picked).toBe("Associate of Science (AS)");
    expect((await fill("Bachelor of Science")).picked).toBe("Bachelor of Science (BS)");
  });
});

describe("074 A7 review: a choice naming several kinds of one level still picks (no loss from the strict chooser)", () => {
  const pick = (degree, labels) => {
    const i = degreePick(degree, labels.map((label) => ({ label })));
    return i < 0 ? null : labels[i];
  };
  const LISTS = [
    ["— Select —", "High School Diploma/GED", "Associate's Degree (AA/AS)", "Bachelor's Degree (BA/BS)", "Masters (MS/MA)", "Doctorate (PhD)"],
    ["Select...", "High School Diploma or GED", "Associate's Degree (AA/AS)", "Bachelor's Degree (BA/BS)", "Masters (MS/MA)"],
    ["Select...", "High School / GED", "Associate's Degree (AA/AS)", "Bachelor's Degree (BA/BS)", "Masters (MS/MA)"],
  ];
  const rows = [
    ["BS", "Bachelor's Degree (BA/BS)"],
    ["B.S.", "Bachelor's Degree (BA/BS)"],
    ["Bachelor's", "Bachelor's Degree (BA/BS)"],
    ["Bachelor of Science", "Bachelor's Degree (BA/BS)"],
    ["Bachelor of Arts", "Bachelor's Degree (BA/BS)"],
    ["Associate of Science", "Associate's Degree (AA/AS)"],
    ["Master's", "Masters (MS/MA)"],
    ["Master of Science", "Masters (MS/MA)"],
  ];
  for (const list of LISTS) {
    for (const [degree, want] of rows) it(`"${degree}" → ${want} (${list[1]})`, () => expect(pick(degree, list)).toBe(want));
    for (const degree of ["High School", "High School Diploma", "GED"]) it(`"${degree}" → ${list[1]}`, () => expect(pick(degree, list)).toBe(list[1]));
  }

  it("still never a near kind: A.A.S. is not 'Associate of Science (AS)', nor 'Associate's Degree (AA/AS)'", () => {
    expect(pick("A.A.S.", ["Associate of Science (AS)", "Bachelor of Science (BS)"])).toBeNull();
    expect(pick("A.A.S.", ["Associate's Degree (AA/AS)", "Bachelor's Degree (BA/BS)"])).toBeNull();
    expect(pick("Bachelor of Fine Arts", ["Bachelor's Degree (BA/BS)"])).toBeNull();
    expect(pick("High School Diploma", ["GED", "Bachelor's Degree"])).toBeNull();
  });

  it("the plain wordings still pick", () => {
    const plain = ["High School Diploma", "Associate's Degree", "Bachelor's Degree", "Master's Degree", "Doctorate"];
    expect(pick("B.S. Computer Science", plain)).toBe("Bachelor's Degree");
    expect(pick("Associate of Applied Science", plain)).toBe("Associate's Degree");
    expect(pick("M.S.", plain)).toBe("Master's Degree");
    expect(pick("PhD", plain)).toBe("Doctorate");
    expect(pick("High School Diploma", plain)).toBe("High School Diploma");
  });
});

describe("074 A7 re-check: a GED never picks a diploma", () => {
  const pick = (degree, labels) => {
    const i = degreePick(degree, labels.map((label) => ({ label })));
    return i < 0 ? null : labels[i];
  };
  const CANON = ["— Make a Selection —", "G.E.D.", "High School Diploma", "Associate of Science (AS)", "Bachelor of Science (BS)", "None"];

  it("'GED' picks Canon's 'G.E.D.', never its 'High School Diploma'", () => {
    expect(pick("GED", CANON)).toBe("G.E.D.");
    expect(pick("G.E.D.", CANON)).toBe("G.E.D.");
  });
  it("still: 'High School Diploma/GED' for a GED; never a diploma-only choice", () => {
    expect(pick("GED", ["High School Diploma/GED", "Bachelor's Degree"])).toBe("High School Diploma/GED");
    expect(pick("GED", ["High School Diploma", "Bachelor's Degree"])).toBeNull();
    expect(pick("High School Diploma", CANON)).toBe("High School Diploma");
  });
});
