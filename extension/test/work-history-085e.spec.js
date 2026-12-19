// @vitest-environment happy-dom
// Spec 085 part E (live run): work experience was not filled row by row from
// the confirmed résumé. Breezy's Experience and Education sections are an
// empty list and an "Add Position" / "Add Education" link only, so Job
// Catcher showed one "add them yourself" card and nothing else, even with the
// work_experience switch on and the résumé confirmed. Now, with the switch on
// and THIS application's résumé confirmed, such a section's first row is
// added with the page's own link and every job (and school) is filled in its
// own row; switch off, or no tap yet, nothing changes. Also proven on a
// Greenhouse "Employment" section as a live posting drew it. Invented
// applicant only; the page markup is from real pages with no personal values.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { classifySections } from "../src/autofill/classify/jobHistory.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { collectFields } from "../src/autofill/scan.js";
import { fillSections } from "../src/autofill/sections/index.js";
import { createSession } from "../src/autofill/session.js";

const fixture = (name) => readFileSync(join(__dirname, "fixtures", name), "utf8");
const parse = (html) => new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, "text/html");
const NOW = () => Promise.resolve();

const WORK = [
  { title: "Platform Engineer", company: "Brightfold Labs", location: "Harborview, OR", start_month: 3, start_year: 2023, current: true, description: "Built CI/CD pipelines." },
  { title: "Support Analyst", company: "Quillstone", location: "Salem, OR", start_month: 1, start_year: 2020, end_month: 2, end_year: 2023, current: false, description: "Helped 200 users." },
  { title: "Help Desk Intern", company: "Tidewell", location: "", start_month: 6, start_year: 2019, end_month: 8, end_year: 2019, current: false, description: "" },
];
const SCHOOLS = [{ school: "Harborview Community College", degree: "Associate", field_of_study: "Computer Science", start_year: 2016, end_year: 2018 }];

/** The autofill copy: `work` is the switch (085 C), `workHeld` no tap yet. */
function copyOf({ work = WORK, education = SCHOOLS, mode = "on", held = false } = {}) {
  return {
    values: profileValues({ first_name: "Wren", last_name: "Calloway" }, "wren@example.com"),
    answers: [],
    taught: [],
    // Before the tap the background sends no résumé's jobs at all.
    history: held ? null : { work, education },
    languages: [],
    work: mode ? { mode, follow_ups: {} } : null,
    workHeld: held,
  };
}

function session(doc) {
  return createSession({ doc, send: vi.fn(async () => ({})), visible: () => true, userEdited: () => false });
}

function breezy() {
  const doc = parse(fixture("breezy-sections-085e.html"));
  const clicks = [];
  const wire = (link, list, tpl) =>
    doc.getElementById(link).addEventListener("click", (e) => {
      e.preventDefault();
      clicks.push(link);
      doc.getElementById(list).appendChild(doc.getElementById(tpl).content.cloneNode(true));
    });
  wire("add-position", "work-list", "position-row");
  wire("add-education", "edu-list", "education-row");
  doc.getElementById("submit").addEventListener("click", () => clicks.push("submit"));
  return { doc, clicks };
}

const rows = (doc, list) => [...doc.querySelectorAll(`#${list} li`)];
const valuesOf = (doc, list) => rows(doc, list).map((li) => [...li.querySelectorAll("input")].map((i) => i.value));

async function fill(doc, copy, { auto = false } = {}) {
  const s = session(doc);
  await fillSections(doc, copy, { session: s, auto, userEdited: () => false, wait: NOW });
  await s.fillKnown(copy, { auto });
  return s;
}

describe("Breezy: an Experience section with only its Add link (085 E)", () => {
  it("switch on and the résumé confirmed: one row per job, added with the page's own link, each filled from its job", async () => {
    const { doc, clicks } = breezy();
    const s = await fill(doc, copyOf());
    expect(valuesOf(doc, "work-list")).toEqual([
      ["Brightfold Labs", "Platform Engineer", "2023-03-01", ""],
      ["Quillstone", "Support Analyst", "2020-01-01", "2023-02-01"],
      ["Tidewell", "Help Desk Intern", "2019-06-01", "2019-08-01"],
    ]);
    expect(valuesOf(doc, "edu-list")).toEqual([["Harborview Community College", "Computer Science", "2016-09-01", "2018-06-01"]]);
    // A row's "Summary" is never guessed at; the page's own Experience Summary is untouched.
    expect([...doc.querySelectorAll("textarea")].map((t) => t.value)).toEqual(["", "", "", "", ""]);
    // The page's own Add links only: never Submit.
    expect(clicks).toEqual(["add-position", "add-position", "add-position", "add-education"]);
    // Nothing left as "add them yourself".
    expect(s.report().need_you.filter((n) => n.reason === "add_entries")).toEqual([]);
    // Read back: each row's company is a fill that held.
    const companies = s.report().entries.filter((e) => ["Brightfold Labs", "Quillstone", "Tidewell"].includes(e.value));
    expect(companies).toHaveLength(3);
  });

  it("switch off: as before 085 E, the sections are listed for the user and never pressed", async () => {
    const { doc, clicks } = breezy();
    const s = await fill(doc, copyOf({ mode: null }));
    expect(rows(doc, "work-list")).toHaveLength(0);
    expect(clicks).toEqual([]);
    expect(s.report().need_you.filter((n) => n.reason === "add_entries").map((n) => n.label)).toEqual(["Experience", "Education"]);
  });

  it("switch on but no tap yet: no row from any résumé, nothing pressed, and never 'your résumé lists none'", async () => {
    const { doc, clicks } = breezy();
    const s = await fill(doc, copyOf({ held: true }));
    expect(rows(doc, "work-list")).toHaveLength(0);
    expect(rows(doc, "edu-list")).toHaveLength(0);
    expect(clicks).toEqual([]);
    // Never silent (089), and never a dead end (090 FR-502): each section's row asks the job itself.
    const cards = s.report().need_you.filter((n) => n.reason === "choose_job");
    expect(cards.map((n) => n.label)).toEqual(["Experience", "Education"]);
    for (const n of cards) expect(n.note).toMatch(/^Which job is this for\?/);
  });

  it("picked, but its résumé isn't read yet: the row says so, never silence (090 FR-503)", async () => {
    const { doc, clicks } = breezy();
    const copy = { ...copyOf(), history: null };
    const s = await fill(doc, copy);
    expect(clicks).toEqual([]);
    const cards = s.report().need_you.filter((n) => n.reason === "add_entries");
    expect(cards.map((n) => n.label)).toEqual(["Experience", "Education"]);
    expect(cards[0].note).toMatch(/^Your résumé isn't read yet\. Press Fill again in a minute, or add yours with Add Position\./);
  });

  it("a press before the tap, then one after it on the same page: the rows go in and no stale card stays", async () => {
    const { doc } = breezy();
    const s = session(doc);
    const press = async (copy) => {
      await fillSections(doc, copy, { session: s, auto: false, userEdited: () => false, wait: NOW });
      await s.fillKnown(copy);
    };
    await press(copyOf({ held: true }));
    await press(copyOf());
    expect(rows(doc, "work-list")).toHaveLength(3);
    expect(rows(doc, "edu-list")).toHaveLength(1);
    expect(s.report().need_you.filter((n) => n.reason === "add_entries" || n.reason === "choose_job")).toEqual([]);
  });

  it("switch off, a press after a card: the card is the same one, never doubled", async () => {
    const { doc } = breezy();
    const s = session(doc);
    for (let i = 0; i < 2; i++) await fillSections(doc, copyOf({ mode: null }), { session: s, auto: false, userEdited: () => false, wait: NOW });
    expect(s.report().need_you.filter((n) => n.reason === "add_entries").map((n) => n.label)).toEqual(["Experience", "Education"]);
  });

  it("a required section the résumé has nothing for is shown with a reason, never left silent", async () => {
    const { doc, clicks } = breezy();
    const s = await fill(doc, copyOf({ education: [] }));
    expect(rows(doc, "edu-list")).toHaveLength(0);
    expect(clicks.filter((c) => c === "add-education")).toEqual([]);
    const edu = s.report().need_you.find((n) => n.reason === "add_entries" && n.label === "Education");
    expect(edu?.note).toBe("Your résumé lists no school. Add yours with the site's Add button.");
  });

  it("a step filled by itself adds a section's first row once per page, never again", async () => {
    const { doc, clicks } = breezy();
    await fill(doc, copyOf(), { auto: true });
    expect(rows(doc, "work-list")).toHaveLength(3);
    // The user deletes every row: the next automatic step adds none back.
    for (const li of rows(doc, "work-list")) li.remove();
    await fill(doc, copyOf(), { auto: true });
    expect(rows(doc, "work-list")).toHaveLength(0);
    expect(clicks.filter((c) => c === "add-position")).toHaveLength(3);
  });
});

describe("a section whose new row needs the site's own Save (Workable's editor)", () => {
  // Workable: "+ Add" opens ONE editor with its own Update / Cancel and turns
  // itself off until the user saves; the saved job then shows as text.
  const WORKABLE = `<form><div data-ui="experience"><div><p id="experience_label">Experience</p>
      <button data-ui="add-section" aria-label="Add Experience" type="button" id="add">+ Add</button></div><ul id="list"></ul></div>
      <button type="submit" id="submit">Submit application</button></form>`;
  // The editor as a live Workable application drew it (styles removed).
  const EDITOR = `<li><div data-ui="editor">
      <div><label><span><span id="title_label"><strong>Title</strong></span></span><div data-role="illustrated-input"><div><input aria-required="true" id="title" maxlength="255" name="title" aria-labelledby="title_label" required="" type="text" value=""></div></div></label></div>
      <div><label><span><span id="company_label"><strong>Company</strong></span><span> (Optional)</span></span><div data-role="illustrated-input"><div><input aria-required="false" id="company" maxlength="255" name="company" aria-labelledby="company_label" type="text" value=""></div></div></label></div>
      <div><button data-ui="save-section" type="button" id="update">Update</button><button data-ui="cancel-section" type="button">Cancel</button></div></div></li>`;

  it("only the first job goes in the editor, the rest are left with a reason, and a second press never adds it again", async () => {
    const doc = parse(WORKABLE);
    const clicks = [];
    doc.getElementById("add").addEventListener("click", () => {
      clicks.push("add");
      doc.getElementById("list").insertAdjacentHTML("beforeend", EDITOR);
      doc.getElementById("add").disabled = true;
    });
    doc.getElementById("submit").addEventListener("click", () => clicks.push("submit"));
    const s = await fill(doc, copyOf());
    expect(doc.getElementById("company").value).toBe("Brightfold Labs");
    expect(doc.getElementById("title").value).toBe("Platform Engineer");
    expect(clicks).toEqual(["add"]);
    const left = s.report().need_you.find((n) => n.reason === "add_entries" && n.label === "Experience");
    expect(left?.note).toBe("This site takes one job at a time: check this one and save it with the site's button, then add the next with its Add button.");
    // The user saves it (the editor becomes text), then presses Fill again: no new editor with the first job again.
    doc.getElementById("list").innerHTML = "<li>Platform Engineer at Brightfold Labs</li>";
    doc.getElementById("add").disabled = false;
    await fill(doc, copyOf());
    expect(clicks).toEqual(["add"]);
    expect(doc.querySelector("#list input")).toBeNull();
  });
});

describe("Greenhouse: an Employment section with one block and 'Add another' (live markup, 085 E)", () => {
  // `months: false`: without the drawn month lists (happy-dom can't open
  // them; the live check filled them: March, January, February, June, August).
  function greenhouse({ months = true } = {}) {
    const doc = parse(fixture("greenhouse-employment-085e.html"));
    const dropMonths = () => !months && doc.querySelectorAll(".date-row .select").forEach((el) => el.remove());
    dropMonths();
    const clicks = [];
    let n = 0;
    doc.querySelector(".add-another-button").addEventListener("click", () => {
      clicks.push("add");
      n++;
      const html = doc.getElementById("employment-row").innerHTML.replaceAll("__N__", String(n));
      doc.querySelector(".add-another-button").insertAdjacentHTML("beforebegin", html);
      dropMonths();
    });
    doc.getElementById("submit").addEventListener("click", () => clicks.push("submit"));
    return { doc, clicks };
  }

  it("switch on and confirmed: a block per job, each company, title and years from its own job", async () => {
    const { doc, clicks } = greenhouse({ months: false });
    await fill(doc, copyOf());
    const col = (sel) => [...doc.querySelectorAll(sel)].map((i) => i.value);
    expect(col('input[id^="company-name-"]')).toEqual(["Brightfold Labs", "Quillstone", "Tidewell"]);
    expect(col('input[id^="title-"]')).toEqual(["Platform Engineer", "Support Analyst", "Help Desk Intern"]);
    expect(col('input[id^="start-date-year-"]')).toEqual(["2023", "2020", "2019"]);
    expect(col('input[id^="end-date-year-"]')).toEqual(["", "2023", "2019"]);
    expect([...doc.querySelectorAll('input[id^="current-role-"]')].map((c) => c.checked)).toEqual([true, false, false]);
    expect(clicks).toEqual(["add", "add"]);
  });

  it("every box of the block counts as the past job's, the drawn month lists too (deep in their wrappers)", () => {
    const { doc } = greenhouse();
    const list = collectFields(doc, { visible: () => true });
    const sections = classifySections(list, { byClass: true });
    const kinds = list.filter((f) => /^(company-name|title|start-date|end-date|current-role)-/.test(f.hints.id)).map((f) => [f.question, sections.get(f.id)]);
    expect(kinds).toEqual([
      ["Company name", "job"],
      ["Title", "job"],
      ["Start date month", "job"],
      ["Start date year", "job"],
      ["End date month", "job"],
      ["End date year", "job"],
      ["Current role", "job"],
    ]);
    // Switch off: read as before 085 E (the page's "Apply for this job" names no section).
    expect(classifySections(list).size).toBe(0);
  });

  it("switch off: no block is added, as before 085 E", async () => {
    const { doc, clicks } = greenhouse({ months: false });
    await fill(doc, copyOf({ mode: null }));
    expect(clicks).toEqual([]);
  });

  it("no tap yet: the one block stays empty and nothing is added", async () => {
    const { doc, clicks } = greenhouse({ months: false });
    await fill(doc, copyOf({ held: true }));
    expect(doc.getElementById("company-name-0").value).toBe("");
    expect(clicks).toEqual([]);
  });
});
