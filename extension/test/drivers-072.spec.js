// @vitest-environment happy-dom
// 072 D2 — widget drivers. Each dropdown library's shape lives in
// src/autofill/drivers/; `driverFor` names the driver a box is, and the fill
// record carries that id (never a label or a value). Told apart on REAL
// recorded pages only (test/real, test/bank/pages: structure real, text
// replaced).
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectFields } from "../src/autofill/scan.js";
import { driverFor } from "../src/autofill/drivers/index.js";
import { cleanRecord } from "../src/autofill/fillRecord.js";
import { profileKeyFor } from "../src/autofill/classify/profileKeys.js";
import { readField, writeField } from "../src/autofill/widgets.js";

const here = dirname(fileURLToPath(import.meta.url));
const page = (path) => new DOMParser().parseFromString(readFileSync(join(here, path), "utf8"), "text/html");
const visible = (el) => !el.closest("[hidden], [aria-hidden='true']");
const lists = (path) => collectFields(page(path), { visible }).filter((f) => ["combobox", "chips"].includes(f.kind));
const box = (path, start) => collectFields(page(path), { visible }).find((f) => f.question.startsWith(start));

describe("driverFor tells each list library apart on real pages", () => {
  it("Greenhouse's react-select inputs are react_select", () => {
    const found = lists("real/greenhouse-c2-1.html");
    expect(found.length).toBeGreaterThan(3);
    expect(new Set(found.map((f) => driverFor(f)?.id))).toEqual(new Set(["react_select"]));
  });

  it("Dayforce's Ant Design selects are rc_select", () => {
    const found = lists("bank/pages/dayforce-1-step1.html");
    expect(found.length).toBeGreaterThan(3);
    expect(new Set(found.map((f) => driverFor(f)?.id))).toEqual(new Set(["rc_select"]));
  });

  it("Workday's listbox buttons are workday_list", () => {
    const found = lists("real/workday-c1-1.html");
    expect(found.length).toBeGreaterThan(1);
    expect(new Set(found.map((f) => driverFor(f)?.id))).toEqual(new Set(["workday_list"]));
  });

  it("iCIMS's drawn lists over a hidden <select> are icims_drawn", () => {
    const found = lists("bank/pages/icims-1-step2.html");
    expect(found.length).toBeGreaterThan(3);
    expect(new Set(found.map((f) => driverFor(f)?.id))).toEqual(new Set(["icims_drawn"]));
  });

  it("a text box or a plain <select> is no driver's", () => {
    expect(driverFor(box("real/greenhouse-c2-1.html", "First Name"))).toBeNull();
    const select = collectFields(page("real/lever-a-1.html"), { visible }).find((f) => f.kind === "select");
    expect(driverFor(select)).toBeNull();
  });
});

describe("the fill record names the driver, and nothing else about the box", () => {
  const raw = (box) => ({ client_record_id: "fr_0123456789ab", host: "job-boards.greenhouse.io", boxes: [box] });
  const base = { meaning: "state", widget: "combobox", source: "profile", outcome: "verified", method: "set" };

  it("keeps a driver id", () => {
    expect(cleanRecord(raw({ ...base, driver: "react_select" })).boxes[0].driver).toBe("react_select");
  });

  it("drops anything that isn't a short id (a label, a value, too long)", () => {
    for (const bad of ["Select...", "Oregon", "react-select", `a${"b".repeat(30)}`, 7, null]) {
      expect(cleanRecord(raw({ ...base, driver: bad })).boxes[0]).not.toHaveProperty("driver");
    }
  });

  it("a box with no driver has no driver key (records as before)", () => {
    expect(Object.keys(cleanRecord(raw(base)).boxes[0]).sort()).toEqual(["meaning", "method", "outcome", "reason_code", "source", "widget"]);
  });
});

// 072 D2b — react-datepicker (Ashby) and the "Select..." lists (Greenhouse).
describe("a react-datepicker box is a date, asked by its own label (real Ashby page)", () => {
  afterEach(() => vi.useRealTimers());
  const dateBox = () => collectFields(page("real/ashby-a-1.html"), { visible }).find((f) => f.el.matches(".react-datepicker__input-container > input"));

  it("is read as the start-date question, never its 'Pick date...' placeholder", () => {
    const f = dateBox();
    expect(f.kind).toBe("date");
    expect(f.question).toBe("When can you start a new role?");
    expect(driverFor(f)?.id).toBe("react_datepicker");
    expect(profileKeyFor(f)).toBe("start_date");
  });

  it("takes a date typed as MM/DD/YYYY and says it's filled only when it shows that date", async () => {
    const f = dateBox();
    const res = await writeField(f, ["2026-12-15"]);
    expect(res).toMatchObject({ ok: true, actual: "12/15/2026" });
    expect(f.el.value).toBe("12/15/2026");
  });

  it("a notice period becomes the date it ends, and says so", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T12:00:00"));
    const f = dateBox();
    const res = await writeField(f, ["2 weeks"]);
    expect(res).toMatchObject({ ok: true, actual: "12/25/2026" });
    expect(res.note).toMatch(/from your notice period \(2 weeks\)/);
  });

  it("its box doesn't say its format ('Pick date...') and the date reads both ways: left for the user, nothing written", async () => {
    const f = dateBox();
    const res = await writeField(f, ["2026-03-04"]);
    expect(res).toMatchObject({ ok: false, reason: "date_order" });
    expect(res.note).toMatch(/March 4, 2026/);
    expect(f.el.value).toBe("");
  });

  it("no date in the answer: nothing written", async () => {
    const f = dateBox();
    expect(await writeField(f, ["whenever suits"])).toMatchObject({ ok: false, reason: "no_data" });
    expect(f.el.value).toBe("");
  });

  it("the fill record names it", () => {
    const raw = { client_record_id: "fr_0123456789ab", host: "jobs.ashbyhq.com", boxes: [{ meaning: "start_date", widget: "date", source: "profile", outcome: "verified", method: "set", driver: "react_datepicker" }] };
    expect(cleanRecord(raw).boxes[0].driver).toBe("react_datepicker");
  });
});

describe("a list button shows 'Select...': its question is the label of the box around it (real Greenhouse page)", () => {
  it("no list is asked as 'Select...'", () => {
    const found = lists("real/greenhouse-a-2.html");
    expect(found.length).toBe(13);
    expect(found.filter((f) => /^select/i.test(f.question))).toEqual([]);
  });

  it("each takes its own label: the sponsorship list is the sponsorship question", () => {
    const qs = lists("real/greenhouse-a-2.html").map((f) => f.question);
    expect(qs).toContain("Are you willing to work from the office location of the job?");
    expect(qs).toContain("Where did you hear about this job?");
    const f = box("real/greenhouse-a-2.html", "Will you now, or in the future, require sponsorship");
    expect(f.kind).toBe("combobox");
    expect(profileKeyFor(f)).toBe("requires_sponsorship");
  });
});

// 072 D2b review: the reviewer's two repros, kept as they were sent.
const parse = (html) => new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, "text/html");

describe("a date picker writes the date in the order its box shows (review repro)", () => {
  const picker = (placeholder) =>
    collectFields(parse(`<label>Earliest start date</label><div class="react-datepicker-wrapper"><div class="react-datepicker__input-container"><input placeholder="${placeholder}"></div></div>`), { visible: () => true })[0];

  it("DD/MM/YYYY gets 04/03/2026 for 4 March, never 03/04/2026", async () => {
    const f = picker("DD/MM/YYYY");
    expect(f.kind).toBe("date");
    expect(await writeField(f, ["2026-03-04"])).toMatchObject({ ok: true, actual: "04/03/2026" });
  });

  it("MM/DD/YYYY and YYYY-MM-DD each get their own order", async () => {
    expect(await writeField(picker("MM/DD/YYYY"), ["2026-03-04"])).toMatchObject({ ok: true, actual: "03/04/2026" });
    expect(await writeField(picker("YYYY-MM-DD"), ["2026-03-04"])).toMatchObject({ ok: true, actual: "2026-03-04" });
  });

  it("a box that shows the day and month swapped is never 'filled'", async () => {
    const f = picker("DD/MM/YYYY");
    // The page turns what was typed round (as a site reading it the other way would show it).
    f.el.addEventListener("blur", () => {
      f.el.value = "03/04/2026";
    });
    expect(await writeField(f, ["2026-03-04"])).toMatchObject({ ok: false, reason: "rejected" });
  });
});

describe("a section's heading never names the lists inside it (review repro)", () => {
  it("each list keeps its own question", () => {
    const doc = parse(
      '<h3 id="h">Work authorization</h3><section aria-labelledby="h"><div><label>Will you require visa sponsorship?</label><div><div role="combobox">Select...</div></div></div><div><label>Are you willing to relocate?</label><div><div role="combobox">Select...</div></div></div></section>',
    );
    const found = collectFields(doc, { visible: () => true }).filter((f) => f.kind === "combobox");
    expect(found.map((f) => f.question)).toEqual(["Will you require visa sponsorship?", "Are you willing to relocate?"]);
    expect(found.map((f) => profileKeyFor(f))).toEqual(["requires_sponsorship", "willing_to_relocate"]);
  });
});

// 072 D2c — select2 (Lever's school list, test/real/lever-072-1.html: a live
// Lever apply page saved after its scripts drew the list).
describe("a select2 list is told apart, asked by its own question, and filled only when it shows the choice", () => {
  const school = () => lists("real/lever-072-1.html").find((f) => f.el.matches(".select2-selection"));

  it("is the select2 driver's, asked 'Which school do you attend?' (never 'no label'), the profile's school", () => {
    const f = school();
    expect(f.kind).toBe("combobox");
    expect(driverFor(f)?.id).toBe("select2");
    expect(f.question).toBe("Which school do you attend?");
    expect(profileKeyFor(f)).toBe("school");
  });

  it("its placeholder is no choice", () => {
    expect(readField(school())).toBe("");
  });

  it("a page that doesn't draw the choice: never 'filled' (the box must SHOW it)", async () => {
    const f = school();
    const res = await writeField(f, ["Stanford University"]);
    expect(res.ok).toBe(false);
    expect(readField(f)).toBe("");
  });

  it("the choice is found among ALL the hidden list's schools and shown as select2 shows it", async () => {
    const f = school();
    const src = f.el.closest(".select2-container").previousElementSibling;
    expect(src.options.length).toBeGreaterThan(2000);
    // select2's own part: on its <select>'s change it draws the chosen option's words.
    src.addEventListener("change", () => {
      const r = f.el.querySelector(".select2-selection__rendered");
      const label = src.options[src.selectedIndex]?.textContent || "";
      r.textContent = label;
      r.setAttribute("title", label);
    });
    const res = await writeField(f, ["Stanford University"]);
    expect(res).toMatchObject({ ok: true, actual: "Stanford University" });
    expect(src.value).toBe("Stanford University");
  });

  it("a school that isn't in its list: nothing chosen", async () => {
    const f = school();
    expect(await writeField(f, ["Harborview Community College of Nowhere"])).toMatchObject({ ok: false, reason: "no_option" });
  });

  it("Lever's school questions are the profile's school", () => {
    for (const q of ["Which school do you attend?", "Which university do you currently attend?", "Which college did you attend?"]) {
      expect(profileKeyFor({ question: q, kind: "combobox", hints: {} })).toBe("school");
    }
    for (const q of ["Which school would you like to visit?", "Did you attend a coding bootcamp?"]) {
      expect(profileKeyFor({ question: q, kind: "combobox", hints: {} })).not.toBe("school");
    }
  });
});

// 072 D2c review: a list's own label beside it wins over its fieldset's legend (the reviewer's repro, as sent).
describe("a list's own label wins over the legend of the group around it (review repro)", () => {
  it("'Will you require visa sponsorship?', never 'Work authorization'", () => {
    const doc = new DOMParser().parseFromString(
      '<!doctype html><html><body><fieldset><legend>Work authorization</legend><div><label>Will you require visa sponsorship?</label><div><div role="combobox">Select...</div></div></div></fieldset></body></html>',
      "text/html",
    );
    const [f] = collectFields(doc, { visible: () => true }).filter((x) => x.kind === "combobox");
    expect(f.question).toBe("Will you require visa sponsorship?");
    expect(profileKeyFor(f)).toBe("requires_sponsorship");
  });
});

// 072 D2c review: only the very school, never one sharing words with it.
describe("a select2 school is the school itself, never a look-alike (review repro)", () => {
  const school = () => lists("real/lever-072-1.html").find((f) => f.el.matches(".select2-selection"));
  const drawn = (f) => {
    const src = f.el.closest(".select2-container").previousElementSibling;
    src.addEventListener("change", () => {
      const r = f.el.querySelector(".select2-selection__rendered");
      const label = src.options[src.selectedIndex]?.textContent || "";
      r.textContent = label;
      r.setAttribute("title", label);
    });
    return src;
  };

  it("'Clark College' (not in the list) is never 'Lewis & Clark College': no choice, the box left alone", async () => {
    const f = school();
    const src = drawn(f);
    expect(await writeField(f, ["Clark College"])).toMatchObject({ ok: false, reason: "no_option" });
    expect(src.value).toBe("");
    expect(readField(f)).toBe("");
  });

  it("'Community College' is never 'Lethbridge Community College'", async () => {
    expect(await writeField(school(), ["Community College"])).toMatchObject({ ok: false, reason: "no_option" });
  });

  it("'Lewis and Clark College' is 'Lewis & Clark College'", async () => {
    const f = school();
    drawn(f);
    expect(await writeField(f, ["Lewis and Clark College"])).toMatchObject({ ok: true, actual: "Lewis & Clark College" });
  });
});

describe("a date's Month / Year lists keep the fieldset's question (review)", () => {
  it("'When did you graduate?', never 'Month' or 'Year'", () => {
    const doc = new DOMParser().parseFromString(
      '<!doctype html><html><body><fieldset><legend>When did you graduate?</legend><div><label>Month</label><div><div role="combobox">Select...</div></div></div><div><label>Year</label><div><div role="combobox">Select...</div></div></div></fieldset></body></html>',
      "text/html",
    );
    const found = collectFields(doc, { visible: () => true }).filter((x) => x.kind === "combobox");
    expect(found.map((f) => f.question)).toEqual(["When did you graduate?", "When did you graduate?"]);
  });
});
