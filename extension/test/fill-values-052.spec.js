// @vitest-environment happy-dom
// Spec 052: the values Job Catcher types are the user's own, exactly — the
// street as written (case and "Unit" kept, the unit in line 2 where the page
// has one), the legal name in the legal box and the go-by name in the
// preferred one, LinkedIn the way LinkedIn writes it, a page's old value
// "check this" — Undo says when it can't, and a job's own résumé is the one
// used on its application. Invented people, places and companies only.
import { describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { normalizeQuestion } from "../src/autofill/classify/answers.js";
import { addressParts, linkedinUrl, profileKeyFor, profileValues } from "../src/autofill/classify/profileKeys.js";
import { collectFields } from "../src/autofill/scan.js";
import { resolve } from "../src/autofill/resolve.js";
import { createSession, goByName, reformatOf } from "../src/autofill/session.js";
import { canRestore, restore, snapshot } from "../src/autofill/widgets.js";
import { rowEmpty } from "../src/autofill/sections/workday.js";
import { bestJobMatch } from "../panel/src/lib/context.ts";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const PROFILE = {
  first_name: "Marisol",
  middle_name: "Wren",
  last_name: "Okafor",
  preferred_name: "Wren",
  phone: "(503) 555-0188",
  address_line1: "123 Main St",
  address_line2: "Unit 4",
  city: "Fernwick",
  state: "OR",
  postal_code: "97999",
  country: "United States",
  desired_salary: 72000,
  linkedin_url: "linkedin.com/in/wren-okafor-example",
};
const EMAIL = "wren.okafor@example.com";
const copy = (profile = PROFILE, answers = []) => ({ values: profileValues(profile, EMAIL), answers, site: "careers.example" });
const session = (doc, deps = {}) => createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: () => true, ...deps });
const val = (doc, id) => doc.getElementById(id).value;

describe("the street as the user wrote it", () => {
  it("splits a unit off the street line only where it ends it, word and all", () => {
    expect(addressParts("123 Main St", "Unit 4")).toEqual({ street: "123 Main St", unit: "Unit 4", full: "123 Main St, Unit 4" });
    expect(addressParts("123 Main St Unit 4", "")).toEqual({ street: "123 Main St", unit: "Unit 4", full: "123 Main St Unit 4" });
    expect(addressParts("77 Harbor Rd, Apt. 2B", null)).toEqual({ street: "77 Harbor Rd", unit: "Apt. 2B", full: "77 Harbor Rd, Apt. 2B" });
    expect(addressParts("9 Elm Ave #12", "")).toMatchObject({ street: "9 Elm Ave", unit: "#12" });
    // "Unit" alone isn't a unit; a street called "Suite Street" keeps its name.
    expect(addressParts("40 Suite Street", "")).toEqual({ street: "40 Suite Street", unit: "", full: "40 Suite Street" });
    expect(addressParts("", "")).toEqual({ street: "", unit: "", full: "" });
  });

  it("a page with a line 2 box gets the street and the unit apart; one without gets them on one line", () => {
    const doc = parse(`<form><label for="a1">Address Line 1</label><input id="a1"><label for="a2">Address Line 2</label><input id="a2"></form>`);
    const [a1, a2] = collectFields(doc, { visible: () => true });
    expect(resolve(a1, { ...copy(), line2Box: true }).values).toEqual(["123 Main St"]);
    expect(resolve(a2, { ...copy(), line2Box: true }).values).toEqual(["Unit 4"]);
    expect(resolve(a1, { ...copy(), line2Box: false }).values).toEqual(["123 Main St, Unit 4"]);
    // A unit typed on line 1 of the profile: on its own where line 2 is asked.
    const inline = { ...PROFILE, address_line1: "123 Main St Unit 4", address_line2: "" };
    expect(resolve(a1, { ...copy(inline), line2Box: true }).values).toEqual(["123 Main St"]);
    expect(resolve(a2, { ...copy(inline), line2Box: true }).values).toEqual(["Unit 4"]);
    expect(resolve(a1, { ...copy(inline), line2Box: false }).values).toEqual(["123 Main St Unit 4"]);
  });

  it("fills empty boxes with the exact words, on a page with and without line 2", async () => {
    const two = parse(`<form><label for="a1">Address Line 1</label><input id="a1"><label for="a2">Address Line 2</label><input id="a2"></form>`);
    await session(two).fillKnown(copy());
    expect([val(two, "a1"), val(two, "a2")]).toEqual(["123 Main St", "Unit 4"]);
    const one = parse(`<form><label for="st">Current Home Address</label><input id="st" autocomplete="street-address"></form>`);
    await session(one).fillKnown(copy());
    expect(val(one, "st")).toBe("123 Main St, Unit 4");
  });

  it("a site's lower-cased copy without its unit word is put right on a press", async () => {
    // Workday's own résumé reading put these in before Job Catcher ran.
    const doc = parse(`<form><label for="a1">Address Line 1</label><input id="a1" value="123 main st">
      <label for="a2">Address Line 2</label><input id="a2" value="4"></form>`);
    const s = session(doc);
    await s.fillKnown(copy());
    expect([val(doc, "a1"), val(doc, "a2")]).toEqual(["123 Main St", "Unit 4"]);
    expect(s.report().already).toEqual([]);
    // Undo puts the page's back.
    await s.undo();
    expect([val(doc, "a1"), val(doc, "a2")]).toEqual(["123 main st", "4"]);
  });

  it("a step filled by itself never changes it: 'check this', the profile's words one press away", async () => {
    const doc = parse(`<form><label for="st">Street Address</label><input id="st" value="123 main st"></form>`);
    const s = session(doc);
    await s.fillKnown(copy(), { auto: true });
    expect(val(doc, "st")).toBe("123 main st");
    expect(s.report().check).toEqual([expect.objectContaining({ value: "123 main st", want: "123 Main St, Unit 4" })]);
  });

  it("only a re-write counts: another street is never 'the same'", () => {
    expect(reformatOf("address_line1", "123 main st", "123 Main St")).toBe(true);
    expect(reformatOf("address_line1", "123 main st", "123 Main St, Unit 4")).toBe(true);
    expect(reformatOf("address_line2", "4", "Unit 4")).toBe(true);
    expect(reformatOf("address_line1", "123 Main St", "123 Main St")).toBe(false);
    expect(reformatOf("address_line1", "125 Main St", "123 Main St")).toBe(false);
    expect(reformatOf("address_line2", "7", "Unit 4")).toBe(false);
    expect(reformatOf("address_line2", "Apt 7", "Unit 4")).toBe(false);
    // Only a unit cut off the end is a truncation (spec 052 review).
    expect(reformatOf("address_line2", "Suite 30", "Suite 300")).toBe(false);
    expect(reformatOf("address_line1", "100 Main Street", "100 Main Street North")).toBe(false);
    expect(reformatOf("address_line1", "123 Main St Un", "123 Main St Unit 4")).toBe(false);
    expect(reformatOf("address_line1", "123 main st", "123 Main St Apt. 2B")).toBe(true);
    // Names: case only, never dropped words.
    expect(reformatOf("first_name", "marisol", "Marisol")).toBe(true);
    expect(reformatOf("first_name", "Mari", "Marisol")).toBe(false);
  });
});

describe("the site's re-written address is never offered as a profile update", () => {
  it("a box the user didn't type in says nothing new; one they typed in does", async () => {
    const doc = parse(`<form><label for="st">Street Address</label><input id="st"></form>`);
    const typed = new Set();
    const s = session(doc, { userEdited: (el) => typed.has(el) });
    const c = copy();
    await s.fillKnown(c);
    const box = doc.getElementById("st");
    box.value = "123 Southwest Main Street"; // the site's own re-write
    expect(s.typedProfile(c.values)).toEqual({});
    typed.add(box);
    box.value = "900 New Rd";
    expect(s.typedProfile(c.values)).toEqual({ address_line1: "900 New Rd" });
  });
});

describe("legal and preferred names", () => {
  // Workday's My Information, as its ids name the boxes.
  const WORKDAY = `<form>
    <div><label for="name--legalName--firstName">First Name</label><input id="name--legalName--firstName"></div>
    <div><label for="name--legalName--middleName">Middle Name</label><input id="name--legalName--middleName"></div>
    <div><label for="name--legalName--lastName">Last Name</label><input id="name--legalName--lastName"></div>
    <div><input type="checkbox" id="name--preferredCheck"><label for="name--preferredCheck">I have a preferred name</label></div>
    <div><label for="name--preferredName--firstName">First Name</label><input id="name--preferredName--firstName"></div>
    <div><label for="name--preferredName--lastName">Last Name</label><input id="name--preferredName--lastName"></div>
  </form>`;

  it("each name to its own box; the preferred name's tick is ticked", async () => {
    const doc = parse(WORKDAY);
    const keys = collectFields(doc, { visible: () => true }).map((f) => profileKeyFor(f));
    // (The tick reads as the preferred name's too: it's ticked, never typed in.)
    expect(keys).toEqual(["first_name", "middle_name", "last_name", "preferred_name", "preferred_name", "preferred_last_name"]);
    await session(doc).fillKnown(copy());
    expect(val(doc, "name--legalName--firstName")).toBe("Marisol");
    expect(val(doc, "name--legalName--middleName")).toBe("Wren");
    expect(doc.getElementById("name--preferredCheck").checked).toBe(true);
    expect(val(doc, "name--preferredName--firstName")).toBe("Wren");
    expect(val(doc, "name--preferredName--lastName")).toBe("Okafor");
  });

  it("no go-by name of its own (or the same as the legal one): the tick is left alone", async () => {
    for (const preferred_name of ["", "Marisol"]) {
      const doc = parse(WORKDAY);
      await session(doc).fillKnown(copy({ ...PROFILE, preferred_name }));
      expect(doc.getElementById("name--preferredCheck").checked).toBe(false);
    }
  });

  it("the go-by name a site read into the legal box is replaced by the legal name on a press", async () => {
    const doc = parse(WORKDAY.replace('id="name--legalName--firstName">', 'id="name--legalName--firstName" value="Wren">'));
    await session(doc).fillKnown(copy());
    expect(val(doc, "name--legalName--firstName")).toBe("Marisol");
    expect(goByName("wren", copy())).toBe(true);
    expect(goByName("Wren", copy({ ...PROFILE, preferred_name: "" }))).toBe(false);
  });

  it("elsewhere a go-by name in a First Name box may be the user's choice: 'check this', never written over", async () => {
    // A Greenhouse-style form (no legalName id), the user's go-by name there from a resumed draft.
    const doc = parse(`<form><label for="first_name">First Name</label><input id="first_name" name="first_name" value="Wren">
      <label for="last_name">Last Name</label><input id="last_name" name="last_name"></form>`);
    const s = session(doc);
    await s.fillKnown(copy());
    expect(val(doc, "first_name")).toBe("Wren");
    expect(s.report().check).toEqual([expect.objectContaining({ value: "Wren", want: "Marisol" })]);
    expect(s.report().already).toEqual([]);
    // One tap puts the legal name in.
    expect((await s.useWanted(s.report().check[0].id)).ok).toBe(true);
    expect(val(doc, "first_name")).toBe("Marisol");
  });

  it("another first name there is 'check this', never written over", async () => {
    const doc = parse(WORKDAY.replace('id="name--legalName--firstName">', 'id="name--legalName--firstName" value="Rosa">'));
    const s = session(doc);
    await s.fillKnown(copy());
    expect(val(doc, "name--legalName--firstName")).toBe("Rosa");
    expect(s.report().check.map((c) => c.value)).toContain("Rosa");
  });
});

describe("LinkedIn the way LinkedIn writes it", () => {
  it("https://www. in front, nothing after the profile's name", () => {
    expect(linkedinUrl("linkedin.com/in/wren-okafor-example")).toBe("https://www.linkedin.com/in/wren-okafor-example");
    expect(linkedinUrl("http://linkedin.com/in/wren-okafor-example/")).toBe("https://www.linkedin.com/in/wren-okafor-example");
    expect(linkedinUrl("https://uk.linkedin.com/in/wren-okafor-example?trk=x")).toBe("https://www.linkedin.com/in/wren-okafor-example");
    expect(linkedinUrl("https://www.linkedin.com/in/wren-okafor-example")).toBe("https://www.linkedin.com/in/wren-okafor-example");
    expect(linkedinUrl("https://wren.example")).toBe("https://wren.example");
    expect(profileValues(PROFILE, EMAIL).linkedin_url).toEqual(["https://www.linkedin.com/in/wren-okafor-example"]);
  });
});

describe("a page's old value is never 'already filled'", () => {
  it("an old salary saved from the box itself disagrees with the profile: check this", async () => {
    const doc = parse(`<form><label for="sal">Desired Salary</label><input id="sal" value="100,000"></form>`);
    const learned = [{ question_key: `site|careers.example|${normalizeQuestion("Desired Salary")}`, answer: "100,000" }];
    const s = session(doc);
    // (The job's pay is known and the profile's fits it, spec 053.)
    await s.fillKnown({ ...copy(PROFILE, learned), site: "careers.example", pay: { min: 60000, max: 90000, period: "yearly" } });
    expect(val(doc, "sal")).toBe("100,000");
    expect(s.report().already).toEqual([]);
    expect(s.report().check).toEqual([expect.objectContaining({ value: "100,000", want: "72000" })]);
  });

  it("the profile's own value there is already filled", async () => {
    const doc = parse(`<form><label for="sal">Desired Salary</label><input id="sal" value="72000"></form>`);
    const s = session(doc);
    await s.fillKnown({ ...copy(), pay: { min: 60000, max: 90000, period: "yearly" } });
    expect(s.report().already).toHaveLength(1);
  });
});

describe("Undo says when it can't", () => {
  it("a choice with none before can't be cleared: listed, never a silent no", async () => {
    const doc = parse(`<form><fieldset><legend>Do you have relatives working here?</legend>
      <label><input type="radio" name="rel" value="y">Yes</label><label><input type="radio" name="rel" value="n">No</label></fieldset>
      <label for="ci">City</label><input id="ci"></form>`);
    const s = session(doc);
    await s.fillKnown(copy(PROFILE, [{ question_key: normalizeQuestion("Do you have relatives working here?"), answer: "No" }]));
    const filled = s.report().entries.map((e) => e.label);
    expect(filled).toEqual(["Do you have relatives working here?", "City"]);
    const out = await s.undoDetail(null);
    expect(val(doc, "ci")).toBe("");
    expect(doc.querySelector('input[name="rel"]:checked')?.value).toBe("n");
    expect(out).toEqual({ undone: 1, failed: ["Do you have relatives working here?"] });
  });

  it("a choice the user changed on the page since is theirs: no failure reported, so nothing else is taken back (079 review)", async () => {
    const doc = parse(`<form><fieldset><legend>Do you have relatives working here?</legend>
      <label><input type="radio" name="rel" value="y">Yes</label><label><input type="radio" name="rel" value="n">No</label></fieldset></form>`);
    const s = session(doc);
    await s.fillKnown(copy(PROFILE, [{ question_key: normalizeQuestion("Do you have relatives working here?"), answer: "No" }]));
    expect(doc.querySelector('input[name="rel"]:checked')?.value).toBe("n");
    doc.querySelector('input[value="y"]').click();
    const out = await s.undoDetail(null);
    expect(doc.querySelector('input[name="rel"]:checked')?.value).toBe("y");
    expect(out).toEqual({ undone: 0, failed: [] });
  });

  it("a list of its own goes back to its 'Select One'", async () => {
    // Workday-style: a click portals its popup to <body>; a pick sets the button's text.
    const doc = new Window().document;
    doc.body.innerHTML = `<div data-automation-id="mainContent"><button type="button" aria-haspopup="listbox" id="b">Select One</button></div>`;
    const btn = doc.getElementById("b");
    let popup = null;
    btn.addEventListener("click", () => {
      if (popup) return void (popup.remove(), (popup = null));
      popup = doc.createElement("div");
      popup.setAttribute("data-automation-activepopup", "true");
      popup.innerHTML = `<ul role="listbox">${["Select One", "Yes", "No"].map((l) => `<li role="option"><div data-automation-id="promptOption">${l}</div></li>`).join("")}</ul>`;
      for (const o of popup.querySelectorAll('[data-automation-id="promptOption"]')) {
        o.addEventListener("click", () => {
          btn.textContent = o.textContent;
          popup.remove();
          popup = null;
        });
      }
      doc.body.appendChild(popup);
    });
    const field = { id: "b", el: btn, kind: "combobox", question: "Are you related to anyone here?", hints: {} };
    const snap = snapshot(field);
    expect(snap.shown).toBe("");
    expect(canRestore(field, snap)).toBe(true);
    btn.textContent = "Yes";
    expect(await restore(field, snap)).toBe(true);
    expect(btn.textContent).toBe("Select One");
  });

  it("a typed list with no clear button can't be emptied: said so", () => {
    const doc = parse(`<div><input role="combobox" id="c"></div>`);
    const field = { id: "c", el: doc.getElementById("c"), kind: "combobox", question: "Pick one", hints: {} };
    expect(canRestore(field, snapshot(field))).toBe(false);
  });
});

describe("Workday rows Job Catcher added", () => {
  it("words left in a search box are no choice: the row is still empty", () => {
    const doc = parse(`<div role="group" id="r"><div data-automation-id="multiselectInputContainer"><input value="Some Cert"></div></div>`);
    const row = doc.getElementById("r");
    expect(rowEmpty(row)).toBe(false);
    expect(rowEmpty(row, { searchText: false })).toBe(true);
  });
});

describe("the job's own résumé on its application", () => {
  const job = (over) => ({ id: "j1", job_listing_id: "l1", title: "Support Analyst", company: "Brightfold", location: "", url: "", applied: false, ...over });
  it("a SuccessFactors application step is the job saved from its listing there", () => {
    const listing = "https://career9.successfactors.example/career?company=brightfold&career_ns=job_listing&career_job_req_id=551234";
    const apply = "https://career9.successfactors.example/career?company=brightfold&career_ns=job_application&career_job_req_id=551234";
    const other = "https://career9.successfactors.example/career?company=brightfold&career_ns=job_application&career_job_req_id=559999";
    const jobs = [job({ url: listing, resume_id: "r-tailored" }), job({ id: "j2", title: "Desk Lead", url: "https://jobs.example/x" })];
    expect(bestJobMatch({ url: apply, title: "Career Opportunities" }, jobs)?.resume_id).toBe("r-tailored");
    expect(bestJobMatch({ url: other, title: "Career Opportunities" }, jobs)).toBeNull();
  });
});
