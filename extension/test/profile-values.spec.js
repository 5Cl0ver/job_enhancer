// Spec 084 T024: the values the new path puts in a box
// (src/autofill/profile/values.js, data-model section 7) and the decision it
// hands the kept gate (research D51). One test per row and box kind of the
// table, `negate` on yes_no, null for anything not in the table, the
// sponsorship rule for work authorization, and the gate's key.
import { describe, expect, it } from "vitest";
import { profileDecision, valueFor } from "../src/autofill/profile/values.js";
import { gate } from "../src/autofill/classify/precedence.js";

const opts = (...labels) => labels.map((label) => ({ label }));
const box = (kind, more = {}) => ({ kind, question: "Q", options: [], hints: {}, ...more });
const F = (type, more = {}) => ({ type, reuse: "everywhere", sensitive: false, label: "L", legacy_key: null, legacy_not_key: null, ...more });
const E = (value, more = {}) => ({ value, value_text: null, source: "you", confirmed: true, ...more });

const TEXT = ["text", "textarea", "editable"];
const CHOICE = ["select", "combobox", "radio", "buttons"];

describe("text, long_text, essay", () => {
  for (const type of ["text", "long_text", "essay"]) {
    it(`${type}: the string in a text box and a list, nothing in a check box or a date`, () => {
      for (const k of TEXT) expect(valueFor(F(type), E("Ada"), box(k))).toEqual(["Ada"]);
      for (const k of CHOICE) expect(valueFor(F(type), E("Ada"), box(k))).toEqual(["Ada"]);
      for (const k of ["checkbox", "checkbox_list", "chips", "date", "month"]) expect(valueFor(F(type), E("Ada"), box(k))).toBeNull();
    });
  }
  it("an empty string is no answer", () => {
    expect(valueFor(F("text"), E("  "), box("text"))).toBeNull();
  });
  it("a state or a country in the words today's path uses first, its other forms after (T030)", () => {
    expect(valueFor(F("text", { legacy_key: "state" }), E("OR"), box("text"))).toEqual(["Oregon", "OR"]);
    expect(valueFor(F("text", { legacy_key: "state" }), E("Oregon"), box("select"))).toEqual(["Oregon", "OR"]);
    expect(valueFor(F("text", { legacy_key: "state" }), E("Bavaria"), box("text"))).toEqual(["Bavaria"]);
    const usa = valueFor(F("text", { legacy_key: "country" }), E("United States"), box("select"));
    expect(usa[0]).toBe("United States");
    expect(usa).toContain("USA");
    // Any other text field is the string alone.
    expect(valueFor(F("text", { legacy_key: "city" }), E("OR"), box("text"))).toEqual(["OR"]);
  });
});

describe("yes_no", () => {
  it("Yes / No in a text box", () => {
    for (const k of TEXT) {
      expect(valueFor(F("yes_no"), E(true), box(k))).toEqual(["Yes"]);
      expect(valueFor(F("yes_no"), E(false), box(k))).toEqual(["No"]);
    }
  });
  it("the choice that means yes or no in a list (the driver's option match)", () => {
    for (const k of CHOICE) {
      expect(valueFor(F("yes_no"), E(true), box(k, { options: opts("Yes", "No") }))).toEqual(["Yes"]);
      expect(valueFor(F("yes_no"), E(false), box(k, { options: opts("Yes", "No") }))).toEqual(["No"]);
    }
  });
  it("negate flips first", () => {
    expect(valueFor(F("yes_no"), E(true), box("radio"), "negate")).toEqual(["No"]);
    expect(valueFor(F("yes_no"), E(false), box("text"), "negate")).toEqual(["Yes"]);
    expect(valueFor(F("yes_no"), E(false), box("checkbox"), "negate")).toEqual(["Yes"]);
  });
  it("a lone check box: ticked for yes, left for no", () => {
    expect(valueFor(F("yes_no"), E(true), box("checkbox"))).toEqual(["Yes"]);
    expect(valueFor(F("yes_no"), E(false), box("checkbox"))).toBeNull();
  });
  it("nothing in a check list, chips or a date", () => {
    for (const k of ["checkbox_list", "chips", "date", "month"]) expect(valueFor(F("yes_no"), E(true), box(k))).toBeNull();
  });
  it("a stored value that isn't a boolean is no answer", () => {
    expect(valueFor(F("yes_no"), E("maybe"), box("text"))).toBeNull();
  });
});

describe("choice", () => {
  it("the string in a text box or a list", () => {
    for (const k of [...TEXT, ...CHOICE]) expect(valueFor(F("choice"), E("Email"), box(k))).toEqual(["Email"]);
  });
  it("the one matching choice in a check list", () => {
    expect(valueFor(F("choice"), E("Email"), box("checkbox_list", { options: opts("Phone", "Email") }))).toEqual(["Email"]);
    expect(valueFor(F("choice"), E("Fax"), box("checkbox_list", { options: opts("Phone", "Email") }))).toBeNull();
    expect(valueFor(F("choice"), E("Email"), box("chips"))).toEqual(["Email"]);
  });
  it("nothing in a lone check box or a date", () => {
    for (const k of ["checkbox", "date", "month"]) expect(valueFor(F("choice"), E("Email"), box(k))).toBeNull();
  });
});

describe("multi_choice and list", () => {
  for (const type of ["multi_choice", "list"]) {
    it(`${type}: joined in a text box`, () => {
      for (const k of TEXT) expect(valueFor(F(type), E(["Full time", "Contract"]), box(k))).toEqual(["Full time, Contract"]);
    });
    it(`${type}: the first that matches in a list`, () => {
      expect(valueFor(F(type), E(["Part time", "Contract"]), box("select", { options: opts("Full time", "Contract") }))).toEqual(["Contract"]);
      expect(valueFor(F(type), E(["Temp"]), box("select", { options: opts("Full time", "Contract") }))).toBeNull();
      // A list drawn only when opened: every item, in order, for the driver.
      expect(valueFor(F(type), E(["Part time", "Contract"]), box("combobox"))).toEqual(["Part time", "Contract"]);
    });
    it(`${type}: every matching choice in a check list, each item in chips`, () => {
      expect(valueFor(F(type), E(["Contract", "Temp", "Full time"]), box("checkbox_list", { options: opts("Full time", "Part time", "Contract") }))).toEqual([
        "Contract, Full time",
      ]);
      expect(valueFor(F(type), E(["Temp"]), box("checkbox_list", { options: opts("Full time") }))).toBeNull();
      expect(valueFor(F(type), E(["Go", "SQL"]), box("chips"))).toEqual(["Go", "SQL"]);
    });
    it(`${type}: nothing in a lone check box or a date`, () => {
      for (const k of ["checkbox", "date", "month"]) expect(valueFor(F(type), E(["A"]), box(k))).toBeNull();
    });
  }
});

describe("number", () => {
  it("the number as text", () => {
    for (const k of TEXT) {
      expect(valueFor(F("number"), E(7), box(k))).toEqual(["7"]);
      expect(valueFor(F("number"), E({ value: 25, unit: "miles" }), box(k))).toEqual(["25"]);
    }
  });
  it("the choice whose range holds it", () => {
    const o = opts("Less than 1 year", "1-3 years", "4-6 years", "7+ years");
    expect(valueFor(F("number"), E(5), box("select", { options: o }))).toEqual(["4-6 years"]);
    expect(valueFor(F("number"), E(9), box("radio", { options: o }))).toEqual(["7+ years"]);
    expect(valueFor(F("number"), E(2025), box("select", { options: opts("2024", "2025") }))).toEqual(["2025"]);
    expect(valueFor(F("number"), E(50), box("buttons", { options: o.slice(0, 2) }))).toBeNull();
    // Drawn only when opened: the number, for the driver to match.
    expect(valueFor(F("number"), E(5), box("combobox"))).toEqual(["5"]);
  });
  it("nothing in a check box or a date", () => {
    for (const k of ["checkbox", "checkbox_list", "chips", "date", "month"]) expect(valueFor(F("number"), E(5), box(k))).toBeNull();
  });
});

describe("money", () => {
  const pay = (amount, period = "year", currency = "USD") => E({ amount, period, currency });
  it("the yearly amount without separators", () => {
    for (const k of TEXT) expect(valueFor(F("money"), pay(95000), box(k, { question: "Desired salary" }))).toEqual(["95000"]);
    expect(valueFor(F("money"), pay(8000, "month"), box("text", { question: "Desired salary" }))).toEqual(["96000"]);
    expect(valueFor(F("money"), pay(50, "hour"), box("text", { question: "Desired salary" }))).toEqual(["104000"]);
  });
  it("a box that asks per hour or per month is left", () => {
    expect(valueFor(F("money"), pay(95000), box("text", { question: "Desired hourly rate" }))).toBeNull();
    expect(valueFor(F("money"), pay(95000), box("text", { question: "Expected pay per month" }))).toBeNull();
  });
  it("the range that holds the yearly amount", () => {
    const o = opts("Select...", "$50,000 - $80,000", "$80,001 - $100,000", "$100k+");
    expect(valueFor(F("money"), pay(95000), box("select", { options: o, question: "Salary" }))).toEqual(["$80,001 - $100,000"]);
    expect(valueFor(F("money"), pay(150000), box("radio", { options: o, question: "Salary" }))).toEqual(["$100k+"]);
    expect(valueFor(F("money"), pay(20000), box("select", { options: o, question: "Salary" }))).toBeNull();
    expect(valueFor(F("money"), pay(95000), box("combobox", { question: "Salary" }))).toBeNull();
  });
  it("another currency than the profile's dollars is never converted", () => {
    expect(valueFor(F("money"), pay(95000, "year", "EUR"), box("text", { question: "Salary" }))).toBeNull();
  });
  it("nothing in a check box or a date", () => {
    for (const k of ["checkbox", "checkbox_list", "chips", "date", "month"]) expect(valueFor(F("money"), pay(1), box(k))).toBeNull();
  });
});

describe("date", () => {
  it("ISO, or MM/DD/YYYY when the box shows that order", () => {
    expect(valueFor(F("date"), E("2026-03-04"), box("text"))).toEqual(["2026-03-04"]);
    expect(valueFor(F("date"), E("2026-03-04"), box("text", { question: "Start date (MM/DD/YYYY)" }))).toEqual(["03/04/2026"]);
    expect(valueFor(F("date"), E("2026-03-04"), box("textarea", { hints: { placeholder: "mm/dd/yyyy" } }))).toEqual(["03/04/2026"]);
    expect(valueFor(F("date"), E("Two weeks after an offer"), box("text"))).toEqual(["Two weeks after an offer"]);
  });
  it("lists get the date for the driver (split dates)", () => {
    for (const k of CHOICE) expect(valueFor(F("date"), E("2026-03-04"), box(k))).toEqual(["2026-03-04"]);
  });
  it("YYYY-MM-DD in a date box, YYYY-MM in a month box", () => {
    expect(valueFor(F("date"), E("2026-03-04"), box("date"))).toEqual(["2026-03-04"]);
    expect(valueFor(F("date"), E("2026-03-04"), box("month"))).toEqual(["2026-03"]);
    expect(valueFor(F("date"), E("2026-03"), box("month"))).toEqual(["2026-03"]);
    expect(valueFor(F("date"), E("2026-03"), box("date"))).toBeNull();
    expect(valueFor(F("date"), E("ASAP"), box("date"))).toBeNull();
  });
  it("nothing in a check box", () => {
    for (const k of ["checkbox", "checkbox_list", "chips"]) expect(valueFor(F("date"), E("2026-03-04"), box(k))).toBeNull();
  });
});

describe("place", () => {
  it("its text in a text box or a list", () => {
    for (const k of [...TEXT, ...CHOICE]) expect(valueFor(F("place"), E({ text: "Denver, CO", city: "Denver" }), box(k))).toEqual(["Denver, CO"]);
  });
  it("nothing elsewhere", () => {
    for (const k of ["checkbox", "checkbox_list", "chips", "date", "month"]) expect(valueFor(F("place"), E({ text: "Denver" }), box(k))).toBeNull();
  });
});

describe("self_id", () => {
  const on = (...choices) => E({ on: true, choices });
  const off = E({ on: false, choices: [] });
  it("never typed", () => {
    for (const k of TEXT) expect(valueFor(F("self_id"), on("Woman"), box(k))).toBeNull();
  });
  it("on: the matching choice", () => {
    for (const k of CHOICE) expect(valueFor(F("self_id"), on("Woman"), box(k, { options: opts("Man", "Woman", "Decline to self-identify") }))).toEqual(["Woman"]);
    expect(valueFor(F("self_id"), on("Woman"), box("select", { options: opts("Male", "Non-binary") }))).toBeNull();
    // A list drawn only when opened: never guessed.
    expect(valueFor(F("self_id"), on("Woman"), box("combobox"))).toBeNull();
    // Read by meaning for a known self-identification list.
    const vet = box("radio", { options: opts("I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "I don't wish to answer") });
    expect(valueFor(F("self_id", { key: "selfid.veteran" }), on("I am not a protected veteran"), vet)).toEqual(["I am not a protected veteran"]);
  });
  it("not on: the decline choice if the list has one", () => {
    expect(valueFor(F("self_id"), off, box("select", { options: opts("Man", "Woman", "Decline to self-identify") }))).toEqual(["Decline to self-identify"]);
    expect(valueFor(F("self_id"), off, box("radio", { options: opts("Man", "Woman") }))).toBeNull();
  });
  it("a lone check box: ticked when on, left when not", () => {
    expect(valueFor(F("self_id"), on(), box("checkbox"))).toEqual(["Yes"]);
    expect(valueFor(F("self_id"), off, box("checkbox"))).toBeNull();
  });
  it("a check list: when on, the matching choices", () => {
    const o = opts("Asian", "Black", "White", "Prefer not to say");
    expect(valueFor(F("self_id"), on("White", "Asian"), box("checkbox_list", { options: o }))).toEqual(["White, Asian"]);
    expect(valueFor(F("self_id"), off, box("checkbox_list", { options: o }))).toBeNull();
  });
  it("nothing in a date", () => {
    expect(valueFor(F("self_id"), on("Woman"), box("date"))).toBeNull();
  });
});

describe("languages", () => {
  const langs = E([{ language: "Spanish", level: "fluent" }, "French"]);
  it("names joined in a text box", () => {
    for (const k of TEXT) expect(valueFor(F("languages"), langs, box(k))).toEqual(["Spanish, French"]);
  });
  it("the first name that matches in a list", () => {
    expect(valueFor(F("languages"), langs, box("select", { options: opts("English", "French") }))).toEqual(["French"]);
    expect(valueFor(F("languages"), langs, box("combobox"))).toEqual(["Spanish", "French"]);
  });
  it("every matching name in a check list", () => {
    expect(valueFor(F("languages"), langs, box("checkbox_list", { options: opts("French", "German", "Spanish") }))).toEqual(["Spanish, French"]);
    expect(valueFor(F("languages"), langs, box("chips"))).toEqual(["Spanish", "French"]);
  });
  it("nothing in a lone check box or a date", () => {
    for (const k of ["checkbox", "date", "month"]) expect(valueFor(F("languages"), langs, box(k))).toBeNull();
  });
});

describe("anything not in the table", () => {
  it("is null", () => {
    expect(valueFor(F("file"), E("x"), box("file"))).toBeNull();
    expect(valueFor(F("text"), E("x"), box("file"))).toBeNull();
    expect(valueFor(F("text"), E("x"), box("spin"))).toBeNull();
    expect(valueFor(F("mystery"), E("x"), box("text"))).toBeNull();
    expect(valueFor(null, E("x"), box("text"))).toBeNull();
    expect(valueFor(F("text"), null, box("text"))).toBeNull();
    expect(valueFor(F("text"), E(null), box("text"))).toBeNull();
    expect(valueFor(F("text"), E("x"), null)).toBeNull();
    expect(valueFor(F("text"), E({ a: 1 }), box("text"))).toBeNull();
  });
});

describe("the decision handed to the kept gate (D51)", () => {
  const auth = F("yes_no", { sensitive: true, legacy_key: "authorized_to_work", legacy_not_key: "not_authorized_to_work" });
  const copy = (fields = {}, more = {}) => ({ fields, needs_confirm: [], ...more });

  it("keyed by the field's first legacy key", () => {
    expect(profileDecision({ field_key: "auth.authorized" }, auth, E(true), box("radio"), copy())).toEqual({
      values: ["Yes"],
      source: "profile",
      key: "authorized_to_work",
      field_key: "auth.authorized",
    });
  });

  it("by the not_ key under negate, with the flipped value", () => {
    expect(profileDecision({ field_key: "auth.authorized", transform: "negate" }, auth, E(true), box("radio"), copy())).toMatchObject({
      values: ["No"],
      key: "not_authorized_to_work",
    });
  });

  it("by the catalog key when the field has no legacy key (or no not_ key under negate)", () => {
    const f = F("yes_no", { legacy_key: "over_18" });
    expect(profileDecision({ field_key: "app.applied_before" }, F("yes_no"), E(false), box("radio"), copy())).toMatchObject({ key: "app.applied_before" });
    expect(profileDecision({ field_key: "age.over_18" }, f, E(true), box("radio"), copy())).toMatchObject({ key: "over_18", values: ["Yes"] });
    expect(profileDecision({ field_key: "age.over_18", transform: "negate" }, f, E(true), box("radio"), copy())).toMatchObject({
      key: "age.over_18",
      values: ["No"],
    });
  });

  it("leaves work authorization for the user when they need sponsorship", () => {
    const fields = { "auth.sponsorship": E(true) };
    const d = profileDecision({ field_key: "auth.authorized" }, auth, E(true), box("radio"), copy(fields));
    expect(d).toEqual({ skip: "no_answer", key: "authorized_to_work", field_key: "auth.authorized", note: expect.stringMatching(/sponsorship/) });
    // No sponsorship needed: filled as usual.
    expect(profileDecision({ field_key: "auth.authorized" }, auth, E(true), box("radio"), copy({ "auth.sponsorship": E(false) }))).toMatchObject({
      values: ["Yes"],
    });
  });

  it("no entry: no_answer, or confirm_sensitive for an answer the bundle left out", () => {
    expect(profileDecision({ field_key: "auth.authorized" }, auth, null, box("radio"), copy())).toEqual({
      skip: "no_answer",
      key: "authorized_to_work",
      field_key: "auth.authorized",
    });
    expect(profileDecision({ field_key: "auth.authorized" }, auth, null, box("radio"), copy({}, { needs_confirm: ["auth.authorized"] }))).toEqual({
      skip: "confirm_sensitive",
      key: "authorized_to_work",
      field_key: "auth.authorized",
    });
  });

  it("a value not in the table: no_answer", () => {
    expect(profileDecision({ field_key: "contact.first_name" }, F("text", { legacy_key: "first_name" }), E("Ada"), box("checkbox"), copy())).toEqual({
      skip: "no_answer",
      key: "first_name",
      field_key: "contact.first_name",
    });
  });

  it("a lone check box left for a No is left quietly, as today", () => {
    expect(profileDecision({ field_key: "legal.drug_test" }, F("yes_no"), E(false), box("checkbox"), copy())).toEqual({
      skip: "unknown",
      quiet: true,
      key: "legal.drug_test",
      field_key: "legal.drug_test",
    });
  });

  it("a pay box that asks per hour: left with the gate's pay note", () => {
    const d = profileDecision(
      { field_key: "pay.expected" },
      F("money", { legacy_key: "desired_salary" }),
      E({ amount: 95000, period: "year", currency: "USD" }),
      box("text", { question: "Desired hourly rate" }),
      copy(),
    );
    expect(d).toMatchObject({ skip: "pay_range", key: "desired_salary", field_key: "pay.expected" });
    expect(d.note).toMatch(/hour/);
  });

  it("a self-ID answer is the user's own: marked sensitive, as today's path marks it", () => {
    const d = profileDecision({ field_key: "selfid.gender" }, F("self_id", { sensitive: true }), E({ on: true, choices: ["Woman"] }), box("select", { options: opts("Man", "Woman") }), copy());
    expect(d).toEqual({ values: ["Woman"], source: "profile", key: "selfid.gender", field_key: "selfid.gender", sensitive: true });
  });

  it("the gate reads it as it reads today's decisions", () => {
    // Authorized, no sponsorship needed: the kept gate picks the one Yes.
    const field = { kind: "radio", question: "Are you legally authorized to work in the United States?", options: opts("Yes", "No"), hints: {} };
    const d = profileDecision({ field_key: "auth.authorized" }, auth, E(true), field, copy({ "auth.sponsorship": E(false) }));
    const values = { authorized_to_work: ["Yes"], requires_sponsorship: ["No"], country: ["United States"] };
    expect(gate(field, { values }, d)).toMatchObject({ values: ["Yes"], key: "authorized_to_work", source: "profile" });
    // A question about another country: the gate still refuses.
    const away = { ...field, question: "Are you legally authorized to work in Canada?" };
    expect(gate(away, { values }, profileDecision({ field_key: "auth.authorized" }, auth, E(true), away, copy()))).toMatchObject({ skip: "unknown" });
  });
});
