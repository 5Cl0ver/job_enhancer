// @vitest-environment happy-dom
// Spec 050 E — Workday that finishes: each step says what it's on (skills
// "12 of 40"), a long step keeps the panel's line alive, a Degree no wording
// fits is chosen by its level only when sure, else left with its choices, and
// Workday's own "required" errors are listed. Invented applicant only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { degreeLevel, degreePick, parseDegree } from "../src/autofill/classify/degree.js";
import { degreeForms, profileValues } from "../src/autofill/classify/profileKeys.js";
import { KEEP_ALIVE_MS, whileWorking } from "../src/autofill/keepAlive.js";
import { fillSections } from "../src/autofill/sections/index.js";
import { requiredErrors } from "../src/autofill/sections/workday.js";
import { createSession } from "../src/autofill/session.js";
import { CHIP_WAITS } from "../src/autofill/widgets.js";

const parse = (html) => new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, "text/html");
const NOW = () => Promise.resolve();
const opts = (...labels) => labels.map((label) => ({ label }));

function session(doc) {
  return createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: () => false });
}

const copyOf = (history) => ({ values: profileValues({ first_name: "Wren", last_name: "Calloway" }, "wren@example.com"), answers: [], taught: [], history, languages: [] });

// Workday's listbox: a press shows the options; a pick sets the button's text.
function wireListboxes(doc) {
  for (const btn of doc.querySelectorAll('button[aria-haspopup="listbox"]')) {
    let popup = null;
    const close = () => {
      popup?.remove();
      popup = null;
      btn.setAttribute("aria-expanded", "false");
    };
    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("click", () => {
      if (popup) return close();
      popup = doc.createElement("div");
      popup.setAttribute("data-automation-activepopup", "true");
      for (const label of btn.dataset.options.split("|")) {
        const li = doc.createElement("li");
        li.setAttribute("role", "option");
        li.innerHTML = `<div data-automation-id="promptOption"><div data-automation-id="promptLeafNode"></div></div>`;
        const leaf = li.querySelector('[data-automation-id="promptLeafNode"]');
        leaf.textContent = label;
        leaf.addEventListener("click", () => {
          btn.textContent = label;
          close();
        });
        popup.appendChild(li);
      }
      doc.body.appendChild(popup);
      btn.setAttribute("aria-expanded", "true");
    });
    btn.addEventListener("keydown", (e) => e.key === "Escape" && close());
  }
}

/** A Workday "My Experience" step: one Education row (its Degree list), and Skills. */
function experiencePage({ degrees, degreeError = false, skills = ["Python", "SQL", "Azure"] } = {}) {
  const doc = parse(`<div data-automation-id="mainContent">
    <div aria-labelledby="Education-section"><h3 id="Education-section">Education</h3>
      <div role="group" aria-labelledby="Education-1-panel"><h4 id="Education-1-panel">Education 1</h4>
        <div data-automation-id="formField-schoolName"><label>School or University</label><input></div>
        <div data-automation-id="formField-degree"><label>Degree*</label>
          <button type="button" aria-haspopup="listbox" ${degreeError ? 'aria-invalid="true"' : ""} data-options="Select One|${degrees.join("|")}">Select One</button>
          ${degreeError ? '<div data-automation-id="errorMessage">Error: The field Degree is required and must have a value.</div>' : ""}
        </div>
      </div>
      <button data-automation-id="add-button">Add Another</button></div>
    <div data-automation-id="formField-skills"><label>Type to Add Skills</label>
      <div data-automation-id="multiSelectContainer"><ul data-automation-id="selectedItemList"></ul><input placeholder="Search"></div></div>
  </div>`);
  wireListboxes(doc);
  // The skills prompt: Enter shows matches; a pick adds a chip.
  const input = doc.querySelector('[data-automation-id="formField-skills"] input');
  const chips = doc.querySelector('[data-automation-id="selectedItemList"]');
  let pop = null;
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      pop?.remove();
      pop = null;
      return;
    }
    if (e.key !== "Enter") return;
    pop?.remove();
    pop = doc.createElement("div");
    pop.setAttribute("data-automation-activepopup", "true");
    const hits = skills.filter((x) => x.toLowerCase().includes(input.value.toLowerCase()));
    for (const s of hits) {
      const leaf = doc.createElement("div");
      leaf.setAttribute("data-automation-id", "promptLeafNode");
      leaf.textContent = s;
      leaf.addEventListener("click", () => {
        chips.insertAdjacentHTML("beforeend", `<li data-automation-id="selectedItem">${s}</li>`);
        input.value = "";
        pop?.remove();
        pop = null;
      });
      pop.appendChild(leaf);
    }
    if (!hits.length) pop.innerHTML = "<p>No Items.</p>";
    doc.body.appendChild(pop);
  });
  const degree = () => doc.querySelector('[data-automation-id="formField-degree"] button').textContent;
  return { doc, degree, chips: () => [...chips.children].map((c) => c.textContent) };
}

describe("a degree by its level (only when sure)", () => {
  it("reads a degree's level from its usual wordings", () => {
    expect(degreeLevel("Bachelor of Science")).toBe("bachelor");
    expect(degreeLevel("B.S. Computer Science")).toBe("bachelor");
    expect(degreeLevel("BS")).toBe("bachelor");
    expect(degreeLevel("Master's Degree")).toBe("master");
    expect(degreeLevel("MBA")).toBe("master");
    expect(degreeLevel("Ph.D.")).toBe("doctorate");
    expect(degreeLevel("AS Degree")).toBe("associate");
    expect(degreeLevel("High School or equivalent")).toBe("high_school");
    // "as" mid-sentence is a word, not a degree; two levels in one is no level.
    expect(degreeLevel("Same as above")).toBe(null);
    expect(degreeLevel("BS/MS combined")).toBe(null);
    expect(degreeLevel("Select One")).toBe(null);
    // Degree words only where they name a degree; post-secondary isn't high school.
    expect(degreeLevel("Master Electrician")).toBe(null);
    expect(degreeLevel("Associate Engineer")).toBe(null);
    expect(degreeLevel("Some post-secondary education")).toBe(null);
    expect(degreeLevel("Secondary school diploma")).toBe("high_school");
    expect(degreeLevel("GED")).toBe("high_school");
  });

  it("reads the kind too: BS/B.S./BSc are Science, MBA is Business, AAS is Applied Science", () => {
    expect(parseDegree("B.S.")).toMatchObject({ level: "bachelor", kind: "science", clean: true });
    expect(parseDegree("BSc")).toMatchObject({ level: "bachelor", kind: "science" });
    expect(parseDegree("Bachelor of Science (BS)")).toMatchObject({ level: "bachelor", kind: "science", clean: true });
    expect(parseDegree("MBA")).toMatchObject({ level: "master", kind: "business" });
    expect(parseDegree("Master of Business Administration")).toMatchObject({ level: "master", kind: "business", clean: true });
    expect(parseDegree("M.S. Computer Science")).toMatchObject({ level: "master", kind: "science", clean: false });
    expect(parseDegree("AAS")).toMatchObject({ level: "associate", kind: "applied science" });
    expect(parseDegree("Associate of Applied Science")).toMatchObject({ level: "associate", kind: "applied science" });
    expect(parseDegree("BS in Nursing")).toMatchObject({ level: "bachelor", kind: "science", clean: false });
    expect(parseDegree("Bachelor's Degree")).toMatchObject({ level: "bachelor", kind: null, clean: true });
  });

  it("never a near pick: a different kind, two that could be it, or a major is left for you", () => {
    // From the PR review: each of these used to pick the wrong one.
    expect(degreePick("BS Computer Science", opts("Bachelor of Science", "Bachelor of Arts"))).toBe(0);
    expect(degreePick("B.S.", opts("BA", "BS in Nursing"))).toBe(-1);
    expect(degreePick("MBA", opts("MS", "MBA"))).toBe(1);
    expect(degreePick("M.S. Computer Science", opts("MBA", "Master of Arts"))).toBe(-1);
    expect(degreePick("Associate of Applied Science", opts("AA", "AS"))).toBe(-1);
    expect(degreePick("A.S.", opts("Associate of Arts", "Bachelor of Science"))).toBe(-1);
    expect(degreePick("Bachelor of Science", opts("Select One", "BA", "BS", "MS"))).toBe(2);
    expect(degreePick("Bachelor", opts("Select One", "BA", "BS"))).toBe(-1);
    expect(degreePick("Bachelor of Science", opts("Select One", "GED", "MS"))).toBe(-1);
    expect(degreePick("Bachelor of Science", opts("Bachelor of Arts"))).toBe(-1);
  });

  it("a job title or a vague school line is no degree: no pick on any list (re-check)", () => {
    const LISTS = [
      opts("Select One", "High School Diploma", "Associate's Degree", "Bachelor's Degree", "Master's Degree", "Doctorate", "Certificate"),
      opts("Associate", "Associates", "Master", "Masters", "Certification", "GED"),
      opts("AA", "AS", "MS", "MA", "Some college"),
    ];
    for (const text of ["Associate Engineer", "Master Electrician", "Post-secondary certificate"]) {
      for (const list of LISTS) expect(degreePick(text, list), `${text} → ${list.map((o) => o.label)}`).toBe(-1);
    }
    expect(degreeForms("Associate Engineer")).toEqual(["Associate Engineer"]);
    expect(degreeForms("Master Electrician")).toEqual(["Master Electrician"]);
    expect(degreeForms("Associate of Science")).toContain("Associate's Degree");
    expect(degreeForms("Master's")).toContain("Master's Degree");
  });

  it("a diploma never picks GED; a GED picks GED (re-check)", () => {
    expect(degreePick("High School Diploma", opts("GED", "Some college"))).toBe(-1);
    expect(degreeForms("High School Diploma")).not.toContain("GED");
    expect(degreePick("GED", opts("High School Diploma", "GED"))).toBe(1);
    expect(degreePick("High School Diploma", opts("GED", "High School Diploma"))).toBe(1);
  });

  it("the safe ones: an exact wording, the one exact kind, or the list's only plain choice of that level", () => {
    expect(degreePick("Bachelor of Science", opts("Select One", "Bachelor's Degree", "Master's Degree"))).toBe(1);
    expect(degreePick("Bachelor of Science", opts("Select One", "High School", "BS", "MS", "PhD"))).toBe(2);
    expect(degreePick("B.S. Computer Science", opts("Associates", "Bachelors", "Masters"))).toBe(1);
    expect(degreePick("B.S.", opts("High School Diploma", "Bachelor's Degree", "Master's Degree"))).toBe(1);
    expect(degreePick("Master of Business Administration", opts("MS", "MBA", "MA"))).toBe(1);
    expect(degreePick("AAS", opts("Associate of Arts", "Associate of Applied Science"))).toBe(1);
    expect(degreePick("Ph.D. Physics", opts("Master's Degree", "Doctorate"))).toBe(1);
  });
});

describe("Workday's Education Degree (spec 050)", () => {
  it("'Bachelor of Science' and a list saying 'BS': chosen by its level", async () => {
    const { doc, degree } = experiencePage({ degrees: ["High School", "BS", "MS", "PhD"] });
    const s = session(doc);
    await fillSections(doc, copyOf({ education: [{ school: "Harborview Community College", degree: "Bachelor of Science" }] }), { session: s, auto: false, userEdited: () => false, wait: NOW });
    expect(degree()).toBe("BS");
    expect(s.report().need_you.find((n) => /Degree/.test(n.label))).toBeUndefined();
  }, 20000);

  it("a Bachelor's of no kind and BA or BS: nothing picked, left for you with the list's choices", async () => {
    const { doc, degree } = experiencePage({ degrees: ["BA", "BS", "MS"] });
    const s = session(doc);
    await fillSections(doc, copyOf({ education: [{ school: "Harborview Community College", degree: "Bachelor's" }] }), { session: s, auto: false, userEdited: () => false, wait: NOW });
    expect(degree()).toBe("Select One");
    const need = s.report().need_you.find((n) => /Degree/.test(n.label));
    expect(need).toMatchObject({ reason: "no_option", kind: "combobox" });
    expect(need.options).toEqual(expect.arrayContaining(["BA", "BS", "MS"]));
  }, 20000);

  it("the user's tap fills the choice they tapped, never the level guess", async () => {
    const { doc, degree } = experiencePage({ degrees: ["BA", "BS", "MS"] });
    const s = session(doc);
    await fillSections(doc, copyOf({ education: [{ school: "Harborview Community College", degree: "Bachelor's" }] }), { session: s, auto: false, userEdited: () => false, wait: NOW });
    const need = s.report().need_you.find((n) => /Degree/.test(n.label));
    const res = await s.fix(need.id, "BA", { remember: false });
    expect(res.ok).toBe(true);
    expect(degree()).toBe("BA");
    expect(s.report().need_you.find((n) => /Degree/.test(n.label))).toBeUndefined();
  }, 20000);
});

describe("'Type it': a typed answer goes in only exactly (re-check)", () => {
  it("never a near choice; the same words (case aside) do", async () => {
    const { doc, degree } = experiencePage({ degrees: ["BA", "BS", "MS"] });
    const s = session(doc);
    await fillSections(doc, copyOf({ education: [{ school: "Harborview Community College", degree: "Bachelor's" }] }), { session: s, auto: false, userEdited: () => false, wait: NOW });
    const need = s.report().need_you.find((n) => /Degree/.test(n.label));
    expect((await s.fix(need.id, "B", { remember: false, exact: true })).ok).toBe(false);
    expect(degree()).toBe("Select One");
    expect((await s.fix(need.id, "bs", { remember: false, exact: true })).ok).toBe(true);
    expect(degree()).toBe("BS");
  }, 20000);
});

describe("Workday's own 'required' errors (spec 050)", () => {
  it("an empty box Workday marks required is listed for you, marked required", async () => {
    const { doc } = experiencePage({ degrees: ["BA", "BS"], degreeError: true });
    const found = requiredErrors(doc);
    expect(found.map((f) => f.question)).toEqual(["Education 1 · Degree"]);
    const s = session(doc);
    // No education on the résumé: the error is all there is to go on.
    await fillSections(doc, copyOf({ education: [], skills: [] }), { session: s, auto: false, userEdited: () => false, wait: NOW });
    const need = s.report().need_you.find((n) => /Degree/.test(n.label));
    expect(need).toMatchObject({ reason: "required", required: true });
  });

  it("a box already filled is never listed, error or not", () => {
    const { doc } = experiencePage({ degrees: ["BA", "BS"], degreeError: true });
    doc.querySelector('[data-automation-id="formField-degree"] button').textContent = "BS";
    expect(requiredErrors(doc)).toEqual([]);
  });

  it("only required boxes in the résumé sections: an optional invalid box, or one outside them, is never listed", () => {
    const doc = parse(`<div aria-labelledby="Education-section"><h3 id="Education-section">Education</h3>
      <div role="group" aria-labelledby="Education-1-panel"><h4 id="Education-1-panel">Education 1</h4>
        <div data-automation-id="formField-schoolName"><label>School</label><input value="Harborview Community College"></div>
        <div data-automation-id="formField-fieldOfStudy"><label>Field of Study</label><input aria-invalid="true"></div>
        <div data-automation-id="formField-gpa"><label>Overall Result (GPA)*</label><input aria-invalid="true"></div>
      </div></div>
      <div data-automation-id="formField-phoneNumber"><label>Phone Number*</label><input aria-invalid="true">
        <div data-automation-id="errorMessage">Error: required</div></div>`);
    expect(requiredErrors(doc).map((f) => f.question)).toEqual(["Education 1 · Overall Result (GPA)"]);
  });
});

describe("a long fill says what it's on (spec 050)", () => {
  const waits = { ...CHIP_WAITS };
  afterEach(() => Object.assign(CHIP_WAITS, waits));

  it("each Education row and each skill: 'Looking up skill 2 of 3 · 1 added…' (the added count is the page's, spec 054)", async () => {
    const { doc, chips } = experiencePage({ degrees: ["Bachelor's Degree"] });
    const s = session(doc);
    const said = [];
    await fillSections(doc, copyOf({ education: [{ school: "Harborview Community College", degree: "Bachelor of Science" }], skills: ["Python", "Cobol", "SQL"] }), {
      session: s,
      auto: false,
      userEdited: () => false,
      wait: NOW,
      progress: (note) => said.push(note),
    });
    expect(said).toEqual(["Filling Education 1 of 1…", "Looking up skill 1 of 3 · 0 added…", "Looking up skill 2 of 3 · 1 added…", "Looking up skill 3 of 3 · 1 added…"]);
    expect(chips()).toEqual(["Python", "SQL"]);
    // What Workday doesn't have is a plain note, named as Workday's.
    expect(s.report().need_you).toContainEqual(expect.objectContaining({ reason: "not_added", label: "Workday didn't have these: Cobol", names: ["Cobol"] }));
  }, 20000);

  it("skills the time ran out for are said apart from the ones Workday doesn't have", async () => {
    Object.assign(CHIP_WAITS, { budgetMs: -1 }); // no time at all
    const { doc } = experiencePage({ degrees: ["Bachelor's Degree"] });
    const s = session(doc);
    await fillSections(doc, copyOf({ skills: ["Python", "SQL"] }), { session: s, auto: false, userEdited: () => false, wait: NOW });
    const note = s.report().need_you.find((n) => n.reason === "not_added");
    expect(note).toMatchObject({ label: "No time left to look for: Python, SQL", untried: ["Python", "SQL"], names: [] });
  });
});

describe("still working: the status is said again while a long step runs", () => {
  afterEach(() => vi.useRealTimers());

  it(`every ${KEEP_ALIVE_MS / 1000} s until the step ends, then never again`, async () => {
    vi.useFakeTimers();
    const say = vi.fn();
    let finish;
    const step = whileWorking(say, () => new Promise((r) => (finish = r)));
    await vi.advanceTimersByTimeAsync(KEEP_ALIVE_MS * 6 + 100); // a 30 s skills box
    expect(say).toHaveBeenCalledTimes(6);
    finish("done");
    expect(await step).toBe("done");
    await vi.advanceTimersByTimeAsync(KEEP_ALIVE_MS * 3);
    expect(say).toHaveBeenCalledTimes(6);
  });

  it("stops when the step throws, and a failing say never stops the step", async () => {
    vi.useFakeTimers();
    const say = vi.fn(() => {
      throw new Error("panel gone");
    });
    const step = whileWorking(say, async () => {
      await new Promise((r) => setTimeout(r, KEEP_ALIVE_MS * 2 + 10));
      throw new Error("page gone");
    });
    const caught = step.catch((e) => e.message);
    await vi.advanceTimersByTimeAsync(KEEP_ALIVE_MS * 2 + 50);
    expect(await caught).toBe("page gone");
    expect(say).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(KEEP_ALIVE_MS * 3);
    expect(say).toHaveBeenCalledTimes(2);
  });
});
