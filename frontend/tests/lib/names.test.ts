/**
 * One name per thing (spec 061, US7): no retired name in what the user sees.
 *
 * Reads every source file, drops comments, and looks only at text a person
 * could read: string literals and JSX text with a space in them (sentences,
 * not keys like "collection_id"). Files that still say an old name are listed
 * in KNOWN with how many times; later PRs fix them and shrink the list. A
 * file that says it more often than listed, or a new file that says it at
 * all, fails. So does a listed count that is now too high (shrink it).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { NAMES, RETIRED_NAMES } from "@/lib/names";

const ROOT = join(__dirname, "..", "..");
const SRC = join(ROOT, "src");

/** Generated or not shown to users. */
const SKIP = [/^src\/types\//, /^src\/lib\/names\.ts$/];

/**
 * Files that still use a retired name, and how many times (PR A of 061).
 * PR B–G remove these as they rebuild each page. Never add to this list.
 */
const KNOWN: Record<string, number> = {
  "src/components/admin/UserTable.tsx": 1,
  "src/components/onboarding/ExtrasStep.tsx": 1,
  "src/components/onboarding/GettingStarted.tsx": 1,
  "src/components/settings/EmailConnectCard.tsx": 1,
  "src/lib/bugs.ts": 1,
  "src/routes/EmailUpdatesPage.tsx": 1,
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** The source without comments (line, block and JSX comments). */
export function stripComments(code: string): string {
  return code
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

/** Text a person could read: quoted strings and JSX text that hold a space. */
export function visibleText(code: string): string[] {
  const out: string[] = [];
  const strings = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
  // A template's ${...} is code, not words.
  for (const m of code.matchAll(strings)) out.push((m[1] ?? m[2] ?? m[3] ?? "").replace(/\$\{[^}]*\}/g, ""));
  // JSX text: between a tag's > (not an arrow's =>) and the next <.
  for (const m of code.matchAll(/(?<![=-])>([^<>{}();=]*[A-Za-z][^<>{}();=]*)</g)) out.push(m[1]);
  return out.filter((t) => /\S\s+\S/.test(t));
}

export function retiredHits(code: string): string[] {
  const hits: string[] = [];
  for (const text of visibleText(stripComments(code)))
    for (const { pattern } of RETIRED_NAMES) if (pattern.test(text)) hits.push(text.trim());
  return hits;
}

describe("one name per thing (spec 061)", () => {
  it("has the six names", () => {
    expect(NAMES.mainResume).toBe("Main résumé");
    expect(NAMES.smartBoost).toBe("Smart boost");
    expect(NAMES.folder).toBe("Folder");
    expect(NAMES.job).toBe("Job");
    expect(NAMES.inbox).toBe("Inbox");
    expect(NAMES.jobCatcher).toBe("Job Catcher");
  });

  it("finds sentences, not keys or comments", () => {
    expect(retiredHits('const a = "Use my master résumé";')).toHaveLength(1);
    expect(retiredHits("<p>Save it into a collection here</p>")).toHaveLength(1);
    expect(retiredHits('api.get("/v1/collections"); const k = "collection_id";')).toHaveLength(0);
    expect(retiredHits("// the master résumé, in a comment\nconst x = 1;")).toHaveLength(0);
    expect(retiredHits('const t = "2 email updates";')).toHaveLength(0);
    expect(retiredHits('const t = "Look in Email updates";')).toHaveLength(1);
  });

  it("no retired name in what the user sees (beyond the known list)", () => {
    const over: string[] = [];
    const stale: string[] = [];
    const seen = new Set<string>();
    for (const path of files(SRC)) {
      const rel = relative(ROOT, path).replace(/\\/g, "/");
      if (SKIP.some((re) => re.test(rel))) continue;
      const hits = retiredHits(readFileSync(path, "utf8"));
      const allowed = KNOWN[rel] ?? 0;
      if (hits.length) seen.add(rel);
      if (hits.length > allowed) over.push(`${rel} (${hits.length} > ${allowed}): ${hits.join(" | ")}`);
      else if (hits.length < allowed) stale.push(`${rel}: now ${hits.length}, listed ${allowed}; lower it`);
    }
    for (const rel of Object.keys(KNOWN)) if (!seen.has(rel) && KNOWN[rel] > 0) stale.push(`${rel}: now 0; remove it`);
    expect(over).toEqual([]);
    expect(stale).toEqual([]);
  });
});
