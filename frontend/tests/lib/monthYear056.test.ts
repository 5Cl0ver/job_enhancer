import { describe, expect, it } from "vitest";
import { readMonth, readYear, showMonth } from "@/lib/monthYear";

// Spec 056 D1: a month or year box is read the way it was meant, or says why
// it can't be saved: never quietly emptied.
describe("a month box", () => {
  it("reads numbers and month names", () => {
    expect(readMonth("3")).toEqual({ ok: true, value: 3 });
    expect(readMonth("03")).toEqual({ ok: true, value: 3 });
    expect(readMonth(" Feb ")).toEqual({ ok: true, value: 2 });
    expect(readMonth("September")).toEqual({ ok: true, value: 9 });
    expect(readMonth("sept.")).toEqual({ ok: true, value: 9 });
  });

  it("empty is empty; anything else says why", () => {
    expect(readMonth("")).toEqual({ ok: true, value: null });
    expect(readMonth("13")).toEqual({ ok: false, why: "A month is 1 to 12." });
    expect(readMonth("0")).toMatchObject({ ok: false });
    expect(readMonth("Febr")).toMatchObject({ ok: false });
    expect(readMonth("3/2023")).toMatchObject({ ok: false });
  });

  it("shows a saved month as two numbers", () => {
    expect(showMonth(3)).toBe("03");
    expect(showMonth(null)).toBe("");
  });
});

describe("a year box", () => {
  it("takes four numbers in range; else says why", () => {
    expect(readYear("2023")).toEqual({ ok: true, value: 2023 });
    expect(readYear("")).toEqual({ ok: true, value: null });
    expect(readYear("23")).toEqual({ ok: false, why: "Type the year with 4 numbers, like 2023." });
    expect(readYear("1850")).toMatchObject({ ok: false });
    expect(readYear("20233")).toMatchObject({ ok: false });
  });
});
