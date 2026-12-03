// Applied tracking on any site (spec 052), the page side. Runs in every
// frame: the user's own press on an application's final Submit is told to
// the background, then the page is read for a while for what the site says.
// Its confirmation ("Your application has been sent") is reported, so the
// saved job moves to Applied; an error instead ("Unable to authenticate
// request") is reported too, and nothing is marked. A page loaded right
// after a Submit in this tab (the confirmation page) is read the same way.
// Nothing is ever pressed or submitted here. Page text is data only.
import { confirmationIn, errorOnPage, finalSubmitButton, finalSubmitOfForm, readableText } from "./applyPage.js";
import { submitErrorIn, submitOutcome } from "./applied.js";

const LOOK_MS = 1000; // how often the page is read after a press
const WATCH_MS = 45_000; // how long, after a press or on the page after one

/**
 * @param {{
 *   send: (msg: object) => Promise<any>,
 *   isCurrent: () => boolean,
 *   doc?: Document,
 *   win?: Window,
 *   lookMs?: number,
 *   watchMs?: number,
 * }} deps
 */
export function watchSubmits({ send, isCurrent, doc = document, win = window, lookMs = LOOK_MS, watchMs = WATCH_MS }) {
  const read = () => {
    const text = readableText(doc.body);
    return { text, alert: errorOnPage(doc) };
  };
  let watch = 0; // a new press starts a new watch
  let sent = false; // the confirmation was reported (once per page)

  const follow = (before) => {
    const id = ++watch;
    const until = Date.now() + watchMs;
    let failed = "";
    const look = () => {
      if (id !== watch || sent || !isCurrent()) return;
      const out = submitOutcome({ ...read(), before });
      if (out?.kind === "sent") {
        sent = true;
        send({ type: "appliedConfirmed", url: win.location.href, words: out.words }).then((r) => {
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

  const pressed = () => {
    if (!isCurrent()) return;
    // What the page said before the press never counts.
    const now = read();
    const before = { words: confirmationIn(now.text), error: now.alert || submitErrorIn(now.text) };
    sent = false;
    send({ type: "submitPressed", url: win.location.href });
    follow(before);
  };

  const onClick = (event) => {
    const button = finalSubmitButton(event.composedPath?.()[0] || event.target);
    // A real submit button's form says so in its own submit event.
    if (button && !(button.form && (button.type || "").toLowerCase() === "submit")) pressed();
  };
  const onSubmit = (event) => {
    // A form with a required box left empty isn't sent.
    if (finalSubmitOfForm(event) && event.target?.checkValidity?.() !== false) pressed();
  };
  win.addEventListener("click", onClick, true);
  win.addEventListener("submit", onSubmit, true);

  // The page after a Submit in this tab: its confirmation, or its error.
  send({ type: "submitRecent", url: win.location.href }).then((r) => {
    if (r?.pressed && isCurrent() && !watch) follow({});
  });

  return {
    stop() {
      watch++;
      win.removeEventListener("click", onClick, true);
      win.removeEventListener("submit", onSubmit, true);
    },
  };
}
