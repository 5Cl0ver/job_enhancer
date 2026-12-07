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
import { report, scoreBank, summarize } from "./score-lib.js";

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
writeFileSync(join(here, "score.json"), JSON.stringify(pubScore, null, 1) + "\n");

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
  writeFileSync(file, JSON.stringify({ public: counts(pubScore), private: counts(privScore) || was.private || null }, null, 2) + "\n");
  console.log("\nbaseline.json updated.");
}
