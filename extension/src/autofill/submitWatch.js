// Applied tracking on any site (spec 052), the page side. Runs in every
// frame: the user's own press (a real click, never a page script's) on an
// application's final Submit is told to the background, then the page's
// prominent parts (a dialog, a status line, its headings) are read for a
// while for what the site says. Its confirmation ("Your application has been
// sent") is reported; an error instead ("Unable to authenticate request") is
// reported too, and nothing is marked. Only the very next page after a
// Submit in this tab, on the same site and soon, is read the same way (the
// background decides). Nothing is ever pressed or submitted here. Page text
// is data only.
import { confirmationIn, errorOnPage, finalSubmitButton, finalSubmitOfForm, readableText } from "./applyPage.js";
import { failureIn, prominentText, submitOutcome } from "./applied.js";

const LOOK_MS = 1000; // how often the page is read after a press
const WATCH_MS = 45_000; // how long, after a press or on the page after one

/**
 * Does the pressed button's form look like a job application: its words say
 * "application" ("Submit application"), or the form (or the dialog it's in)
 * takes a file (a résumé). A talent-community or job-alert form's bare
 * "Submit" says neither.
 */
export function looksLikeApplication(button) {
  const words = `${button?.getAttribute?.("aria-label") || ""} ${button?.value || ""} ${button?.textContent || ""}`;
  if (/\bapplication\b/i.test(words)) return true;
  const box = button?.form || button?.closest?.("form, [role='dialog'], dialog");
  return !!box?.querySelector?.("input[type='file']");
}

/**
 * @param {{
 *   send: (msg: object) => Promise<any>,
 *   isCurrent: () => boolean,
 *   doc?: Document,
 *   win?: Window,
 *   lookMs?: number,
 *   watchMs?: number,
 *   trusted?: (event: Event) => boolean,  // tests stand in for a real press
 * }} deps
 */
export function watchSubmits({ send, isCurrent, doc = document, win = window, lookMs = LOOK_MS, watchMs = WATCH_MS, trusted = (e) => e.isTrusted }) {
  const read = () => ({
    text: prominentText(doc, readableText),
    errorText: readableText(doc.body),
    alert: errorOnPage(doc),
  });
  let watch = 0; // a new press starts a new watch
  let sent = false; // the confirmation was reported (once per page)

  const follow = (before, after = false) => {
    const id = ++watch;
    const until = Date.now() + watchMs;
    let failed = "";
    const look = () => {
      if (id !== watch || sent || !isCurrent()) return;
      const out = submitOutcome({ ...read(), before });
      if (out?.kind === "sent") {
        sent = true;
        send({ type: "appliedConfirmed", url: win.location.href, words: out.words, sure: out.sure, after }).then((r) => {
          if (!r?.ok) sent = false; // try again on the next look
        });
      } else if (out?.kind === "error" && out.error !== failed) {
        failed = out.error;
        send({ type: "submitFailed", url: win.location.href, error: out.error });
      }
      if (!sent && Date.now() < until) setTimeout(look, lookMs);
    };
    setTimeout(look, lookMs);
  };

  const pressed = (button) => {
    if (!isCurrent()) return;
    // What the page said before the press never counts.
    const now = read();
    const before = { words: confirmationIn(now.text), error: failureIn({ alert: now.alert, errorText: now.errorText }) };
    sent = false;
    send({ type: "submitPressed", url: win.location.href, application: looksLikeApplication(button) });
    follow(before);
  };

  const onClick = (event) => {
    if (!trusted(event)) return; // a page script's click is never the user's
    const button = finalSubmitButton(event.composedPath?.()[0] || event.target);
    // A real submit button's form says so in its own submit event.
    if (button && !(button.form && (button.type || "").toLowerCase() === "submit")) pressed(button);
  };
  const onSubmit = (event) => {
    if (!trusted(event)) return; // form.submit()/requestSubmit() by a page script
    const button = finalSubmitOfForm(event);
    // A form with a required box left empty isn't sent.
    if (button && event.target?.checkValidity?.() !== false) pressed(button);
  };
  win.addEventListener("click", onClick, true);
  win.addEventListener("submit", onSubmit, true);

  // The very next page after a Submit in this tab (the background says if this is it).
  send({ type: "submitRecent", url: win.location.href }).then((r) => {
    if (r?.pressed && isCurrent() && !watch) follow({}, true);
  });

  return {
    stop() {
      watch++;
      win.removeEventListener("click", onClick, true);
      win.removeEventListener("submit", onSubmit, true);
    },
  };
}
