// @vitest-environment happy-dom
// Spec 056 (B): ADP Workforce Now, on its real markup (test/real/adp-056-*.html:
// structure real, every name and text invented).
// B1 a box that keeps only what's typed key by key; B2 the review step
// checked against the profile; B3 the employer from the header logo.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractJob } from "../src/extract/index.js";
import { adpCompany } from "../src/extract/adp.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { readReview, reviewChecks } from "../src/autofill/review.js";
import { typeInto, typeKeys, writeField } from "../src/autofill/widgets.js";

const here = dirname(fileURLToPath(import.meta.url));
const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const real = (name) => {
  const html = readFileSync(join(here, "real", name), "utf8");
  const url = /real-posting ats=\S+ url=(\S+)/.exec(html)[1];
  return { doc: parse(html), url };
};

const PROFILE = {
  first_name: "Wren",
  last_name: "Calloway",
  email: "wren@example.com",
  phone: "555-010-4477",
  address_line1: "12 Ferry Lane",
  city: "Harborview",
  state: "OR",
  postal_code: "97000",
  country: "United States",
  desired_salary: 85000,
};
const values = (p = PROFILE) => profileValues({ ...p }, p.email);

describe("B3 ADP job view: the employer from the career center's header logo", () => {
  it("reads the company the logo names, with the title, place and description", () => {
    const { doc, url } = real("adp-056-1.html");
    const job = extractJob(doc, url);
    expect(job.company).toBe("Quillon Instruments, Inc.");
    expect(job.title).toBe("Bench Test Technician");
    expect(job.location).toBe("Fernwick, QX, US");
    expect(job.description).toMatch(/^Position: Bench Test Technician/);
  });

  it("no logo, a bare 'Logo' or ADP's own: left for the person, never guessed", () => {
    expect(extractJob(real("adp-054b-1.html").doc, real("adp-054b-1.html").url).company).toBe("");
    const logo = (alt) => parse(`<div class="header-logo-container"><img class="header-logo" id="imgLogo" alt="${alt}"></div>`);
    expect(adpCompany(logo("Logo"))).toBe("");
    expect(adpCompany(logo(""))).toBe("");
    expect(adpCompany(logo("ADP Logo"))).toBe("");
    expect(adpCompany(logo("Ostrel Catalogo Logo"))).toBe("Ostrel Catalogo");
    // The site's own words are never an employer.
    for (const alt of ["Careers", "Careers Logo", "Career Center", "Career Center Logo", "Career Site", "Jobs", "Jobs Logo", "Recruiting", "Recruiting Logo"]) {
      expect(adpCompany(logo(alt)), alt).toBe("");
    }
  });
});

describe("B2 ADP's 'Review your application': what differs from the profile", () => {
  const { doc } = real("adp-056-review.html");

  it("reads the Personal Information rows by their icons, and the questions", () => {
    const review = readReview(doc);
    expect(review.rows.slice(0, 5).map((r) => r.key)).toEqual(["name", "email", "phone", "phone", "address"]);
    expect(review.rows.find((r) => r.key === "desired_salary")).toMatchObject({ label: "What is your desired salary?", value: "60000 USD Annually" });
  });

  it("lists the old draft's name, email, other phone, address and salary; the matching phone and blank answers aren't", () => {
    const checks = reviewChecks(readReview(doc), values());
    expect(checks.map((c) => [c.label, c.value, c.want])).toEqual([
      ["Name", "Wren Old", "Wren Calloway"],
      ["Email", "wren.old@example.com", "wren@example.com"],
      ["Phone", "555-010-9999", "555-010-4477"],
      ["Address", "12 Elm Street, Apt 3, Harborview, Oregon 97000, Fernwick, US", "12 Ferry Lane, Harborview, Oregon 97000"],
      ["What is your desired salary?", "60000 USD Annually", "85000"],
    ]);
    expect(checks.every((c) => c.readonly)).toBe(true);
  });

  it("an address with its county and country, and street words shortened, agrees", () => {
    const p = { ...PROFILE, address_line1: "12 Elm St Apt 3", email: "wren.old@example.com", first_name: "Wren", last_name: "Old", desired_salary: 60000, phone: "+1 (555) 010-9999" };
    const checks = reviewChecks(readReview(doc), values(p));
    // Only the first phone (another number) is left.
    expect(checks.map((c) => c.label)).toEqual(["Phone"]);
  });

  it("not a review page: null", () => {
    expect(readReview(real("adp-056-1.html").doc)).toBeNull();
  });
});

describe("B1 a box that keeps only what is typed key by key", () => {
  // The model: the page's own copy of the box follows its keys; leaving the
  // box draws that copy (a value set or pasted in without keys is dropped).
  function keyBox() {
    const doc = parse(`<label for="f">First Name</label><input id="f" type="text" maxlength="50">`);
    const el = doc.getElementById("f");
    let model = "";
    el.addEventListener("keyup", () => (model = el.value));
    el.addEventListener("blur", () => (el.value = model));
    el.addEventListener("change", () => (el.value = model));
    return { doc, el };
  }

  it("typeKeys leaves the text in it", () => {
    const { el } = keyBox();
    expect(typeKeys(el, "Wren")).toBe(true);
    expect(el.value).toBe("Wren");
  });

  it("a fill takes: set, then typed, then key by key", async () => {
    const { el } = keyBox();
    const res = await writeField({ id: "f", el, kind: "text", question: "First Name", hints: { maxLength: 50 } }, ["Wren"]);
    expect(res.ok).toBe(true);
    expect(el.value).toBe("Wren");
  });

  it("a key the page refuses isn't typed; never a password box", () => {
    const doc = parse(`<input id="d" type="text"><input id="p" type="password">`);
    const d = doc.getElementById("d");
    d.addEventListener("keydown", (e) => /\d/.test(e.key) || e.preventDefault());
    typeKeys(d, "a1b2");
    expect(d.value).toBe("12");
    expect(typeKeys(doc.getElementById("p"), "x")).toBe(false);
  });

  it("only a short one-line value in an input box; never a one-time-code box", async () => {
    const doc = parse(`<textarea id="t"></textarea><input id="c" type="text" autocomplete="one-time-code"><input id="s" type="text">`);
    expect(typeKeys(doc.getElementById("t"), "Hello")).toBe(false);
    expect(typeKeys(doc.getElementById("c"), "123456")).toBe(false);
    expect(typeInto(doc.getElementById("c"), "123456")).toBe(false);
    expect(typeKeys(doc.getElementById("s"), "x".repeat(101))).toBe(false);
    expect(doc.getElementById("s").value).toBe("");
    // A long answer in a box that keeps only keys: left "rejected", never typed key by key.
    const { el } = keyBox();
    const res = await writeField({ id: "f", el, kind: "text", question: "First Name", hints: {} }, ["y".repeat(120)]);
    expect(res.ok).toBeFalsy();
    expect(el.value).toBe("");
  });
});
