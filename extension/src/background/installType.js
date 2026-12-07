// Where this Job Catcher came from (spec 057 J0): the Chrome Web Store or a
// zip loaded unpacked. A store copy is updated by Chrome itself, so it never
// shows the zip's "NEW" badge or update steps, and it tells the app so.
//
// `chrome.management.getSelf()` needs no "management" permission. Its
// installType is "normal" for an extension installed from a .crx package,
// which on Windows and macOS Chrome in practice means the Chrome Web Store,
// and "development" for Load unpacked (admin/sideload/other: treated like a
// zip, so the zip steps still show).

let cached = null;

/** True when Chrome installed this copy from a package ("normal"): the Chrome Web Store in practice. */
export async function fromStore(c = globalThis.chrome) {
  if (cached !== null) return cached;
  try {
    const self = await c?.management?.getSelf?.();
    cached = self?.installType === "normal";
  } catch {
    cached = false;
  }
  return cached;
}

/** Tests only: forget the cached answer. */
export function _resetInstallType() {
  cached = null;
}
