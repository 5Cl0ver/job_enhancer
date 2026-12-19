// What the panel says after its Autofill press (071 P): a press always ends
// with something on screen. The status line says how a fill went; these are
// the answers that never reach it — no answer at all (a worker Chrome
// stopped, a page that hung past the wait), a fill already under way, or
// the page moving to its next step mid-fill — which used to leave the panel
// exactly as it was before the press, as if the button never took the click.

type PressReply = { ok?: boolean; busy?: boolean; stepMoved?: boolean; problem?: string; error?: string; timedOut?: boolean } | null | undefined;

export const PRESS_SAYS = {
  // 090 US6: said only after one automatic retry (`retryOnce`).
  noAnswer: "Didn't start. Try once more.",
  busy: "Job Catcher is still filling this page. Wait for it to finish, then press again if anything is left.",
  stepMoved: "Didn't start. Try once more.",
  failed: "Didn't start. Try once more.",
} as const;

/** A press that didn't start (no answer, a failure, the page moving): pressed again once, by itself (090 US6). */
export function retryOnce(r: PressReply): boolean {
  if (!r || r.timedOut) return true;
  if (r.busy) return false;
  if (r.stepMoved || r.problem === "moved") return true;
  return r.ok === false && !r.problem;
}

/** The line under Autofill after a press ("" when the status line already says it). */
export function pressSays(r: PressReply): string {
  if (!r || r.timedOut) return PRESS_SAYS.noAnswer;
  if (r.busy) return PRESS_SAYS.busy;
  if (r.stepMoved) return PRESS_SAYS.stepMoved;
  // A problem (signed out, asleep, refresh…) is on the status line; "moved" has its own.
  if (r.ok === false && !r.problem) return PRESS_SAYS.failed;
  return "";
}
