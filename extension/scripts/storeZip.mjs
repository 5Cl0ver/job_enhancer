// The Chrome Web Store zip (spec 057 J0): the pure parts, unit-tested in
// test/store-zip.spec.js. The command that uses them is store-zip.mjs.
//
// The store wants a zip with manifest.json at its root. It's the same files
// as the GitHub zip (manifest.json, config.js, dist/, icons/) with two
// manifest changes: no "key" (the store gives the item its own key and id)
// and no "update_url" (the store sets where updates come from).
import { deflateRawSync } from "node:zlib";

/** The folders and files that go in, at the zip's root. */
export const ROOTS = ["manifest.json", "config.js", "icons", "dist"];

/** Never shipped, wherever they sit. */
const NEVER = /(^|\/)(\.env|node_modules|\.DS_Store)|\.pem$|\.map$/;

/** The manifest as the store wants it: no "key", no "update_url". */
export function storeManifest(manifest) {
  const { key: _key, update_url: _update, ...rest } = manifest;
  return rest;
}

/**
 * Problems with config.js's values (the live app's public addresses), or [].
 * The store copy must point at the live app: never this computer, always https.
 */
export function configProblems(cfg) {
  const bad = [];
  for (const k of ["API_BASE", "APP_URL", "SUPABASE_URL", "SUPABASE_ANON_KEY"]) {
    const v = typeof cfg?.[k] === "string" ? cfg[k] : "";
    if (!v) {
      bad.push(`${k} is empty`);
      continue;
    }
    if (/localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]/i.test(v)) bad.push(`${k} points at this computer`);
    if (/your-project-ref|your-publishable-key/.test(v)) bad.push(`${k} is still the example value`);
    if (k === "SUPABASE_ANON_KEY") continue;
    let u;
    try {
      u = new URL(v);
    } catch {
      bad.push(`${k} isn't an address`);
      continue;
    }
    if (u.protocol !== "https:") bad.push(`${k} isn't https`);
  }
  return bad;
}

/** Every file the manifest names that isn't in `have` (a set of zip paths). */
export function missingFiles(manifest, have) {
  const need = new Set(["manifest.json", "config.js"]);
  if (manifest.background?.service_worker) need.add(manifest.background.service_worker);
  if (manifest.side_panel?.default_path) need.add(manifest.side_panel.default_path);
  for (const cs of manifest.content_scripts || []) for (const f of cs.js || []) need.add(f);
  for (const f of Object.values(manifest.icons || {})) need.add(f);
  for (const f of Object.values(manifest.action?.default_icon || {})) need.add(f);
  return [...need].filter((f) => !have.has(f));
}

/** Paths that must not ship (source maps, keys, env files). */
export function forbidden(paths) {
  return paths.filter((p) => NEVER.test(p));
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A fixed date for every entry (1 Jan 2020), so the same files give the same zip. */
const DOS_TIME = 0;
const DOS_DATE = ((2020 - 1980) << 9) | (1 << 5) | 1;

/**
 * A plain zip (deflate) of `files`: [{ path: "dist/a.js", data: Buffer }],
 * paths with forward slashes, in the order given. No folder entries needed.
 */
export function makeZip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { path, data } of files) {
    if (!path || path.startsWith("/") || path.includes("\\") || path.split("/").includes("..")) {
      throw new Error(`bad path in zip: ${path}`);
    }
    const name = Buffer.from(path, "utf8");
    const deflated = deflateRawSync(data, { level: 9 });
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4); // version needed
    head.writeUInt16LE(0x0800, 6); // UTF-8 names
    head.writeUInt16LE(stored ? 0 : 8, 8);
    head.writeUInt16LE(DOS_TIME, 10);
    head.writeUInt16LE(DOS_DATE, 12);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(body.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(name.length, 26);
    head.writeUInt16LE(0, 28);
    locals.push(head, name, body);

    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4); // made by
    dir.writeUInt16LE(20, 6); // version needed
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt16LE(stored ? 0 : 8, 10);
    dir.writeUInt16LE(DOS_TIME, 12);
    dir.writeUInt16LE(DOS_DATE, 14);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(body.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(name.length, 28);
    // extra, comment, disk, internal attrs: 0; external attrs: 0
    dir.writeUInt32LE(offset, 42);
    central.push(dir, name);
    offset += head.length + name.length + body.length;
  }
  const dirBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dirBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dirBuf, end]);
}
