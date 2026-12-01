// Injected by the bot runner (spec 046) into ITS OWN tab only, with
// chrome.scripting — never a content script on every page. It defines one
// reader the runner then calls, and labels the tab's title so the user can
// tell the bot's tab from theirs. It draws nothing on the page.
import { readPage } from "./bot/page.js";

const LABEL = "Job Catcher bot · ";

globalThis.__jobCatcherBot = {
  read: (site, what) => readPage(document, location.href, site, what),
  label: () => {
    if (!document.title.startsWith(LABEL)) document.title = LABEL + document.title;
    return true;
  },
};
