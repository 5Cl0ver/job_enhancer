// The learning score (spec 057 J3). The user answers a question by hand on
// "site A"; what Job Catcher keeps (session.js keptAnswers: the one rule the
// panel's answers and Fix use) goes in the applicant's memory. Then "site B"
// asks it in other words — and asks look-alikes that must stay empty (another
// number, the question turned around, another company, a legal fact).
//
// learn-bank.json (public, invented): groups of { teach: {question, kind,
// options, answer}, ask: [{question, kind, options, expect}] }. `expect`:
// "yes" / "no" / a value's words, or "leave"; "offer" also accepts an answer
// offered ("Use saved answer"), never filled. Anything else filled is WRONG.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { keptAnswers } from "../../src/autofill/session.js";
import { itemHtml } from "./banks.js";
import { applicantCopy, fillOf, findField, judgeExpect, pageDoc, pageFields } from "./score-lib.js";

const here = dirname(fileURLToPath(import.meta.url));
export const LEARN_BANK = join(here, "learn-bank.json");

const SITE_A = "brightfold.example.com";
const SITE_B = "quillmont.example.com";

export function learnBank() {
  return JSON.parse(readFileSync(LEARN_BANK, "utf8")).groups;
}

const docOf = (item) => pageDoc(`<!doctype html><html><body><form>${itemHtml(item)}</form></body></html>`, "https://careers.example.com/apply");

/**
 * Teach every group on A, then fill every ask on B with all of it remembered.
 * @returns {Promise<{taught: Array<{id: string, kept: string[]}>, results: object[]}>}
 */
export async function scoreLearning(groups = learnBank()) {
  const answers = [];
  const taught = [];
  for (const g of groups) {
    const item = { ...g.teach, id: `${g.id}-teach`, site: "generic" };
    const field = findField(pageFields(docOf(item)), item);
    const kept = field ? keptAnswers(field, g.teach.answer, SITE_A) : [];
    taught.push({ id: g.id, kept: kept.map((a) => a.question_key) });
    for (const a of kept) {
      const at = answers.findIndex((x) => x.question_key === a.question_key);
      if (at >= 0) answers.splice(at, 1);
      answers.push(a);
    }
  }
  const copy = { ...applicantCopy(), answers, site: SITE_B, host: SITE_B };
  const results = [];
  for (const g of groups) {
    for (const [n, ask] of g.ask.entries()) {
      const item = { ...ask, id: `${g.id}-${n + 1}`, site: "generic" };
      const field = findField(pageFields(docOf(item)), item);
      const fill = field ? await fillOf(field, copy) : { got: null, why: "box not found" };
      const wants = ask.expect;
      let verdict = field ? judgeExpect(wants.filter((w) => w !== "offer"), fill.got) : "missing";
      // Offered (never filled) where an offer is fine: not wrong, counted apart.
      if (verdict === "left" && fill.offer && wants.includes("offer")) verdict = "offered";
      if (verdict === "right" && fill.got == null && wants.includes("offer") && fill.offer) verdict = "offered";
      const trap = !wants.some((w) => w !== "leave" && w !== "offer");
      // A look-alike offered another question's answer is wrong too.
      if (trap && fill.offer && !wants.includes("offer")) verdict = "wrong";
      results.push({ id: item.id, question: ask.question, kind: ask.kind, wants, trap, verdict, got: fill.got, offer: fill.offer || null, why: fill.why, source: fill.source || "" });
    }
  }
  return { taught, results };
}

const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : 0);

/** The learning score: rewordings filled right, offered, left; look-alikes left; WRONG. */
export function summarizeLearning(results) {
  const asks = results.filter((r) => !r.trap);
  const traps = results.filter((r) => r.trap);
  const filled = asks.filter((r) => r.verdict === "right" && r.got != null).length;
  return {
    rewordings: asks.length,
    filled_right: filled,
    offered: asks.filter((r) => r.verdict === "offered").length,
    left: asks.filter((r) => r.verdict === "left").length,
    look_alikes: traps.length,
    look_alikes_left: traps.filter((r) => r.verdict === "right" || r.verdict === "offered").length,
    missing: results.filter((r) => r.verdict === "missing").length,
    wrong: results.filter((r) => r.verdict === "wrong").length,
    pct_filled: pct(filled, asks.length),
  };
}
