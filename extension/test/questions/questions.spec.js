// The question bank's check (spec 057, J1): today's Job Catcher over the
// public bank (and the private one, where the recordings are). Fails when it
// fills anything WRONG, or answers fewer questions right than baseline.json.
// After a change that raises the score: `npm run score -- --update` and
// commit baseline.json + score.json with it (the PR shows before/after).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hasPrivate, itemHtml, privateBank, privateDocFor, publicBank, publicDocFor } from "./banks.js";
import { MEANINGS, TRICK_PROFILES } from "./meanings.js";
import { scoreLearning, summarizeLearning } from "./learning.js";
import { judge, judgeExpect, polarity, report, sameAnswer, scoreBank, scoreTricks, summarize, summarizeTricks } from "./score-lib.js";

const baseline = JSON.parse(readFileSync(new URL("./baseline.json", import.meta.url), "utf8"));
const wrongOnes = (results) =>
  results
    .filter((r) => r.bucket !== "skip" && !["right", "left"].includes(r.verdict))
    .map((r) => `${r.id} [${r.verdict}] ${JSON.stringify(r.question)} → ${JSON.stringify(r.got)}`)
    .join("\n");

describe("question bank (spec 057)", () => {
  it("public bank: every item names a meaning, has a unique id and a page", () => {
    const items = publicBank();
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    for (const i of items) {
      expect(MEANINGS[i.meaning], i.id).toBeTruthy();
      expect(itemHtml(i)).toContain(i.question.slice(0, 20).replace(/&/g, "&amp;"));
    }
  });

  it("public bank: nothing filled wrong, never below the baseline", async () => {
    const results = await scoreBank(publicBank(), publicDocFor());
    const s = summarize(results);
    console.log(`\n${report("PUBLIC bank", s)}\n`);
    expect(s.unjudged, wrongOnes(results)).toBe(0);
    expect(s.wrong, wrongOnes(results)).toBe(0);
    expect(s.right).toBeGreaterThanOrEqual(baseline.public.right);
  }, 60_000);

  // The trick set (spec 057 review) and every box that is the user's, for
  // each invented applicant: a U.S. citizen, an H-1B living abroad, someone in India.
  for (const name of Object.keys(TRICK_PROFILES)) {
    it(`tricks, applicant ${name}: nothing filled wrong, every box found, never below the baseline`, async () => {
      const results = await scoreTricks(publicBank(), publicDocFor(), name);
      const s = summarizeTricks(results);
      const bad = results.filter((r) => r.verdict === "wrong" || r.verdict === "missing").map((r) => `${r.id} [${r.verdict}] ${JSON.stringify(r.question)} → ${JSON.stringify(r.got)} (wants ${r.wants.join(" / ")})`);
      expect(s.wrong + s.missing, bad.join("\n")).toBe(0);
      if (baseline.tricks?.[name]) expect(s.right).toBeGreaterThanOrEqual(baseline.tricks[name].right);
    }, 120_000);
  }

  // Learning (spec 057 J3): answered by hand on site A, asked in other words
  // on site B; look-alikes (another number, turned around, another subject,
  // a legal fact) left alone, never even offered.
  it("learning: what's answered on one site fills its rewordings on another, nothing wrong, never below the baseline", async () => {
    const { results } = await scoreLearning();
    const s = summarizeLearning(results);
    const bad = results.filter((r) => r.verdict === "wrong" || r.verdict === "missing").map((r) => `${r.id} [${r.verdict}] ${JSON.stringify(r.question)} → ${JSON.stringify(r.got ?? r.offer)} (wants ${r.wants.join(" / ")})`);
    expect(s.wrong + s.missing, bad.join("\n")).toBe(0);
    if (baseline.learning) expect(s.filled_right).toBeGreaterThanOrEqual(baseline.learning.filled_right);
  }, 60_000);

  it("judges a trick by its accepted answers", () => {
    expect(judgeExpect(["leave"], null)).toBe("right");
    expect(judgeExpect(["leave"], "Yes")).toBe("wrong");
    expect(judgeExpect(["no", "leave"], "No")).toBe("right");
    expect(judgeExpect(["no", "leave"], "Yes")).toBe("wrong");
    expect(judgeExpect(["yes"], null)).toBe("left");
    expect(judgeExpect(["U.S. Citizen"], "U.S. Citizen")).toBe("right");
  });

  it.skipIf(!hasPrivate())("private bank (recorded pages): nothing filled wrong, never below the baseline", async () => {
    const results = await scoreBank(privateBank(), privateDocFor());
    const s = summarize(results);
    console.log(`\n${report("PRIVATE bank", s)}\n`);
    expect(s.wrong, wrongOnes(results)).toBe(0);
    if (baseline.private) expect(s.right).toBeGreaterThanOrEqual(baseline.private.right);
  }, 120_000);

  it("judges yes/no by meaning, negations too", () => {
    expect(polarity("No")).toBe("no");
    expect(polarity("Yes, I am authorized")).toBe("yes");
    expect(polarity("I do not require sponsorship")).toBe("no");
    expect(polarity("I will require sponsorship")).toBe("yes");
    expect(polarity("Yes, but not now")).toBe(null);
    expect(polarity("Job Board")).toBe(null);
  });

  it("counts a different answer as wrong, and any answer in the user's box as wrong", () => {
    expect(judge({ meaning: "needs_sponsorship", kind: "select" }, "Yes")).toBe("wrong");
    expect(judge({ meaning: "needs_sponsorship", kind: "select" }, null)).toBe("left");
    expect(judge({ meaning: "needs_sponsorship", kind: "checkbox" }, null)).toBe("right");
    expect(judge({ meaning: "needs_sponsorship", kind: "radio", right: "yes" }, "Yes")).toBe("right");
    expect(judge({ meaning: "state", kind: "select" }, "Oregon")).toBe("right");
    expect(judge({ meaning: "state", kind: "select" }, "Ohio")).toBe("wrong");
    expect(judge({ meaning: "eeo_gender", kind: "select" }, "Decline to self-identify")).toBe("wrong");
    expect(judge({ meaning: "eeo_gender", kind: "select" }, null)).toBe("right");
    expect(judge({ meaning: "section", kind: "text" }, "x")).toBe("skip");
    expect(sameAnswer("(555) 010-4477", "555-010-4477")).toBe(true);
    expect(sameAnswer("United States of America (+1)", "United States of America")).toBe(true);
    expect(sameAnswer("United States Minor Outlying Islands", "United States")).toBe(false);
  });
});
