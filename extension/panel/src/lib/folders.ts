// "Save to: <folder>" (spec 060 D): the user's folders for the save card's
// picker, read through the background (kept a minute there), and the one
// chosen last, kept in chrome.storage.local as the next save's choice.
// Folders that can't be read: no picker, and saving works as it always did.
import * as React from "react";
import { send } from "@/lib/chrome";

export interface Folder {
  id: string;
  name: string;
}

/** The same key the background reads (src/background/saveFolder.js). */
const FOLDER_KEY = "je_save_folder";

export function useSaveFolders() {
  const [folders, setFolders] = React.useState<Folder[]>([]);
  const [chosen, setChosen] = React.useState("");

  React.useEffect(() => {
    let live = true;
    void send({ type: "listFolders" }).then((res) => {
      if (!live || !res?.ok || !Array.isArray(res.folders)) return;
      setFolders(res.folders as Folder[]);
      setChosen(typeof res.chosen === "string" ? res.chosen : "");
    });
    return () => {
      live = false;
    };
  }, []);

  /** Choose a folder ("" = My Jobs, no folder): remembered for the next save. */
  const choose = React.useCallback((id: string) => {
    setChosen(id);
    chrome.storage.local.set({ [FOLDER_KEY]: id }).catch(() => {});
  }, []);

  return { folders, chosen, choose, name: folders.find((f) => f.id === chosen)?.name || "" };
}
