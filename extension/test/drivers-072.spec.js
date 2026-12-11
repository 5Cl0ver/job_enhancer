// @vitest-environment happy-dom
// 072 D2 — widget drivers. Each dropdown library's shape lives in
// src/autofill/drivers/; `driverFor` names the driver a box is, and the fill
// record carries that id (never a label or a value). Told apart on REAL
// recorded pages only (test/real, test/bank/pages: structure real, text
// replaced).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectFields } from "../src/autofill/scan.js";
import { driverFor } from "../src/autofill/drivers/index.js";
import { cleanRecord } from "../src/autofill/fillRecord.js";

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
