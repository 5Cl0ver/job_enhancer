// Spec 084 T023: the local match (src/autofill/profile/match.js and
// matchIndex.js) against the server's vectors (backend/tests/data/
// match_vectors.json, research D46) and the server's own index
// (test/fixtures/match-index.json, rebuilt by backend/tests/
// test_profile_match_index_copy.py). A case the Python matcher settles in an
// exact layer gets the same field and decision here; every other case gets
// `null`, so the box goes to the server. Never edit a vector or the index
// copy to make this pass.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanQuestion } from "../src/autofill/profile/clean.js";
import { fits, matchLocal, optionSets } from "../src/autofill/profile/match.js";
import { readIndex } from "../src/autofill/profile/matchIndex.js";

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => JSON.parse(readFileSync(join(here, p), "utf8"));
const VECTORS = read("../../backend/tests/data/match_vectors.json").vectors;
const COPY = read("fixtures/match-index.json");
const BASE = COPY.index;
const EXACT = new Set(["user_wording", "shared_wording", "catalog_example", "seed_wording"]);

/** The index the server sends the user of this vector: a fresh object. */
function indexFor(v) {
  const extra = COPY.vectors[v.id] || { wordings: {}, fields: {} };
  return {
    ...BASE,
    wordings: { ...BASE.wordings, ...extra.wordings },
    fields: { ...BASE.fields, ...extra.fields },
  };
}

const box = (v) => ({ question: v.question, kind: v.kind || "text", options: v.options || [] });

/** A box from a few words, with the base index. */
const local = (question, kind = "text", options = []) => matchLocal({ question, kind, options }, BASE);

describe("the server's vectors", () => {
  it("are all here, and the index copy names each vector it extends", () => {
    expect(VECTORS.length).toBeGreaterThanOrEqual(112);
    const ids = new Set(VECTORS.map((v) => v.id));
    for (const id of Object.keys(COPY.vectors)) expect(ids.has(id)).toBe(true);
    // Every case that brings its own or shared wordings is in the copy.
    for (const v of VECTORS) {
      if (v.user_wordings || v.shared_wordings) expect(COPY.vectors[v.id], v.id).toBeTruthy();
    }
  });

  const exact = VECTORS.filter((v) => EXACT.has(v.expect.layer));
  const rest = VECTORS.filter((v) => !EXACT.has(v.expect.layer));

  it("cover the exact layers and the rest", () => {
    expect(exact.length).toBeGreaterThanOrEqual(40);
    expect(rest.length).toBeGreaterThanOrEqual(60);
  });

  it.each(exact.map((v) => [v.id, v]))("%s: an exact layer gives the Python field and decision", (_, v) => {
    const got = matchLocal(box(v), indexFor(v));
    if (v.expect.decision === "fill" || v.expect.decision === "never") {
      expect(got).toEqual({ field_key: v.expect.field_key, layer: v.expect.layer, decision: v.expect.decision });
    } else {
      expect(got).toBeNull(); // any other decision is the server's to make
    }
  });

  it.each(rest.map((v) => [v.id, v]))("%s: every other case goes to the server", (_, v) => {
    expect(matchLocal(box(v), indexFor(v))).toBeNull();
  });
});

describe("check boxes that may be a statement", () => {
  it("step aside on an attest word even on an exact hit", () => {
    // "I agree" is a catalog example of legal.agreement: on a check box the
    // server runs step 0, not the local match.
    expect(BASE.wordings[cleanQuestion("I agree")][0]).toBe("legal.agreement");
    expect(local("I agree", "checkbox")).toBeNull();
    expect(local("I certify that the information is true", "checkbox")).toBeNull();
    // The same wording in a text box is no statement: the never field.
    expect(local("Signature", "text")).toEqual({ field_key: "legal.agreement", layer: "catalog_example", decision: "never" });
  });

  it("fill an attest_except field's exact hit", () => {
    const cleaned = cleanQuestion("Text message consent");
    expect(BASE.attest_except).toContain("consent.sms");
    expect(cleaned.split(" ").some((w) => BASE.attest.includes(w))).toBe(true);
    expect(local("Text message consent", "checkbox")).toEqual({
      field_key: "consent.sms",
      layer: "catalog_example",
      decision: "fill",
    });
  });
});

describe("the fit check", () => {
  it("a field in a box its type can't live in goes to the server", () => {
    expect(local("First name")).toEqual({ field_key: "contact.first_name", layer: "catalog_example", decision: "fill" });
    expect(local("First name", "checkbox")).toBeNull();
    expect(local("First name", "file")).toBeNull();
  });

  it("an option set the field's type vetoes goes to the server", () => {
    const ready = readIndex(BASE);
    expect(optionSets(["Yes", "No"], ready)).toContain("yes_no");
    expect(local("First name", "select", ["Yes", "No"])).toBeNull();
    // Placeholders and decline labels are dropped before the sets are read.
    expect(optionSets([{ label: "Select..." }, { label: "Yes" }, { label: "No" }, { label: "Prefer not to say" }], ready)).toContain(
      "yes_no",
    );
    expect(optionSets(["Select one"], ready)).toEqual([]);
  });

  it("a field-level veto counts too", () => {
    const ready = readIndex(BASE);
    expect(fits("selfid.gender", "select", ["yes_no"], ready)).toBe(false);
    expect(fits("selfid.gender", "select", [], ready)).toBe(true);
  });

  it("a never field and a custom field skip the check", () => {
    const ready = readIndex(BASE);
    expect(fits("legal.agreement", "file", ["yes_no"], ready)).toBe(true);
    expect(fits("custom.zz", "checkbox", ["yes_no"], ready)).toBe(true);
  });
});

describe("what the local match never decides", () => {
  it("an offer field is only offered: the server says ask", () => {
    const idx = {
      ...BASE,
      wordings: { ...BASE.wordings, "why this team": ["custom.essay1", "user_wording"] },
      fields: { ...BASE.fields, "custom.essay1": { type: "essay", reuse: "offer", sensitive: false, label: "x" } },
    };
    expect(matchLocal({ question: "Why this team?", kind: "textarea" }, idx)).toBeNull();
  });

  it("a sensitive custom field still fills on the user's own wording", () => {
    const idx = {
      ...BASE,
      wordings: { ...BASE.wordings, "badge number": ["custom.badge1", "user_wording"] },
      fields: { ...BASE.fields, "custom.badge1": { type: "text", reuse: "everywhere", sensitive: true, label: "x" } },
    };
    expect(matchLocal({ question: "Badge number", kind: "text" }, idx)).toEqual({
      field_key: "custom.badge1",
      layer: "user_wording",
      decision: "fill",
    });
  });

  it("a wording linked to a field the index doesn't list", () => {
    const idx = { ...BASE, wordings: { ...BASE.wordings, "badge number": ["custom.gone", "user_wording"] } };
    expect(matchLocal({ question: "Badge number", kind: "text" }, idx)).toBeNull();
  });

  it("an empty question, no box, or an index it can't read", () => {
    expect(local("")).toBeNull();
    expect(local("   ?")).toBeNull();
    expect(matchLocal(null, BASE)).toBeNull();
    expect(matchLocal({ question: "First name", kind: "text" }, null)).toBeNull();
    expect(matchLocal({ question: "First name", kind: "text" }, { ...BASE, version: 2 })).toBeNull();
    expect(matchLocal({ question: "First name", kind: "text" }, { ...BASE, wordings: undefined })).toBeNull();
    expect(matchLocal({ question: "First name", kind: "text" }, { ...BASE, wordings: { "first name": "x" } })).toBeNull();
  });

  it("never reads an inherited key as a wording", () => {
    expect(local("constructor")).toBeNull();
    expect(local("__proto__")).toBeNull();
  });
});

describe("readIndex", () => {
  it("reads one index once", () => {
    const idx = { ...BASE };
    expect(readIndex(idx)).toBe(readIndex(idx));
  });
  it("holds no answer value", () => {
    const text = JSON.stringify(BASE);
    expect(text).not.toMatch(/"value"|"answer"/);
  });
});
