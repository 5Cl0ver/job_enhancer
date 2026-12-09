// Spec 060 D, "Save to: <folder>": which of the user's folders a save goes
// into. The side panel's save card lists them (`list`, kept a minute) and
// keeps the one chosen last in chrome.storage.local (`je_save_folder`: its
// id, "" = My Jobs with no folder); every save without a choice of its own
// (a Save button on a page) goes to that one too (`chosen`). A job already
// saved is never moved by saving it again: the app keeps it where it is.

export const FOLDER_KEY = "je_save_folder";
export const FOLDERS_FRESH_MS = 60_000;

/** The folders as the picker lists them: [{id, name}], in the app's order. */
export function foldersFrom(rows) {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r) => r && typeof r.id === "string" && typeof r.name === "string" && r.name.trim())
    .map((r) => ({ id: r.id, name: r.name.trim() }));
}

/** The request body of a save, into `folder` ("" = no folder: as before folders). */
export function withFolder(job, folder) {
  return { ...job, origin: "extension", ...(folder ? { collection_id: folder } : {}) };
}

/**
 * @param {{getToken: () => Promise<string|null>, fetch: Function, apiBase: string, storage?: object, now?: () => number}} deps
 */
export function createSaveFolder({ getToken, fetch, apiBase, storage = chrome.storage.local, now = Date.now }) {
  let cache = null; // {token, at, folders}

  /** The folder chosen last ("" = none). */
  async function chosen() {
    const kept = (await storage.get(FOLDER_KEY))[FOLDER_KEY];
    return typeof kept === "string" ? kept : "";
  }

  /** A folder that's gone (deleted in the app, another account's): saves go to My Jobs again. */
  async function forget() {
    cache = null;
    await storage.remove(FOLDER_KEY);
  }

  /** The user's folders and the one chosen last; {ok: false} when they can't be read (saving works without). */
  async function list() {
    const token = await getToken();
    if (!token) return { ok: false, error: "NOT_SIGNED_IN" };
    if (!cache || cache.token !== token || now() - cache.at > FOLDERS_FRESH_MS) {
      const res = await fetch(`${apiBase}/v1/collections/`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
      if (!res?.ok) return { ok: false };
      cache = { token, at: now(), folders: foldersFrom(await res.json().catch(() => null)) };
    }
    let kept = await chosen();
    if (kept && !cache.folders.some((f) => f.id === kept)) {
      await storage.remove(FOLDER_KEY);
      kept = "";
    }
    return { ok: true, folders: cache.folders, chosen: kept };
  }

  return { list, chosen, forget };
}
