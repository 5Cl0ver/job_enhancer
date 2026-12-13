// 0.78.1: Chrome won't take some permissions as optional; it drops them at
// load ("Permission 'debugger' cannot be listed as optional. This permission
// will be omitted."), so "Type like you" could never be allowed in a real
// Chrome. The e2e harness used to move it to the required list in its test
// copy, which hid this. The repo's manifest itself must be loadable as is.
import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("../manifest.json", import.meta.url)), "utf8"));
// Chrome's list of permissions that can't be optional.
const NEVER_OPTIONAL = ["debugger", "declarativeNetRequest", "devtools", "experimental", "geolocation", "mdns", "proxy", "tts", "ttsEngine", "wallpaper"];

describe("manifest permissions Chrome will keep", () => {
  test("nothing optional that Chrome drops", () => {
    for (const p of manifest.optional_permissions || []) expect(NEVER_OPTIONAL, `"${p}" can't be optional`).not.toContain(p);
  });
  test("Chrome's own typing (debugger) is a required permission", () => {
    expect(manifest.permissions).toContain("debugger");
  });
});
