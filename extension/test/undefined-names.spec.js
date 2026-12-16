// Every name the extension's entry files use is defined somewhere (an import,
// a local, a browser global). esbuild bundles an undefined name without a
// word, and it only fails in the browser: 0.82.0 shipped `ADVANCE` used in
// autofill.entry.js but never imported (a ReferenceError on every button
// press while a fill record was open; found by the 083 live test).
import { readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, test } from "vitest";

const SRC = join(import.meta.dirname, "..", "src");
// Globals the browser gives an extension that TypeScript's DOM lib doesn't know.
const BROWSER = new Set(["chrome", "importScripts"]);

test("no entry file uses a name that is never defined", () => {
  const files = readdirSync(SRC)
    .filter((f) => f.endsWith(".entry.js"))
    .map((f) => join(SRC, f));
  const program = ts.createProgram(files, {
    allowJs: true,
    checkJs: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
    types: [],
  });
  const undefinedNames = [];
  for (const d of ts.getPreEmitDiagnostics(program)) {
    // 2304: Cannot find name 'x'. 2552: Cannot find name 'x'. Did you mean 'y'?
    if (d.code !== 2304 && d.code !== 2552) continue;
    const name = /name '([^']+)'/.exec(ts.flattenDiagnosticMessageText(d.messageText, "\n"))?.[1];
    if (BROWSER.has(name)) continue;
    const where = d.file ? `${d.file.fileName.split("/src/").pop()}:${d.file.getLineAndCharacterOfPosition(d.start).line + 1}` : "?";
    undefinedNames.push(`${name} (${where})`);
  }
  expect(undefinedNames).toEqual([]);
});
