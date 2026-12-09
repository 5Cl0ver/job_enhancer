// Spec 060 D, "Save to: <folder>" (src/background/saveFolder.js): the folders
// the save card lists, the one chosen last, and what a save sends.
import { describe, expect, it, vi } from "vitest";
import { FOLDER_KEY, createSaveFolder, foldersFrom, withFolder } from "../src/background/saveFolder.js";

const NEXT = { id: "f-1", name: "Apply Next" };
const LATER = { id: "f-2", name: " Maybe later " };

function setup({ rows = [NEXT, LATER], ok = true, kept } = {}) {
  const data = kept === undefined ? {} : { [FOLDER_KEY]: kept };
  const storage = {
    get: async (k) => (k in data ? { [k]: data[k] } : {}),
    remove: async (k) => void delete data[k],
  };
  const t = { now: 0, token: "tok" };
  const fetch = vi.fn(async () => ({ ok, json: async () => rows }));
  const folders = createSaveFolder({ getToken: async () => t.token, fetch, apiBase: "https://app.example", storage, now: () => t.now });
  return { folders, fetch, data, t };
}

describe("Save to: the user's folders", () => {
  it("a save names its folder only when one is chosen", () => {
    expect(withFolder({ title: "Dock Coordinator" }, "f-1")).toEqual({ title: "Dock Coordinator", origin: "extension", collection_id: "f-1" });
    expect(withFolder({ title: "Dock Coordinator" }, "")).toEqual({ title: "Dock Coordinator", origin: "extension" });
  });

  it("lists the folders by name, in the app's order; anything else is left out", () => {
    expect(foldersFrom([NEXT, LATER, { id: 3, name: "x" }, { id: "f-4", name: " " }, null])).toEqual([NEXT, { id: "f-2", name: "Maybe later" }]);
    expect(foldersFrom({ detail: "no" })).toEqual([]);
  });

  it("reads them once a minute, with the folder chosen last", async () => {
    const { folders, fetch, t } = setup({ kept: "f-2" });
    expect(await folders.list()).toEqual({ ok: true, folders: [NEXT, { id: "f-2", name: "Maybe later" }], chosen: "f-2" });
    expect(fetch).toHaveBeenCalledWith("https://app.example/v1/collections/", { headers: { Authorization: "Bearer tok" } });
    t.now = 59_000;
    await folders.list();
    expect(fetch).toHaveBeenCalledTimes(1);
    t.now = 61_000;
    await folders.list();
    expect(fetch).toHaveBeenCalledTimes(2);
    // Another account: never the folders read for the one before.
    t.token = "other";
    await folders.list();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("a remembered folder that's gone is forgotten; never chosen is no folder", async () => {
    const gone = setup({ kept: "f-9" });
    expect((await gone.folders.list()).chosen).toBe("");
    expect(gone.data).toEqual({});
    expect(await setup().folders.chosen()).toBe("");
  });

  it("folders that can't be read, or signed out: said, and nothing is forgotten", async () => {
    const down = setup({ ok: false, kept: "f-1" });
    expect(await down.folders.list()).toEqual({ ok: false });
    expect(await down.folders.chosen()).toBe("f-1");
    const out = setup();
    out.t.token = null;
    expect(await out.folders.list()).toEqual({ ok: false, error: "NOT_SIGNED_IN" });
    expect(out.fetch).not.toHaveBeenCalled();
  });
});
