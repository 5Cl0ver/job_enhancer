// The keyboard shortcut Chrome really gave Autofill (spec 016, 053): another
// extension can take the same key (Claude's took Alt+Shift+J), and then Chrome
// gives ours none, silently. Read from Chrome, never assumed.
import * as React from "react";

export const SHORTCUTS_PAGE = "chrome://extensions/shortcuts";

/** The key ("Alt+Shift+K"), "" when Chrome gave none, null while unknown. */
export function useShortcut(): string | null {
  const [key, setKey] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    chrome.commands
      ?.getAll?.()
      .then((all) => live && setKey(all.find((c) => c.name === "autofill")?.shortcut || ""))
      .catch(() => live && setKey(null));
    return () => {
      live = false;
    };
  }, []);
  return key;
}

/** Chrome's own page for changing extension shortcuts. */
export function openShortcuts() {
  chrome.tabs.create({ url: SHORTCUTS_PAGE });
}
