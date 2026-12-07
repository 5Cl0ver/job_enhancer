// Builds the Chrome Web Store zip (spec 057 J0).
//
//   npm run build            first: dist/ is what ships
//   npm run store-zip        → ../out/job-catcher-store-<version>.zip
//   npm run store-zip -- --out <file.zip>
//
// It needs extension/config.js with the LIVE app's public addresses (the
// release writes it from repository variables; locally it's your own copy).
// It refuses a config that points at this computer or isn't https, a build
// that misses any file the manifest names, and source maps or keys.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { ROOTS, configProblems, forbidden, makeZip, missingFiles, storeManifest } from "./storeZip.mjs";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function fail(msg) {
  console.error(`store-zip: ${msg}`);
  process.exit(1);
}

function walk(path) {
  if (!existsSync(path)) return [];
  if (statSync(path).isFile()) return [path];
  return readdirSync(path)
    .sort()
    .flatMap((f) => walk(join(path, f)));
}

const manifest = JSON.parse(readFileSync(join(here, "manifest.json"), "utf8"));
const version = manifest.version;
const outArg = process.argv.indexOf("--out");
const out = outArg > 0 ? resolve(process.argv[outArg + 1]) : resolve(here, "..", "out", `job-catcher-store-${version}.zip`);

const configPath = join(here, "config.js");
if (!existsSync(configPath)) fail("config.js is missing (copy config.example.js and fill in the live app's addresses)");
const sandbox = { self: {} };
try {
  vm.runInNewContext(readFileSync(configPath, "utf8"), sandbox, { timeout: 1000 });
} catch (e) {
  fail(`config.js didn't load: ${e.message}`);
}
const problems = configProblems(sandbox.self.JOB_ENHANCER_CONFIG);
if (problems.length) fail(`config.js isn't the live app's: ${problems.join("; ")}`);

const files = [];
for (const root of ROOTS) {
  if (root === "manifest.json") continue;
  for (const abs of walk(join(here, root))) files.push(relative(here, abs).split(sep).join("/"));
}
const bad = forbidden(files);
if (bad.length) fail(`should not ship: ${bad.join(", ")} (build without source maps)`);
const missing = missingFiles(manifest, new Set(["manifest.json", ...files]));
if (missing.length) fail(`missing (run npm run build first): ${missing.join(", ")}`);

const entries = [
  { path: "manifest.json", data: Buffer.from(JSON.stringify(storeManifest(manifest), null, 2) + "\n") },
  ...files.map((path) => ({ path, data: readFileSync(join(here, path)) })),
];
const zip = makeZip(entries);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, zip);
const sha = createHash("sha256").update(zip).digest("hex");
console.log(`store zip ok: ${entries.length} files, ${(zip.length / 1024).toFixed(0)} KB, version ${version}`);
console.log(`  ${out}`);
console.log(`  SHA-256 ${sha}`);
