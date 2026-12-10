/**
 * No new one-off colours (spec 061, 051 data-model §1). Colour comes from the
 * tokens in globals.css (text-done, bg-needs-soft, …), never straight from
 * Tailwind's palette (text-emerald-700, bg-amber-50, …).
 *
 * The app still has old palette classes; rawColours.baseline.json holds how
 * many each file had when PR A landed. A file may only go down: more than
 * its count, or any in a new file, fails. When a file goes down, lower its
 * count in the baseline (the test says which), so it can't creep back up.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import baseline from "./rawColours.baseline.json";

const ROOT = join(__dirname, "..", "..");
const RAW =
  /\b(?:text|bg|border|ring|from|to|via|fill|stroke|outline|decoration|divide|accent|caret|shadow)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d{2,3}\b/g;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("raw palette colours (spec 061)", () => {
  it("only go down, file by file", () => {
    const known = baseline as Record<string, number>;
    const over: string[] = [];
    const lower: string[] = [];
    for (const path of files(join(ROOT, "src"))) {
      const rel = relative(ROOT, path).replace(/\\/g, "/");
      // The shadcn parts are styled from tokens by hand; generated types aren't UI.
      if (rel.startsWith("src/components/ui/") || rel.startsWith("src/types/")) continue;
      const n = readFileSync(path, "utf8").match(RAW)?.length ?? 0;
      const allowed = known[rel] ?? 0;
      if (n > allowed) over.push(`${rel}: ${n} raw palette classes (allowed ${allowed}); use a token`);
      else if (n < allowed) lower.push(`${rel}: now ${n}; lower its count in rawColours.baseline.json`);
    }
    expect(over).toEqual([]);
    expect(lower).toEqual([]);
  });

  it("the kit uses tokens only", () => {
    for (const path of files(join(ROOT, "src", "components", "kit")))
      expect(readFileSync(path, "utf8").match(RAW) ?? []).toEqual([]);
  });
});
