// npm run score:carry:pairs (spec 091): the scoreboard's second track.
// Starts pairs.py (the real app, in memory) with the backend's Python on the
// private eval-087 pairs. See pairs.py for what it plays and counts.
//
//   npm run score:carry:pairs -- [--pairs=<pairs.jsonl>] [--out=<result.json>] [--limit=N]
// CARRY_PAIRS (or --pairs) names the pairs file; CARRY_PRIVATE is where the
// result goes by default (it holds real sites' wordings: keep it out of the repo).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (name, dflt = "") => {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const VENV = process.platform === "win32" ? resolve(HERE, "../../../backend/.venv/Scripts/python.exe") : resolve(HERE, "../../../backend/.venv/bin/python");
const python = process.env.CARRY_PYTHON || (existsSync(VENV) ? VENV : "python");
const pairs = arg("pairs", process.env.CARRY_PAIRS || "");
if (!pairs || !existsSync(pairs)) {
  console.error("score:carry:pairs needs the labelled pairs: --pairs=<pairs.jsonl> (or CARRY_PAIRS). They are private (local-dev/eval-087).");
  process.exit(2);
}
const out = arg("out", process.env.CARRY_PRIVATE ? join(process.env.CARRY_PRIVATE, "runs", "pairs-latest.json") : "");
// The made-up extras (the outside tester's wrong items, as pairs) always ride along.
const args = [join(HERE, "pairs.py"), "--pairs", resolve(pairs), "--pairs", join(HERE, "pairs-extra.jsonl"), ...(out ? ["--out", out] : []), ...(arg("limit") ? ["--limit", arg("limit")] : [])];
const run = spawnSync(python, args, { stdio: "inherit", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
process.exit(run.status ?? 1);
