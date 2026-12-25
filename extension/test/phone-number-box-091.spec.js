// @vitest-environment happy-dom
// Spec 091, Prove run 2 (a fresh live page): a "Phone Number" box that takes
// numbers only (<input type="number">) kept "142" of "(503) 555-0142" and
// was listed as filled, "the site changed this". Part of a phone number is
// never the number: the box gets the number's digits, and a box left holding
// only part of it is put back as it was. Made-up applicant.
import { describe, expect, it } from "vitest";
import { collectFields } from "../src/autofill/scan.js";
import { garbledPhone, writeField } from "../src/autofill/widgets.js";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");

describe("a phone in a numbers-only box", () => {
  it("part of the number is not the number", () => {
    expect(garbledPhone("142", "(503) 555-0142")).toBe(true);
    expect(garbledPhone("0142", "+1 503 555 0142")).toBe(true);
    expect(garbledPhone("503", "(503) 555-0142")).toBe(true);
    // The whole number, with or without the profile's own +1, still is.
    expect(garbledPhone("5035550142", "(503) 555-0142")).toBe(false);
    expect(garbledPhone("5035550142", "+1 503 555 0142")).toBe(false);
    expect(garbledPhone("15035550142", "(503) 555-0142")).toBe(false);
    // Not a phone: left to the other checks.
    expect(garbledPhone("979", "97999")).toBe(false);
  });

  it("gets the digits alone, never the brackets and dashes it would drop", async () => {
    const doc = parse(`<form><label for="p">Phone Number</label><input id="p" type="number"></form>`);
    const field = collectFields(doc, { visible: () => true }).find((f) => f.el.id === "p");
    const res = await writeField(field, ["(503) 555-0142"]);
    expect(doc.getElementById("p").value).toBe("5035550142");
    expect(res.ok).toBe(true);
  });

  it("a text box still gets the number as the profile writes it", async () => {
    const doc = parse(`<form><label for="p">Phone Number</label><input id="p" type="tel"></form>`);
    const field = collectFields(doc, { visible: () => true }).find((f) => f.el.id === "p");
    await writeField(field, ["(503) 555-0142"]);
    expect(doc.getElementById("p").value).toBe("(503) 555-0142");
  });
});
