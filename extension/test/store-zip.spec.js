// The Chrome Web Store zip (spec 057 J0) and where this copy came from.
import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { configProblems, crc32, forbidden, makeZip, missingFiles, storeManifest } from "../scripts/storeZip.mjs";
import { _resetInstallType, fromStore } from "../src/background/installType.js";

/** Read a zip back through its central directory: { path: Buffer }. */
function unzip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(at)).toBe(0x02014b50);
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    const localName = buf.readUInt16LE(local + 26);
    const localExtra = buf.readUInt16LE(local + 28);
    const body = buf.subarray(local + 30 + localName + localExtra, local + 30 + localName + localExtra + size);
    const data = method === 8 ? inflateRawSync(body) : Buffer.from(body);
    expect(crc32(data)).toBe(crc);
    out[name] = data;
    at += 46 + nameLen;
  }
  return out;
}

const LIVE = {
  API_BASE: "https://api.example.com",
  APP_URL: "https://app.example.com",
  SUPABASE_URL: "https://abc.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_example",
};

describe("store zip", () => {
  it("drops the manifest's key and update_url, keeps everything else", () => {
    const m = { manifest_version: 3, key: "MIIB…", update_url: "https://x.example.com/u", name: "Job Catcher", version: "1.2.3", permissions: ["storage"] };
    expect(storeManifest(m)).toEqual({ manifest_version: 3, name: "Job Catcher", version: "1.2.3", permissions: ["storage"] });
  });

  it("the real manifest has no field the store would refuse once cleaned", () => {
    const m = storeManifest(JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")));
    expect(m.key).toBeUndefined();
    expect(m.update_url).toBeUndefined();
    expect(m.manifest_version).toBe(3);
    // Every permission is explained in docs/chrome-web-store.md.
    const doc = readFileSync(new URL("../../docs/chrome-web-store.md", import.meta.url), "utf8");
    for (const p of [...m.permissions, ...m.host_permissions]) expect(doc).toContain(`\`${p}\``);
  });

  it("refuses a config that isn't the live app's", () => {
    expect(configProblems(LIVE)).toEqual([]);
    expect(configProblems({ ...LIVE, API_BASE: "http://localhost:8000" })).toEqual(
      expect.arrayContaining(["API_BASE points at this computer", "API_BASE isn't https"]),
    );
    expect(configProblems({ ...LIVE, SUPABASE_ANON_KEY: "" })).toEqual(["SUPABASE_ANON_KEY is empty"]);
    expect(configProblems({ ...LIVE, SUPABASE_URL: "https://your-project-ref.supabase.co" })).toEqual([
      "SUPABASE_URL is still the example value",
    ]);
    expect(configProblems(undefined)).toHaveLength(4);
  });

  it("names every file the manifest needs that's missing, and what must not ship", () => {
    const m = {
      background: { service_worker: "dist/background.js" },
      side_panel: { default_path: "dist/panel/index.html" },
      content_scripts: [{ js: ["dist/content.js"] }],
      icons: { 16: "icons/icon16.png" },
    };
    const have = new Set(["manifest.json", "config.js", "dist/background.js", "icons/icon16.png"]);
    expect(missingFiles(m, have).sort()).toEqual(["dist/content.js", "dist/panel/index.html"]);
    expect(forbidden(["dist/a.js", "dist/a.js.map", "key.pem", "dist/.env", "icons/x.png"])).toEqual([
      "dist/a.js.map",
      "key.pem",
      "dist/.env",
    ]);
  });

  it("makes a flat zip with manifest.json at the root that reads back byte for byte", () => {
    const big = Buffer.from("console.log('job');\n".repeat(200));
    const tiny = Buffer.from([1, 2, 3]);
    const zip = makeZip([
      { path: "manifest.json", data: Buffer.from('{"manifest_version":3}') },
      { path: "dist/background.js", data: big },
      { path: "icons/icon16.png", data: tiny },
    ]);
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    const files = unzip(zip);
    expect(Object.keys(files)).toEqual(["manifest.json", "dist/background.js", "icons/icon16.png"]);
    expect(files["dist/background.js"].equals(big)).toBe(true);
    expect(files["icons/icon16.png"].equals(tiny)).toBe(true);
    // The same files give the same zip (a fixed date on every entry).
    expect(makeZip([{ path: "a", data: tiny }]).equals(makeZip([{ path: "a", data: tiny }]))).toBe(true);
  });

  it("refuses paths that could escape the folder", () => {
    for (const path of ["../x", "/abs", "dist\\a.js", ""]) {
      expect(() => makeZip([{ path, data: Buffer.from("x") }])).toThrow(/bad path/);
    }
  });
});

describe("where this copy came from", () => {
  afterEach(() => _resetInstallType());

  it("a store install is 'normal'; Load unpacked is 'development'", async () => {
    expect(await fromStore({ management: { getSelf: async () => ({ installType: "normal" }) } })).toBe(true);
    _resetInstallType();
    expect(await fromStore({ management: { getSelf: async () => ({ installType: "development" }) } })).toBe(false);
  });

  it("no answer counts as a zip copy (the zip steps still show)", async () => {
    expect(await fromStore({})).toBe(false);
    _resetInstallType();
    expect(await fromStore({ management: { getSelf: async () => { throw new Error("no"); } } })).toBe(false);
  });
});
