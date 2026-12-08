// npm run score (spec 057, J1): how well today's Job Catcher answers the
// question banks. Prints the score (overall, per meaning, per site) and
// writes it as JSON:
//   test/questions/score.json             the public bank's score (committed with
//                                         a PR, so its before/after shows)
//   test/real-private/question-score.json the private bank's, every answer (git-ignored)
//
//   npm run score                    score both banks (the private one where present)
//   npm run score -- --misses        also list every answer that isn't right
//   npm run score -- --update        also make this run the baseline (baseline.json)
//   npm run score -- --build-private (re)build the private bank from the recordings,
//                                    keeping its labels; new questions get "?"
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PRIVATE_DIR, buildPrivate, hasPrivate, privateBank, privateDocFor, publicBank, publicDocFor } from "./banks.js";
import { TRICK_PROFILES } from "./meanings.js";
import { report, scoreBank, scoreTricks, summarize, summarizeTricks } from "./score-lib.js";
import { scoreLearning, summarizeLearning } from "./learning.js";

const here = dirname(fileURLToPath(import.meta.url));
const args = new Set(process.argv.slice(2));

if (args.has("--build-private")) {
  const items = buildPrivate();
  const todo = items.filter((i) => i.meaning === "?").length;
  console.log(`Private bank: ${items.length} questions, ${todo} still to label (meaning "?").`);
}

const misses = (results) =>
  results
    .filter((r) => r.bucket !== "skip" && r.verdict !== "right")
    .map((r) => `  [${r.verdict}] ${r.site} ${r.meaning} (${r.kind}) ${JSON.stringify(r.question.slice(0, 90))} → ${r.got == null ? `left: ${r.why}` : JSON.stringify(r.got)}`)
    .join("\n");

const pub = await scoreBank(publicBank(), publicDocFor());
const pubScore = summarize(pub);
console.log(`\n${report("PUBLIC bank", pubScore)}`);
if (args.has("--misses")) console.log(misses(pub));

// The trick set (and every box that is the user's) for each invented applicant.
const tricks = {};
for (const name of Object.keys(TRICK_PROFILES)) {
  const res = await scoreTricks(publicBank(), publicDocFor(), name);
  const t = summarizeTricks(res);
  tricks[name] = t;
  console.log(`\nTRICKS, applicant ${name}: ${t.right}/${t.answerable} answerable right, ${t.left} left, ${t.either} may be left, ${t.leave} the user's — WRONG ${t.wrong}${t.missing ? `, ${t.missing} BOX NOT FOUND` : ""}`);
  const bad = res.filter((r) => r.verdict === "wrong" || r.verdict === "missing" || (args.has("--misses") && r.verdict === "left"));
  for (const r of bad) console.log(`  [${r.verdict}] ${r.id} (${r.kind}) ${JSON.stringify(r.question.slice(0, 90))} → ${r.got == null ? `left: ${r.why}` : JSON.stringify(r.got)} (wants ${r.wants.join(" / ")})`);
}
// Learning (spec 057 J3): answered by hand on site A, asked in other words on site B.
const learned = await scoreLearning();
const learning = summarizeLearning(learned.results);
console.log(
  `\nLEARNING (answered on site A, asked again on site B): ${learning.filled_right}/${learning.rewordings} rewordings filled right (${learning.pct_filled}%), ${learning.offered} offered, ${learning.left} left; ${learning.look_alikes_left}/${learning.look_alikes} look-alikes left alone — WRONG ${learning.wrong}${learning.missing ? `, ${learning.missing} BOX NOT FOUND` : ""}`,
);
for (const r of learned.results.filter((r) => r.verdict === "wrong" || r.verdict === "missing" || (args.has("--misses") && r.verdict !== "right")))
  console.log(`  [${r.verdict}] ${r.id} (${r.kind}) ${JSON.stringify(r.question.slice(0, 90))} → ${r.got == null ? `left: ${r.why}${r.offer ? `, offered ${JSON.stringify(r.offer)}` : ""}` : JSON.stringify(r.got)} (wants ${r.wants.join(" / ")})`);
writeFileSync(join(here, "score.json"), JSON.stringify({ ...pubScore, tricks, learning }, null, 1) + "\n");

let privScore = null;
if (hasPrivate()) {
  const priv = await scoreBank(privateBank(), privateDocFor());
  privScore = summarize(priv);
  console.log(`\n${report("PRIVATE bank (recorded pages)", privScore)}`);
  if (args.has("--misses")) console.log(misses(priv));
  writeFileSync(join(PRIVATE_DIR, "question-score.json"), JSON.stringify({ ...privScore, results: priv }, null, 1) + "\n");
} else {
  console.log("\n(No private bank here: test/real-private/question-bank.json. Public bank only.)");
}

if (args.has("--update")) {
  // Counts only: no question's words, so the private numbers may be kept too.
  const counts = (s) => s && { answerable: s.answerable, right: s.right, left: s.left, wrong: s.wrong, leave: s.leave, pct_right: s.pct_right };
  const file = join(here, "baseline.json");
  // Without the recordings here, the private numbers stay as they were.
  const was = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const trickCounts = Object.fromEntries(Object.entries(tricks).map(([k, t]) => [k, { answerable: t.answerable, right: t.right, wrong: t.wrong }]));
  const learnCounts = { rewordings: learning.rewordings, filled_right: learning.filled_right, look_alikes: learning.look_alikes, wrong: learning.wrong };
  writeFileSync(file, JSON.stringify({ public: counts(pubScore), private: counts(privScore) || was.private || null, tricks: trickCounts, learning: learnCounts }, null, 2) + "\n");
  console.log("\nbaseline.json updated.");
}
