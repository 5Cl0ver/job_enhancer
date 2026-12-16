// Spec 084 T022: Job Catcher's copy of 083's question cleaner
// (src/autofill/profile/clean.js), run against the same vectors as the app's
// cleaner (backend/tests/data/clean_vectors.json, research D46). Never edit a
// vector to make this pass: the Python cleaner is the authority.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanQuestion, legacyKey, tokens } from "../src/autofill/profile/clean.js";

const here = dirname(fileURLToPath(import.meta.url));
const VECTORS = JSON.parse(readFileSync(join(here, "../../backend/tests/data/clean_vectors.json"), "utf8")).vectors;

describe("the shared vectors", () => {
  it("are all here", () => {
    expect(VECTORS.length).toBeGreaterThanOrEqual(34);
  });
  it.each(VECTORS.map((v) => [JSON.stringify(v.input), v]))("%s cleans as the app cleans it", (_, v) => {
    expect(cleanQuestion(v.input)).toBe(v.clean_question);
    expect(legacyKey(v.input)).toBe(v.legacy_key);
  });
});

describe("the edges the vectors don't name", () => {
  it("never throws on a missing or odd question", () => {
    expect(cleanQuestion(null)).toBe("");
    expect(cleanQuestion(undefined)).toBe("");
    expect(cleanQuestion(42)).toBe("42");
    expect(legacyKey(null)).toBe("");
  });
  it("keeps the pivot words, which change the meaning", () => {
    expect(cleanQuestion("Are you not able to work now?")).toBe("not able work now");
    expect(cleanQuestion("Have you never worked here?")).toBe("have never work here");
  });
  it("splits contractions as the app does", () => {
    expect(cleanQuestion("Can't you relocate?")).toBe("can t relocate");
  });
  it("folds casefold-only letters and drops accents", () => {
    expect(cleanQuestion("Straße")).toBe("strasse");
    expect(cleanQuestion("Résumé")).toBe("resume");
  });
  it("keeps 'required' inside a non-Latin word, as Python's Unicode word edges do", () => {
    expect(cleanQuestion("年required")).toBe("年required");
    expect(cleanQuestion("Name required")).toBe("name");
  });
  it("cuts at 255 letters, not UTF-16 units", () => {
    const long = "年".repeat(300);
    expect([...cleanQuestion(long)].length).toBe(255);
  });
  it("tokens split the cleaned wording", () => {
    expect(tokens("How old are you?")).toEqual(["age"]);
    expect(tokens("")).toEqual([]);
  });
});
