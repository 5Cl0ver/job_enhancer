// "This page" on any page with a form: Autofill, with one status line that
// always says what's happening (spec 016), then review EVERYTHING it did —
// each field with where its answer came from, Fix (with the page's real
// options), Show, Undo — the questions left for you, and Undo all. What you
// type is kept by itself as you move on (071 C-2). Every frame of the tab is
// covered (spec 015, Story 2).
import * as React from "react";
import {
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  ExternalLink,
  LocateFixed,
  PenLine,
  Pencil,
  Undo2,
  Zap,
} from "lucide-react";
import { Alert, Badge, Button, Card, ChoicePicker, ClampText, InfoBubble, Input, Muted, SectionTitle, Select, Switch } from "@/ui";
import { TAP_MAX, WONT_EMPTY, tapChoices } from "@/lib/choices";
import { HELP } from "@/lib/help";
import { cn } from "@/lib/utils";
import { NO_ANSWER, appUrl, noWriteSays, send, targetTab } from "@/lib/chrome";
import { UPDATE_TO_FILL } from "@/lib/update";
import { pressSays, retryOnce } from "@/lib/press";
import { filesLabel, type SavedJob } from "@/lib/context";
import { useJobSuggestion } from "@/lib/suggestion";
import { openShortcuts, useShortcut } from "@/lib/shortcut";
import { BOOL_PROFILE, CHOICE_KINDS, PROFILE_LABELS, aiAction, buildCards, draftAction, whyLine } from "@/lib/quickCards";
import { EssayDraft, useEssayOn } from "@/components/EssayDraft";
import { HistoryHelp, UseAi } from "@/components/UseAi";
import { QuickCards } from "@/views/QuickCards";
import { WorkChoice, WorkChoiceLine, useWorkChoice } from "@/views/WorkChoice";
import { JobPick } from "@/views/JobPick";
import { Trouble } from "@/views/Trouble";
import { SavePage } from "@/views/SavePage";
import { TypingCard } from "@/views/Typing";
import { NextPage, StepModeAsk, StepModeChoice } from "@/views/StepMode";
import { startPointing } from "@/views/Point";
import { AnswerOnceCard, OnceFrom } from "@/components/AnswerOnceCard";
import { shownValue } from "../../../src/autofill/shownValue.js";
import { MapCard } from "@/components/MapCard";
import { chipFor } from "@/lib/sources";
import { usePanel, type FillAlready, type FillCheck, type FillEntry, type FillNeed, type FillStatus, type FillSuggestion, type Focus, type Presence, type SavedAnswer } from "@/lib/store";

const SOURCE: Record<string, { label: string; tone: string }> = {
  profile: { label: "Profile", tone: "bg-done-soft text-done" },
  learned: { label: "Remembered", tone: "bg-info-soft text-info" },
  ai: { label: "AI · check", tone: "bg-boost-soft text-boost" },
  // An answer worked out from the job history (spec 034): shown to check, like the AI's.
  history: { label: "Job history · check", tone: "bg-boost-soft text-boost" },
};

/** Why a box is left for the user, in plain words (exported for its test). */
export const WHY: Record<string, string> = {
  // A code the site sent, a password, a PIN… (spec 055): its note says which.
  secret: "Only you type this, on the page",
  // 090 US6: plain words, one next step.
  sensitive: "Private question: you answer it on the page.",
  // (091: said of every pay box, it read "doesn't fit this job" beside a note that the job's pay isn't known, and a button to use it.)
  pay_range: "Pay: yours to confirm",
  consent: "An agreement only you can tick",
  // A marketing sign-up ("Receive updates from…", 073): never filled for you.
  marketing: "A sign-up for emails: only you choose to subscribe",
  job_history: "Not on your résumé: answer once.",
  not_on_resume: "Not on your résumé: answer once.",
  check_entry: "The site added this from its own reading: check it",
  essay: "Written answer: yours to write",
  no_data: "Answer once: saved to your profile.",
  no_option: "None of its choices matched",
  // A kept answer, and no choice here that means it (spec 060): its note says which answer.
  no_option_match: "None of the choices matched your saved answer",
  rejected: "This box didn't take the answer. Pick it on the page.",
  didnt_stick: "The page emptied it after it was filled",
  unknown: "New question: answer once, it's kept.",
  other_person: "About someone else",
  too_long: "Too long for this box",
  not_restored: "Undo didn't stick here. Check it.",
  not_added: "Not on the site's list",
  required: "Required, still empty",
  add_entries: "Press the site's Add button once per entry, then Fill again",
  // 090 FR-502: the row asks the job itself, and fills right after the tap.
  choose_files: "Which job is this for? Its résumé goes here.",
  choose_job: "Which job is this for? Your past jobs go here.",
  // The answer matcher (084 contracts section 4, D43).
  check_match: "Filled from your answers. Look right?",
  unsure_match: "Which of your answers fits?",
  confirm_sensitive: "Confirm this answer once in your profile",
  no_answer: "New question: answer once, it's kept.",
  // A past job's "Reason for leaving", "Supervisor"… (085 C): kept for that job only.
  work_follow_up: "About one of your past jobs: answer once",
  never_fill: "You fill this one",
  new_question: "New question: answer once, it's kept.",
  // The AI's state is never the user's concern (D43): it reads as a new question.
  ai_off: "New question: answer once, it's kept.",
  // A box no driver can work yet (085 B1): a read-only calendar, a drawn spin box, a slider.
  unknown_widget: "Fill this one on the page.",
};

const cutWords = (s: string, n = 28) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** What a "Use '<value>'" press says (090 FR-302, FR-604). */
export const SAVED_SAYS = {
  done: "In.",
  failed: (v: string) => `This box didn't take '${cutWords(v)}'. Pick it on the page.`,
};

/**
 * "Use '<value>'" (090 FR-301/302): the saved answer, fitted to the box's
 * choices by the page, with what happened said: busy, "In.", or the
 * failure line with Show me in its place.
 */
export function UseSaved({ need }: { need: FillNeed }) {
  const { tab } = usePanel();
  const [state, setState] = React.useState<"idle" | "busy" | "done" | "failed">("idle");
  const value = need.saved || "";
  if (!value || tab.id == null) return null;
  const show = () => void send({ type: "fillAction", tabId: tab.id, frameId: need.frameId, action: "show", id: need.id });
  if (state === "done") {
    return (
      <span className="self-center text-xs text-done" data-testid="saved-in">
        {SAVED_SAYS.done}
      </span>
    );
  }
  if (state === "failed") {
    return (
      <span className="flex items-center gap-1.5" data-testid="saved-failed">
        <span className="text-xs text-destructive">{SAVED_SAYS.failed(value)}</span>
        <Button variant="outline" size="sm" onClick={show}>
          Show me
        </Button>
      </span>
    );
  }
  return (
    <Button
      variant="outline"
      size="sm"
      busy={state === "busy"}
      data-testid="saved-use"
      onClick={async () => {
        setState("busy");
        const r = (await send({ type: "fillAction", tabId: tab.id, frameId: need.frameId, action: "useText", id: need.id, value })) as { ok?: boolean } | null;
        setState(r?.ok ? "done" : "failed");
      }}
    >
      Use '{cutWords(value)}'
    </Button>
  );
}

/** "Which is this?" (084): the last choice, which leaves the box for the user's own answer. */
export const SOMETHING_ELSE = "Something else";
/** What "Something else" says: the box is the user's, and what they type there is learned as a new question. */
export const TYPE_ON_PAGE = "Type your answer on the page: Job Catcher learns it as a new question.";

/** Where a sensitive answer is confirmed (084): the app's profile page (Me) for that field. "" without the app's address. */
export function profileUrl(app: string, key?: string): string {
  return app ? `${app.replace(/\/+$/, "")}/me${key ? `#${encodeURIComponent(key)}` : ""}` : "";
}

/**
 * "Which is this?" (084 contracts section 4, D43): an unsure row's choices
 * (the field the matcher thought of and the runner-up), and "Something
 * else". A pick goes to the frame that owns the box (`fillChosen`, relayed
 * by the background), which fills it from the profile's answer for that
 * field (or says there's none) and learns the wording as the user's.
 */
export function WhichIsThis({ need, tabId, onDone }: { need: FillNeed; tabId: number; onDone?: () => void }) {
  const [busy, setBusy] = React.useState("");
  const [said, setSaid] = React.useState("");
  const choices = (need.choices || []).filter((c) => c && c.field_key);
  async function pick(key: string) {
    setBusy(key);
    setSaid("");
    const r = await send({ type: "fillChosen", tabId, frameId: need.frameId, box: need.id, field_key: key });
    setBusy("");
    if (r?.ok) return onDone?.();
    setSaid(r?.reason === "no_answer" || r?.reason === "confirm_sensitive" ? WHY[String(r.reason)] : r?.reason === "update" ? UPDATE_TO_FILL : noWriteSays(r) || "Couldn't fill it. Try again.");
  }
  return (
    <div className="flex flex-col gap-1.5 pt-1.5" data-testid="which-is-this">
      <p className="text-xs font-medium">Which is this?</p>
      <div className="grid grid-cols-1 gap-1.5">
        {choices.map((c) => (
          <Button key={c.field_key} variant="outline" size="sm" busy={busy === c.field_key} disabled={!!busy} onClick={() => pick(c.field_key)}>
            {c.label || c.field_key}
          </Button>
        ))}
        <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => setSaid(TYPE_ON_PAGE)}>
          {SOMETHING_ELSE}
        </Button>
      </div>
      {said && (
        <p className="text-xs text-muted-foreground" data-testid="which-said">
          {said}
        </p>
      )}
    </div>
  );
}

// A reason this list doesn't know (a newer page reader, spec 060): still
// said in plain words, never dropped.
const LEFT_FOR_YOU = "Left for you: answer it on the page";

export function Apply({
  site,
  isApplication,
  autoTracked,
  match,
  onNotThis,
  onWrite,
}: {
  site: string;
  isApplication: boolean;
  autoTracked: boolean;
  match: SavedJob | null;
  onNotThis: (id: string) => void;
  /** Open Write for a job; `ownLetter`: the user's own cover letter (spec 041). */
  onWrite: (id: string | null, ownLetter?: boolean) => void;
}) {
  const { tab, reloadSaved, fill, saved, auth, refreshTab } = usePanel();
  // Too old to fill (spec 060): the press is refused here and in the background.
  const mustUpdate = !!auth.mustUpdate;
  const [busy, setBusy] = React.useState(false);
  const [marking, setMarking] = React.useState(false);

  const { entries, suggestions, already, check } = fill;
  // "Workday didn't have these: …" (spec 050) is a note, not a question for
  // you: shown apart, never counted as one.
  const notOffered = fill.needYou.filter((n) => n.reason === "not_added");
  // A box the AI filled (071 C, `flag`): its card asks to check or Keep it;
  // it is filled, so never listed under Need you.
  const flagged = fill.needYou.filter((n) => n.flag && n.reason === "check");
  // A box the answer matcher filled to check (084 `check`) comes as an entry
  // with "Filled. Please check" and is shown with the rows to check; a
  // `check_match` row (never sent) would never be listed under Need you either.
  const needYou = fill.needYou.filter((n) => n.reason !== "not_added" && !(n.flag && n.reason === "check") && n.reason !== "check_match");
  // An applicant system's Create Account page (spec 034): email only.
  const signup = !!fill.presence?.signup;
  // A "Review your application" page (spec 056): a press checks it, nothing is filled.
  const review = !!fill.presence?.review;
  const emailIn = [...entries, ...already].some((e) => /e-?mail/i.test(e.label));
  // An unsure place, or an old saved answer to forget, is shown up top too (0.55.1).
  // So is a box the site changed or flags as not valid after it was written
  // (spec 060) — a Fix too: "Filled" is only what was read back and holds.
  const checkIt = (e: FillEntry) => !!e.verify || ((e.source === "ai" || e.source === "history" || !!e.unsure || !!e.stale) && !e.fixed);
  const toCheck = entries.filter(checkIt);
  const checkCount = toCheck.length + suggestions.length + check.length;
  const sure = entries.filter((e) => !checkIt(e));

  // The background fills every frame that holds a form and keeps the status
  // line up to date while it works; the result lands there too.
  // A job an Apply press suggests here (spec 040): its résumé and cover
  // letter only for a fill the user asks for by name, one at a time.
  const { suggestion, refresh } = useJobSuggestion();
  const offered = !match ? suggestion : null;
  // Work experience (085 C, the switch on): one tap says whose résumé fills
  // this application (in place of the two per-press buttons above): the tied
  // job pre-selected, or with no strong tie which job; nothing from any
  // résumé goes in before it.
  const work = useWorkChoice();
  const workAsk = work.on && work.asking && !work.confirmed;
  const useJob = offered ? filesLabel(offered) : null;
  const [moved, setMoved] = React.useState(false);
  // The suggested job the user's last press here filled with (spec 040), as
  // the background says it did: with the page's own job, the only job a fill
  // can have used. A press refused, or a fill started elsewhere (the toolbar,
  // Keep filling), used none.
  const [pressedWith, setPressedWith] = React.useState<string | null>(null);
  const ownFillAt = React.useRef(0);
  React.useEffect(() => setPressedWith(null), [tab.url]);
  const fillJob = match || (pressedWith ? saved.jobs.find((j) => j.id === pressedWith) || null : null);
  // A press always ends with something on screen (071 P): what the status
  // line can't say (no answer, a fill already going, the page moved on) is
  // said under the button, until the page says more or the next press.
  const [pressNote, setPressNote] = React.useState("");
  React.useEffect(() => setPressNote(""), [tab.url]);
  async function autofill(withJob: string | null = null) {
    // The page in front now, as the shortcut fills it (089): a panel that
    // hasn't caught up with a tab switch never presses a tab out of sight,
    // and a press is never silent.
    const now = await targetTab();
    if (now?.id != null && now.id !== tab.id) {
      refreshTab();
      setPressNote("The page changed. Press Autofill again for this page.");
      return;
    }
    if (tab.id == null) {
      refreshTab();
      setPressNote("Job Catcher can't see this page yet. Press Autofill again in a moment.");
      return;
    }
    setBusy(true);
    setMoved(false);
    setPressNote("");
    ownFillAt.current = Date.now();
    setPressedWith(null);
    type Pressed = { ok?: boolean; problem?: string; filledWith?: string | null; busy?: boolean; stepMoved?: boolean; timedOut?: boolean } | null;
    let r = null as Pressed;
    try {
      r = (await send({ type: "pressAutofill", tabId: tab.id, ...(withJob ? { withJob } : {}) })) as Pressed;
      // Didn't start (no answer, a failure, the page moved): once more by itself (090 US6).
      if (retryOnce(r)) r = (await send({ type: "pressAutofill", tabId: tab.id, ...(withJob ? { withJob } : {}) })) as Pressed;
    } finally {
      // Never a button left on "Filling…" by a press that went wrong.
      ownFillAt.current = Date.now();
      setBusy(false);
    }
    setPressedWith(r?.ok !== false && typeof r?.filledWith === "string" ? r.filledWith : null);
    if (r?.problem === "moved") setMoved(true); // the page changed under the panel: choose again
    else setPressNote(pressSays(r));
    refresh();
    work.refresh();
  }
  // A status that went silent (STUCK_MS) no longer holds the button: press again.
  const st = fill.presence?.status;
  // The page said more after the press (a fill that went on after all): its line says it.
  React.useEffect(() => {
    if (st?.at && st.at > ownFillAt.current) setPressNote("");
  }, [st?.at]);
  React.useEffect(() => {
    if (st?.phase === "filling" && !busy && st.at > ownFillAt.current + 1000) setPressedWith(null);
  }, [st?.phase, st?.at, busy]);
  // What to press to fill again: the job's own choice when it's that job's.
  const again = offered && useJob && offered.jobId === pressedWith ? useJob : entries.length ? "Fill again" : "Autofill this page";
  // A letter saved for the suggested job: its choice says "résumé and letter".
  const offeredLetter = offered ? saved.jobs.find((j) => j.id === offered.jobId)?.cover_letter_id || null : null;
  React.useEffect(() => {
    if (offeredLetter) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offeredLetter]);
  const [, wake] = React.useState(0);
  React.useEffect(() => {
    if (st?.phase !== "filling") return;
    const t = setTimeout(() => wake((n) => n + 1), Math.max(0, st.at + STUCK_MS - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [st?.phase, st?.at]);
  const filling = busy || (st?.phase === "filling" && Date.now() - st.at < STUCK_MS);

  // What Undo all couldn't put back (spec 052): said, never a silent no.
  const [undoNote, setUndoNote] = React.useState("");
  React.useEffect(() => setUndoNote(""), [tab.url]);
  async function undoAll() {
    if (!tab.id) return;
    const failed: string[] = [];
    for (const frameId of new Set(entries.map((e) => e.frameId))) {
      const r = (await send({ type: "fillAction", tabId: tab.id, frameId, action: "undo" })) as { failed?: string[]; timedOut?: boolean } | null;
      // No answer from the page (071 P): said, never a silent no.
      if (r?.timedOut) return setUndoNote(NO_ANSWER);
      failed.push(...(r?.failed || []));
    }
    setUndoNote(failed.length ? `Couldn't undo ${failed.join(", ")}. Change ${failed.length === 1 ? "it" : "those"} on the page.` : "");
  }

  // Mark applied is there whenever the panel tells you to press it (spec
  // 052): for the linked job, else for the job this application is for (or
  // the one read off the page, saved from it).
  const [markError, setMarkError] = React.useState("");
  React.useEffect(() => setMarkError(""), [tab.url]);
  async function markApplied() {
    setMarking(true);
    setMarkError("");
    if (match) {
      await send({ type: "markApplied", job: { id: match.id, title: match.title, company: match.company } });
    } else if (tab.id != null) {
      const r = (await send({ type: "markAppliedHere", tabId: tab.id })) as { ok?: boolean; error?: string } | null;
      if (!r?.ok) setMarkError(r?.error || "Couldn't mark it. Try again.");
    }
    await reloadSaved();
    setMarking(false);
  }
  const submitState = fill.submitState;
  const canMark = match ? !match.applied : !fill.tracked;

  // The headline (spec 061): "31 of 33 filled", from what was read back.
  // Filled: what holds on the page (Job Catcher's, or already right); the
  // rest is what's left: Need you, suggestions, boxes the page holds differently.
  const filledNow = entries.filter((e) => !e.verify).length + already.length;
  const totalNow = entries.length + already.length + needYou.length + suggestions.length + check.length;
  // A fill that filled nothing says so, never "Ready to fill" again (081 A)
  // — unless files wait for the user's pick of the job (they're still to fill).
  const doneStatus = fill.presence?.status;
  const doneHere = doneStatus?.phase === "done" && (doneStatus.seen ?? 1) > 0 && !doneStatus.held;
  const headline = filling ? (review ? "Checking…" : "Filling…") : totalNow > 0 ? `${filledNow} of ${totalNow} filled` : review ? "Check this page" : doneHere ? "Nothing filled" : "Ready to fill";
  const title = match ? match.title : isApplication ? "Application in progress" : "Fill it from your profile";
  const where = match ? match.company : isApplication ? `Applying on ${site}` : `A form on ${site}`;

  // The three lines (spec 061): Filled starts folded. Check these always
  // starts open: a box the site changed or marked wrong must be seen, deck or
  // not (061 F review). Need you starts folded only when
  // the deck holds every one of its questions (an essay, an agreement, a
  // file are answered on the page: those keep the list open).
  const carded = React.useMemo(() => buildCards(needYou).length, [needYou]);
  const [folded, setFolded] = React.useState<Record<string, boolean>>({});
  React.useEffect(() => setFolded({}), [tab.url]);
  const isOpen = (k: "filled" | "check" | "need") => folded[k] ?? (k === "filled" ? false : k === "check" ? true : carded < needYou.length);
  const toggle = (k: "filled" | "check" | "need") => setFolded((f) => ({ ...f, [k]: !isOpen(k) }));
  // Every one to look over is Smart boost's (or the job history's) answer: say so.
  const boostOnly = checkCount > 0 && toCheck.length === checkCount && toCheck.every((e) => e.source === "ai" || e.source === "history");

  return (
    <div className="flex flex-col gap-3">
      <section className="flex flex-col gap-3 pt-1" aria-label="Fill this page">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 items-baseline gap-1 text-[13px] text-quiet">
            <span className="max-w-[45%] shrink-0 truncate" title={where}>
              {where} ·
            </span>
            <h2 className="min-w-0 truncate font-normal" title={title}>
              {title}
            </h2>
          </div>
          <p className="font-display text-[36px] leading-[1.05] font-normal" data-testid="fill-headline" aria-live="polite">
            {headline}
          </p>
          {totalNow > 0 && (
            <div
              role="progressbar"
              aria-label="Filled"
              aria-valuemin={0}
              aria-valuemax={totalNow}
              aria-valuenow={filledNow}
              className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full rounded-full bg-foreground transition-[width] duration-500 dark:bg-new" style={{ width: `${Math.round((filledNow / totalNow) * 100)}%` }} />
            </div>
          )}
          {isApplication && !match && <Muted className="pt-1">Save the job below so it's tracked.</Muted>}
          {match && <JobLinks match={match} onNotThis={onNotThis} />}
        </div>
        {workAsk ? (
          <WorkChoice work={work} onFill={() => autofill(null)} filling={filling} disabled={mustUpdate} />
        ) : !work.on && offered && useJob ? (
          // Two equal choices, for this press only (spec 040).
          <div className="flex flex-col gap-1.5">
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" onClick={() => autofill(offered.jobId)} busy={filling} disabled={filling || mustUpdate} className="h-auto whitespace-normal py-2">
                {filling ? "Filling…" : useJob}
              </Button>
              <Button variant="outline" onClick={() => autofill(null)} disabled={filling || mustUpdate} className="h-auto whitespace-normal py-2">
                Use my usual résumé
              </Button>
            </div>
            {offered.problem && <span className="text-xs text-destructive">{offered.problem}</span>}
            {moved && <span className="text-xs text-destructive">The page changed. Choose again for this page.</span>}
          </div>
        ) : (
          <Button onClick={() => autofill(null)} busy={filling} disabled={filling || mustUpdate} variant={entries.length && !filling ? "outline" : "default"} className="w-full">
            {!filling && <Zap />}
            {filling ? (review ? "Checking…" : "Filling…") : review ? "Check against my profile" : entries.length ? "Fill again" : "Autofill this page"}
          </Button>
        )}
        {pressNote && !filling && (
          <span className="text-xs text-destructive" role="status" data-testid="press-note">
            {pressNote}
          </span>
        )}
        {mustUpdate && (
          <span className="text-xs text-destructive" data-testid="fill-needs-update">
            {UPDATE_TO_FILL}
          </span>
        )}
        {signup && (
          <div data-testid="signup-note">
            <Alert tone="info">
              {emailIn
                ? "Create your account: email filled. Pick a password (Chrome can suggest one), tick the agreement, then Create Account."
                : "Create your account: Job Catcher fills your email. Passwords are yours: Chrome can suggest one."}
            </Alert>
          </div>
        )}
        <StatusLine presence={fill.presence} busy={busy} filledNow={entries.length} needNow={needYou.length} onlyYouNow={needYou.filter((n) => n.personal || n.only_you).length} alreadyNow={already.length} tabId={tab.id} />
        {/* One page at a time (085): asked once on a multi-step application, then the Next page button. */}
        {doneStatus?.phase === "done" && doneStatus.next && !filling && <StepModeAsk />}
        {doneStatus?.phase === "done" && <NextPage next={doneStatus.next} tabId={tab.id} filling={filling} going={doneStatus.going} reviewPage={review} />}
        {/* The choice above says whose files: no second line about it. */}
        {work.on ? (
          <WorkChoiceLine work={work} />
        ) : (
          !(offered && useJob) && <ResumeChoice match={match} asking={!match && !offered && isApplication && saved.jobs.length > 0} />
        )}
      </section>

      {/* Above the lists, so they shrinking as you answer never moves these
          buttons from under the cursor (spec 044). */}
      {entries.some((e) => e.can_undo) && (
        <div className="flex flex-wrap items-center gap-2">
          {entries.some((e) => e.can_undo) && (
            <Button variant="ghost" size="sm" className="-ml-3" onClick={undoAll}>
              <Undo2 />
              Undo all
            </Button>
          )}
        </div>
      )}
      {undoNote && (
        <div data-testid="undo-note">
          <Alert tone="warning">{undoNote}</Alert>
        </div>
      )}

      {/* Quick answers (spec 060 B): the open questions one card at a time —
          the same rows as Need you below, answered with one tap. The hero
          of the panel (spec 061). */}
      {/* Its own per page (089): what it said about the last site (Use all's list, a problem) never shows on this one. */}
      <QuickCards key={`${tab.id}|${tab.url}`} needs={[...needsFirst(needYou), ...flagged]} filling={filling} />

      {/* Boxes only Chrome's own typing can fill (071 B): asks once, from a press. */}
      {!filling && <TypingCard tabId={tab.id} />}

      {/* The box the user is in on the page (spec 057 J3). */}
      {fill.focus && <FocusCard key={`${fill.focus.frameId}:${fill.focus.field?.id}:${fill.focus.at}`} focus={fill.focus} />}

      {/* Three lists (spec 057 J3): Filled · Check these · Need you. A row's
          question (or its locate button) jumps to its box on the page. */}
      {sure.length + already.length + checkCount + needYou.length > 0 && (
        <div className="flex flex-col">
          {sure.length + already.length > 0 && (
            <Section
              title="Filled and checked"
              count={sure.length + already.length}
              dot="bg-done"
              open={isOpen("filled")}
              onToggle={() => toggle("filled")}
              detail={[sure.length ? `${sure.length} from your profile and answers` : "", already.length ? `${already.length} already right` : ""].filter(Boolean).join(" · ")}
            >
              {sure.map((e) => (
                <EntryRow key={`${e.frameId}:${e.id}`} entry={e} />
              ))}
              {already.map((a) => (
                <AlreadyRow key={`${a.frameId}:${a.id}`} item={a} />
              ))}
            </Section>
          )}

          {checkCount > 0 && (
            <Section title={boostOnly ? "Smart boost answered · look over" : "Check these"} count={checkCount} dot="bg-boost" open={isOpen("check")} onToggle={() => toggle("check")}>
              {check.filter((c) => !c.readonly && c.want).length > 1 && <UseAllRow items={check.filter((c) => !c.readonly && c.want)} />}
              {check.map((c) => (
                <CheckRow key={`${c.frameId}:${c.id}`} item={c} />
              ))}
              {suggestions.map((g) => (
                <SuggestionRow key={`${g.frameId}:${g.id}`} suggestion={g} />
              ))}
              {toCheck.map((e) => (
                <EntryRow key={`${e.frameId}:${e.id}`} entry={e} />
              ))}
            </Section>
          )}

          {needYou.length > 0 && (
            <Section title="Need you" count={needYou.length} dot="bg-needs" open={isOpen("need")} onToggle={() => toggle("need")}>
              <HistoryHelp key={`${tab.id}|${tab.url}`} needs={needYou} tabId={tab.id ?? undefined} />
              {needsFirst(needYou).map((n) => (
                <NeedRow key={`${n.frameId}:${n.id}`} need={n} letterJob={fillJob} again={again} onLetter={fillJob ? () => onWrite(fillJob.job_listing_id, true) : undefined} onFill={() => void autofill(null)} jobAsked={workAsk} />
              ))}
            </Section>
          )}
        </div>
      )}

      <SavedNow />
      <Learned />

      {notOffered.length > 0 && (
        <div data-testid="not-offered" className="flex flex-col gap-2">
          {notOffered.map((n) => (
            <Alert key={`${n.frameId}:${n.id}`} tone="info">
              <span className="break-words">{n.label}.</span> <span className="text-muted-foreground">Add them on the page if you want them.</span>
            </Alert>
          ))}
        </div>
      )}

      {fill.tracked && (
        <div data-testid="tracked-note">
          <Alert tone="success">{fill.tracked.created ? "Saved and marked applied" : "Marked applied"}{fill.tracked.title ? `: ${fill.tracked.title}` : ""}</Alert>
        </div>
      )}
      {submitState?.kind === "error" && !fill.tracked && (
        <div data-testid="submit-error">
          <Alert tone="error">
            The site showed an error after Submit, so it may not have gone through: <span className="break-words">“{submitState.error}”</span>. Not marked applied.
          </Alert>
        </div>
      )}
      {submitState?.kind === "sent" && !fill.tracked && (
        <div data-testid="submit-sent">
          <Alert tone="info">The site says your application was sent. Press Mark applied to track it.</Alert>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {match?.applied ? (
          <Badge variant="success">
            <CheckCircle2 aria-hidden /> Tracked as applied
          </Badge>
        ) : canMark ? (
          <Button variant="outline" size="sm" className="min-h-11" onClick={markApplied} busy={marking} data-testid="mark-applied">
            {!marking && <ClipboardCheck />}I submitted it: mark applied
          </Button>
        ) : null}
        {match?.job_listing_id && (
          <Button variant="ghost" size="sm" onClick={() => onWrite(match.job_listing_id)}>
            <PenLine />
            Write for this job
          </Button>
        )}
      </div>
      {markError && <Alert tone="error">{markError}</Alert>}
      <div className="flex flex-col gap-1 border-t border-divider pt-3">
        <SuperAutofill tabId={tab.id} running={fill.keep} />
        <StepModeChoice compact />
        <ShortcutHint />
      </div>
      <p className="text-[13px] leading-relaxed text-quiet" data-testid="never-submits">
        <span className="text-muted-foreground">You press Submit on the site yourself. Job Catcher never does.</span>{" "}
        {autoTracked ? "When you submit, the job moves to Applied by itself." : "When the site says your application was sent, the job moves to Applied by itself."}
        {/* Only while the button is there to press (spec 052). */}
        {canMark && " If it doesn't, press Mark applied."}
      </p>
      {/* "Save this page for testing" (spec 053), any time on a page with a
          form (071 P): before a fill too, not only under "Something not
          filled?". Its own key per page: a preview is for the page it was made on. */}
      {tab.id != null && <SavePage key={tab.url} tabId={tab.id} />}
    </div>
  );
}

/**
 * Super autofill (spec 018): on, a press fills this page and then every next
 * page of the application by itself; off, nothing fills without a press.
 * One setting, kept in chrome.storage.sync (every computer), on by default.
 */
function SuperAutofill({ tabId, running }: { tabId: number | null; running: boolean }) {
  const [on, setOn] = React.useState(true);
  React.useEffect(() => {
    const read = () =>
      chrome.storage.sync
        .get("je_super")
        .then(({ je_super }) => setOn(je_super !== false))
        .catch(() => {});
    read();
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "sync" && "je_super" in changes) read();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, []);
  async function change(next: boolean) {
    setOn(next);
    await chrome.storage.sync.set({ je_super: next }).catch(() => {});
    // This application follows the switch straight away.
    if (tabId != null) send({ type: "setKeepFilling", tabId, on: next });
  }
  return (
    <div className="flex items-start justify-between gap-3 text-xs">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1">
          <b className="font-medium">Super autofill</b>
          <InfoBubble help={HELP.superAutofill} />
        </div>
        {/* Running for this application, or waiting for its first press (081 A: "On" alone read as running). */}
        <span className="block text-muted-foreground" data-testid="super-autofill-line">
          {!on
            ? "Off: Job Catcher fills only when you press Autofill."
            : running
              ? "On: every next page of this application fills by itself."
              : "On: press Autofill once and every next page of this application fills by itself."}
        </span>
      </div>
      <Switch checked={on} label="Super autofill" onCheckedChange={change} />
    </div>
  );
}

/** Why Keep going stopped, in the panel's words (spec 085 B2). */
function goingSays(going: NonNullable<FillStatus["going"]>): { tone: "ok" | "warn"; text: string } {
  const moved = going.steps > 0 ? `Moved through ${going.steps === 1 ? "1 page" : `${going.steps} pages`}. ` : "";
  const page = going.steps + 1;
  switch (going.stopped) {
    case "user_busy":
      return { tone: "warn", text: `${moved}Paused: you're working on this page — press Fill again to keep going.` };
    case "review":
      return { tone: "ok", text: `${moved}Stopped at the review page: check it, then press Submit yourself.` };
    case "needs_you":
      return { tone: "warn", text: `${moved}Page ${page} needs you: answer what's below, then press Next yourself.` };
    case "error":
      return { tone: "warn", text: `${moved}The page showed an error: fix it, then press Next yourself.` };
    case "no_change":
      return { tone: "warn", text: `${moved}Next didn't move the page, so Keep going stopped. Check the page, then continue yourself.` };
    case "sign_in":
      return { tone: "warn", text: `${moved}A sign-in, account or check page: do it yourself, then press Autofill.` };
    case "limit":
      return { tone: "warn", text: `${moved}Keep going stops after this many pages. Check the page, then continue yourself.` };
    default:
      return { tone: "warn", text: `${moved}No clear Next button here, so nothing was pressed. Check the page, then continue yourself.` };
  }
}

const PROBLEM: Record<string, string> = {
  signed_out: "Sign in to Job Enhancer first (top of this panel), then press Autofill.",
  asleep: "Couldn't reach Job Enhancer (it may be waking up). Try again in a moment.",
  refresh: "Couldn't reach the page. Refresh it once, then press Autofill again.",
  slow: "This is taking too long. Press Autofill to try again.",
  // This Job Catcher is older than the app still lets fill (spec 060).
  update: "Update Job Catcher to fill. Nothing was filled.",
};
// Long steps say "still working" every 5 s (spec 050): this is real silence.
const STUCK_MS = 45_000;

/**
 * One line that always says what's happening: looking, ready, filling N of
 * M, done, or what went wrong — never silence, never a spinner forever.
 */
function StatusLine({
  presence,
  busy,
  filledNow,
  needNow,
  onlyYouNow = 0,
  alreadyNow = 0,
  tabId,
}: {
  presence: Presence | null;
  busy: boolean;
  filledNow: number;
  needNow: number;
  /** How many of those only the user answers (EEO, personal): 080 B4. */
  onlyYouNow?: number;
  alreadyNow?: number;
  tabId: number | null;
}) {
  const status: FillStatus | null = presence?.status || null;
  const [now, setNow] = React.useState(Date.now());
  const working = busy || status?.phase === "filling";
  React.useEffect(() => {
    if (!working) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [working]);

  let tone: "info" | "ok" | "warn" = "info";
  let text: string;
  if (status?.phase === "filling" && now - status.at > STUCK_MS) {
    tone = "warn";
    text = PROBLEM.slow;
  } else if (working) {
    const n = status?.total ? ` ${Math.min(status.done || 0, status.total)} of ${status.total}` : "";
    text = status?.note && !n ? status.note : `Filling…${n}`;
  } else if (status?.phase === "problem") {
    tone = "warn";
    text = PROBLEM[status.problem || "refresh"] || PROBLEM.refresh;
  } else if (status?.phase === "done" && status.review && !(status.filled || 0)) {
    // A review page checked against the profile (spec 056): nothing changed on it.
    tone = status.checks ? "warn" : "ok";
    text = status.checks
      ? `${status.checks === 1 ? "1 answer differs" : `${status.checks} answers differ`} from your profile. Check below, then fix it with Edit on the page.`
      : "Your answers on this review page match your profile.";
  } else if (status?.phase === "done" && status.going) {
    // Keep going stopped here (085 B2): why, and what the user does next.
    ({ tone, text } = goingSays(status.going));
  } else if (status?.phase === "done" && status.signedOut) {
    // The fill shown ran signed out, from what this browser kept (081 B: the
    // tester signed in and saw "1 of 16 filled", the profile not used yet).
    // Fill is press-only: nothing fills by itself after a sign-in.
    text = "Filled while you were signed out. Press Fill again to use your profile.";
  } else if (status?.phase === "done") {
    if (!filledNow && !(status.filled || 0) && (alreadyNow || status.already || 0)) {
      // Chrome (or the page) had already put your details in (spec 034).
      tone = "ok";
      text = "Your details were already in. Check the page, then submit it yourself.";
    } else if (!filledNow && !(status.filled || 0) && !needNow && status.sections && status.seen !== 0) {
      // A page of résumé sections where nothing was filled (081 A: Intel's
      // My Experience, rows Workday put in). Never claimed to match the
      // résumé: a row that differs is left alone by Super autofill, and the
      // work history may not have been read at all.
      text = `${status.auto ? "Super autofill ran. " : ""}Nothing filled here. Check your résumé sections, then continue.`;
    } else if (!filledNow && !(status.filled || 0)) {
      tone = "warn";
      text =
        status.seen === 0
          ? "Job Catcher couldn't see any boxes here, even after reading the page again."
          : status.auto && needNow && onlyYouNow === needNow
            ? // Super autofill ran by itself and every question is the user's own (080 B4: Peraton's EEO).
              `Super autofill ran. ${needNow === 1 ? "The question below is one" : `The ${needNow} questions below are ones`} only you can answer.`
            : needNow
              ? `${status.auto ? "Super autofill ran. " : ""}Nothing here matched your profile. The questions are listed below for you.`
              : `${status.auto ? "Super autofill ran. " : ""}Nothing here matched your profile.`;
    } else {
      tone = "ok";
      text = "Done. Check the page, then submit it yourself.";
    }
  } else if (!presence) {
    text = "Looking at this page…";
  } else if (presence.review) {
    text = "Review page: check your answers against your profile. Nothing on the page is changed.";
  } else if (presence.form) {
    tone = "ok";
    text = "Form found: ready to fill.";
  } else {
    text = "No form found yet. Press Autofill to try anyway.";
  }
  // Every failure offers the way out; a finished fill offers it quietly.
  const signedOut = status?.phase === "problem" && status.problem === "signed_out";
  const trouble = !working && !signedOut && (tone === "warn" || (!!presence && !presence.form && !status));
  const quiet = !working && status?.phase === "done" && tone === "ok";
  return (
    <>
    <p
      role="status"
      aria-live="polite"
      data-testid="fill-status"
      className={cn(
        "flex items-center gap-2 text-xs",
        tone === "ok" && "text-done",
        tone === "warn" && "text-needs",
        tone === "info" && "text-muted-foreground",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-2 shrink-0 rounded-full",
          tone === "ok" ? "bg-done" : tone === "warn" ? "bg-needs" : "bg-primary",
          working && "animate-pulse",
        )}
      />
      {text}
    </p>
    {(trouble || quiet) && <Trouble key={presence?.status?.at ?? 0} tabId={tabId} quiet={quiet} withSave={false} onPoint={() => startPointing(tabId)} />}
    </>
  );
}

/** The keyboard shortcut Chrome really gave Autofill (another extension can take ours). */
function ShortcutHint() {
  const key = useShortcut();
  // Its line is kept while Chrome answers (spec 053): nothing below jumps.
  return (
    <p className="min-h-4 text-[11px] text-muted-foreground">
      {key == null ? null : key ? (
        <>
          Shortcut: <kbd className="rounded border px-1 font-mono">{key}</kbd>
        </>
      ) : (
        <button type="button" className="cursor-pointer underline underline-offset-2 hover:text-foreground" onClick={openShortcuts}>
          Set a keyboard shortcut for Autofill
        </button>
      )}
    </p>
  );
}

interface ResumeRow {
  id: string;
  filename: string;
  active: boolean;
}

/**
 * "Filling from: <résumé> · Change" (spec 020): the résumé this application
 * uploads AND fills jobs, schools and skills from. A linked job's own résumé
 * is used by itself; a change is kept for this tab and saved to the job.
 */
export function ResumeChoice({ match, asking = false }: { match: SavedJob | null; asking?: boolean }) {
  const { tab, reloadSaved } = usePanel();
  const [resumes, setResumes] = React.useState<ResumeRow[] | null>(null);
  // What the background says this application uses (spec 020): a choice made
  // for this job or page, else the linked job's own résumé.
  const [state, setState] = React.useState<{
    choice: { resumeId: string | null; filename: string; usual?: boolean; failed?: boolean } | null;
    resumeId: string | null;
    jobResumeId: string | null;
  }>({ choice: null, resumeId: null, jobResumeId: null });
  const [open, setOpen] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [retry, setRetry] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    if (tab.id == null) return;
    const r = await send({ type: "getResumeChoice", tabId: tab.id });
    if (r?.ok) setState({ choice: r.choice || null, resumeId: r.resumeId || null, jobResumeId: r.jobResumeId || null });
  }, [tab.id]);

  React.useEffect(() => {
    let live = true;
    load();
    send({ type: "listResumes" }).then((r) => live && r?.ok && setResumes(r.resumes));
    return () => {
      live = false;
    };
  }, [load, tab.url, match?.id, match?.resume_id]);
  // A choice made elsewhere in the panel ("use my usual résumé", spec 053).
  React.useEffect(() => {
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "session" && Object.keys(changes).some((k) => k.startsWith("je_resume_choice:"))) load();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, [load]);

  async function pick(id: string) {
    if (tab.id == null) return;
    const row = resumes?.find((r) => r.id === id);
    const res = await send({ type: "chooseResume", tabId: tab.id, resumeId: id || null, filename: row?.filename || "" });
    setOpen(false);
    await load();
    if (match) reloadSaved();
    // A linked job only ever uses what's saved on the job: say so plainly.
    if (match && res?.saved === false) {
      const using = (jobResume && resumes?.find((r) => r.id === jobResume)?.filename) || "your usual résumé";
      setNote(`Couldn't save it to this job, so it's still using ${using}.`);
      setRetry(id);
    } else {
      setNote("");
      setRetry(null);
    }
  }

  const active = resumes?.find((r) => r.active) || null;
  const { choice, resumeId, jobResumeId } = state;
  const jobResume = jobResumeId;
  const usingName = (resumeId && (resumes?.find((r) => r.id === resumeId)?.filename || choice?.filename)) || "";
  const name = usingName || active?.filename || "";
  if (!name && !resumes?.length) return null;
  // No job for this page and no résumé chosen (spec 053): none is used yet.
  const waiting = asking && !choice;
  return (
    <div className="flex flex-col gap-1 text-xs" data-testid="resume-choice">
      <p className="text-muted-foreground">
        {waiting ? (
          <>No résumé yet: say which job this is above</>
        ) : (
          <>
            Filling from <b className="break-all text-foreground">{name || "your résumé"}</b>
          </>
        )}
        {match && resumeId && resumeId === jobResumeId ? " (this job's résumé)" : ""}
        {!!resumes?.length && (
          <>
            {" · "}
            <button type="button" className="cursor-pointer text-primary underline underline-offset-2" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              Change
            </button>
          </>
        )}
      </p>
      {open && resumes && (
        <Select aria-label="Résumé for this application" value={resumeId || ""} onChange={(e) => pick(e.target.value)}>
          <option value="">{`Your usual résumé${active ? ` (${active.filename})` : ""}`}</option>
          {resumes.map((r) => (
            <option key={r.id} value={r.id}>
              {r.filename}
            </option>
          ))}
        </Select>
      )}
      {open && <Muted>Uploads this résumé and fills jobs, schools and skills from it{match ? ", for this job from now on" : " on this page"}.</Muted>}
      {choice?.failed && (
        <div data-testid="resume-choice-failed">
          <Alert tone="warning">
            Couldn't load {usingName || choice.filename || "that résumé"}, so this application uses {active?.filename || "your usual résumé"}. Press Change to try again or pick another.
          </Alert>
        </div>
      )}
      {note && (
        <div data-testid="resume-choice-note">
          <Alert tone="warning">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span>{note}</span>
              {retry !== null && (
                <Button variant="ghost" size="sm" onClick={() => pick(retry)}>
                  Try again
                </Button>
              )}
            </span>
          </Alert>
        </div>
      )}
    </div>
  );
}

/** The saved job's page in the app, and a way out when it's the wrong job. */
export function JobLinks({ match, onNotThis }: { match: SavedJob; onNotThis: (id: string) => void }) {
  const base = appUrl();
  return (
    <div className="flex flex-wrap items-center gap-1">
      {base && match.job_listing_id && (
        <Button
          variant="link"
          size="sm"
          className="px-0"
          onClick={() => chrome.tabs.create({ url: `${base}/jobs/${encodeURIComponent(match.job_listing_id)}` }).catch(() => {})}
        >
          <ExternalLink />
          Open in My Jobs
        </Button>
      )}
      {/* A way out, not a warning (spec 053): it reads as a question. */}
      <Button variant="link" size="sm" className="ml-auto text-muted-foreground" onClick={() => onNotThis(match.id)}>
        Not this job?
      </Button>
    </div>
  );
}

/** The "Autofill memory" page in the app (spec 018), optionally on one answer. */
export function openMemory(q?: string) {
  const base = appUrl();
  if (!base) return;
  chrome.tabs.create({ url: `${base}/autofill${q ? `?q=${encodeURIComponent(q)}` : ""}` }).catch(() => {});
}

const SCOPE: Record<string, string> = {
  all: "Every application",
  site: "Only for this company",
  essay: "Saved answer: offered, never filled by itself",
  profile: "Added to your profile",
};

/**
 * Saved automatically (spec 018): what the user answered, the moment they
 * moved on — each with Edit and Undo, and the app's Autofill memory a tap away.
 */
function SavedNow() {
  const { tab, fill } = usePanel();
  const [open, setOpen] = React.useState(false);
  const list = fill.saved;
  if (!tab.id || !list.length) return null;
  return (
    <Card className="flex flex-col gap-2" data-testid="saved-now">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-medium text-done">
          <CheckCircle2 className="size-4" aria-hidden /> Saved {list.length} answer{list.length === 1 ? "" : "s"}
        </span>
        <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "Hide" : "Review"}
        </Button>
      </div>
      <Muted>Saved automatically for your next applications.</Muted>
      {open && (
        <ul className="flex flex-col divide-y">
          {list.map((x) => (
            <SavedRow key={x.question_key} tabId={tab.id!} saved={x} />
          ))}
        </ul>
      )}
      <Button variant="ghost" size="sm" className="self-start" onClick={() => openMemory()}>
        Open Autofill memory
      </Button>
    </Card>
  );
}

function SavedRow({ tabId, saved }: { tabId: number; saved: SavedAnswer }) {
  const { auth } = usePanel();
  const [value, setValue] = React.useState(saved.answer);
  const [busy, setBusy] = React.useState("");
  const [msg, setMsg] = React.useState("");
  const profile = saved.scope === "profile";
  async function save() {
    setBusy("save");
    const r = await send({ type: "editSavedAnswer", tabId, question_key: saved.question_key, question_text: saved.question_text, answer: value.trim() });
    setBusy("");
    setMsg(r?.ok ? "Changed." : "Couldn't change it. Try again.");
  }
  async function undo() {
    setBusy("undo");
    const r = await send({ type: "undoSavedAnswer", tabId, question_key: saved.question_key, account: (auth?.email || "").toLowerCase() });
    setBusy("");
    if (!r?.ok) setMsg("Couldn't undo it. Try again.");
  }
  return (
    <li className="flex flex-col gap-1.5 py-2">
      <p className="text-xs font-medium">{saved.question_text}</p>
      <p className="text-[11px] text-muted-foreground">{SCOPE[saved.scope] || SCOPE.all}</p>
      {profile ? (
        <div className="flex items-center justify-between gap-2">
          <ClampText text={shownValue(saved.answer, saved.question_text)} className="min-w-0 flex-1 text-xs" />
          <Button variant="ghost" size="sm" onClick={() => openMemory()}>
            Edit in app
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Input aria-label={`Saved answer to ${saved.question_text}`} className="min-w-0 flex-1" value={value} maxLength={4000} onChange={(e) => setValue(e.target.value)} />
          <Button variant="outline" size="sm" busy={busy === "save"} disabled={!value.trim() || value.trim() === saved.answer} onClick={save}>
            Save
          </Button>
          <Button variant="ghost" size="sm" busy={busy === "undo"} onClick={undo}>
            Undo
          </Button>
        </div>
      )}
      {msg && <Muted role="status">{msg}</Muted>}
    </li>
  );
}

// Why a filled box is under Check these (spec 057 J3).
const CHECK_REASON: Record<string, string> = {
  ai: "Written by AI: read it before you submit.",
  history: "Worked out from your job history: check it's right.",
};

/** A row's question: a tap scrolls the page to its box and lights it up (spec 057 J3). */
function JumpLabel({ text, onJump, className }: { text: string; onJump: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onJump}
      title="Show on the page"
      className={cn("block w-full cursor-pointer break-words text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm", className)}
    >
      {text}
    </button>
  );
}

const FOCUS_REFUSED: Record<string, string> = {
  password: "A password box: only you type it.",
  secret: "A code the site sent, a password or a PIN: only you type it.",
  sensitive: "About you personally: only you answer it.",
  consent: "An agreement: only you tick it.",
  essay: "A written answer: yours to write.",
};

const FOCUS_FROM: Record<string, string> = {
  profile: "from your profile",
  learned: "you answered it before",
  taught: "a box you taught",
  history: "from your job history",
  ai: "written by AI",
};

/**
 * The box the user clicked or tabbed into on the page (spec 057 J3): "This
 * box: <question> → I'd answer <X>", with Fill it, Remember everywhere (fill
 * and keep it for this question on every site, however it's worded) and Not
 * this. Shown in the panel only: nothing is drawn on the page.
 */
function FocusCard({ focus }: { focus: Focus }) {
  const { tab } = usePanel();
  const [text, setText] = React.useState(focus.answer || focus.value || "");
  const [busy, setBusy] = React.useState("");
  const [error, setError] = React.useState("");
  const options = focus.field?.options || [];
  async function press(action: "fill" | "remember" | "dismiss") {
    if (tab.id == null) return;
    setBusy(action);
    setError("");
    const r = (await send({ type: "focusAction", tabId: tab.id, action, answer: text.trim() })) as { ok?: boolean; reason?: string; remembered?: boolean } | null;
    setBusy("");
    if (action === "dismiss") return;
    if (!r?.ok) setError(r?.reason === "update" ? UPDATE_TO_FILL : noWriteSays(r) ? noWriteSays(r) : r?.reason === "rejected" || r?.reason === "no_option" ? "The page didn't take that. Pick another." : r?.reason === "gone" ? "That box left the page. Click it again." : "Couldn't fill it. Click the box again.");
    else if (action === "remember" && !r.remembered) setError("Filled, but it couldn't be kept this time (check you're signed in).");
  }
  const label = focus.field?.label || (focus.field?.key && PROFILE_LABELS[focus.field.key]) || "This box";
  // Answered (079 C5): "Filled." for a moment, no buttons, then the card goes.
  React.useEffect(() => {
    if (!focus.done || tab.id == null) return;
    // (Only this box's card: never one for a box the user moved on to since.)
    const t = setTimeout(() => void send({ type: "focusAction", tabId: tab.id, action: "dismiss", fieldId: focus.field?.id || "" }), 2500);
    return () => clearTimeout(t);
  }, [focus.done, focus.field?.id, tab.id]);
  if (focus.done && !focus.refused) {
    return (
      <Card className="flex flex-col gap-1 border-primary/50" data-testid="focus-card">
        <span className="text-[13px] text-quiet">This box</span>
        <p className="break-words font-medium">{label}</p>
        <p className="text-xs text-done" data-testid="focus-done">
          {focus.done === "remembered" ? "Filled, and kept: every site asking this gets it." : "Filled."}
        </p>
      </Card>
    );
  }
  return (
    <Card className="flex flex-col gap-2 border-primary/50" data-testid="focus-card">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span className="text-[13px] text-quiet">This box</span>
          <p className="break-words font-medium">{label}</p>
        </div>
      </div>
      {focus.refused ? (
        <Muted>{FOCUS_REFUSED[focus.refused] || FOCUS_REFUSED.sensitive}</Muted>
      ) : (
        <>
          <p className="break-words text-xs" data-testid="focus-answer">
            {focus.answer ? (
              <>
                <span className="text-muted-foreground">I'd answer </span>
                <b className="font-semibold">{shownValue(focus.answer, focus.field?.label)}</b>
                <span className="text-muted-foreground">
                  {" "}
                  ({focus.unsure ? "from a similar question: check it" : FOCUS_FROM[focus.source] || "Job Catcher"})
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">Not known yet. {options.length ? "Pick" : "Type"} the answer:</span>
            )}
          </p>
          {options.length ? (
            <Select aria-label={`Answer for ${label}`} value={text} onChange={(e) => setText(e.target.value)}>
              <option value="">Choose…</option>
              {/* What it holds now, even when it isn't one of the choices read. */}
              {text && !options.includes(text) && <option value={text}>{text}</option>}
              {options.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </Select>
          ) : (
            <Input aria-label={`Answer for ${label}`} value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} />
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="min-h-11" disabled={!text.trim() || !!busy} busy={busy === "fill"} onClick={() => press("fill")}>
              Fill it
            </Button>
            {focus.learn && (
              <Button size="sm" variant="outline" className="min-h-11" disabled={!text.trim() || !!busy} busy={busy === "remember"} onClick={() => press("remember")}>
                Remember everywhere
              </Button>
            )}
            <Button size="sm" variant="ghost" className="min-h-11" disabled={!!busy} onClick={() => press("dismiss")}>
              Not this
            </Button>
          </div>
          {!focus.learn && focus.source === "profile" && <Muted>To change it on every application, edit your profile in the app.</Muted>}
          {error && <p className="text-xs text-destructive">{error}</p>}
        </>
      )}
    </Card>
  );
}

/**
 * One of the three lines under the deck (spec 061): a dot in the list's
 * meaning colour, its name and count; a tap opens its rows underneath.
 */
function Section({
  title,
  count,
  dot,
  open,
  onToggle,
  detail,
  children,
}: {
  title: string;
  count: number;
  dot: string;
  open: boolean;
  onToggle: () => void;
  detail?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${title} (${count})`}
          onClick={onToggle}
          className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-lg text-left text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dot)} />
          <span className="min-w-0 flex-1 truncate">
            {title}
            {detail && open && <span className="text-quiet"> · {detail}</span>}
          </span>
          <span className="font-semibold tabular-nums text-foreground">{count}</span>
          <ChevronDown className={cn("size-4 shrink-0 text-quiet transition-transform", open && "rotate-180")} aria-hidden />
        </button>
      </h3>
      {open && <ul className="mb-2 divide-y divide-divider rounded-card bg-card ring-1 ring-foreground/10">{children}</ul>}
    </section>
  );
}

// Boxes holding a choice: Undo can only re-choose what was there before.
const UNDO_CHOICE = new Set(["radio", "buttons", "combobox", "select"]);
/**
 * A phone's country code ("Country: United States +1", 089): a harmless
 * choice the number needs, so no warning that Undo can't clear it (a tried
 * Undo that failed is still said).
 */
function isDialCode(entry: FillEntry): boolean {
  return /\+\s?\d{1,4}\b/.test(entry.value) && /country|code|dial|phone/i.test(entry.label);
}

function useAction() {
  const { tab } = usePanel();
  return React.useCallback(
    (frameId: number, action: "fix" | "undo" | "show" | "use" | "useText" | "useWanted", id: string, value?: string, extra: { remember?: boolean; exact?: boolean } = {}) =>
      tab.id ? send({ type: "fillAction", tabId: tab.id, frameId, action, id, value, ...extra }) : Promise.resolve(null),
    [tab.id],
  );
}

function Editor({
  options,
  initial,
  label,
  onSave,
  onCancel,
  saveLabel = "Apply",
}: {
  options: string[];
  initial: string;
  label: string;
  /** A string back: why it didn't go in (071 P), said instead of "didn't take that". */
  onSave: (v: string, o?: { exact?: boolean }) => Promise<boolean | string>;
  onCancel: () => void;
  saveLabel?: string;
}) {
  const [value, setValue] = React.useState(initial);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<false | string>(false);
  // A list's choices: one tap each (a search over many), no dropdown (spec 050).
  if (tapChoices(options).length) {
    return (
      <div className="flex flex-col">
        <ChoicePicker options={options} label={label} current={initial} onPick={onSave} />
        <Button type="button" variant="ghost" size="sm" className="self-end" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    );
  }
  async function save(e?: React.FormEvent) {
    e?.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    setError(false);
    const ok = await onSave(value);
    setBusy(false);
    if (typeof ok === "string") setError(ok);
    else if (!ok) setError("");
  }
  return (
    <form onSubmit={save} className="flex flex-col gap-1.5 pt-2">
      <div className="flex gap-1.5">
        <Input aria-label={label} autoFocus value={value} onChange={(e) => setValue(e.target.value)} className="flex-1" />
        <Button type="submit" size="sm" busy={busy} disabled={!value.trim()}>
          {saveLabel}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {error !== false && <p className="text-xs text-destructive" data-testid="editor-error">{error || "The page didn't take that. Pick another or fill it on the page."}</p>}
    </form>
  );
}

function EntryRow({ entry }: { entry: FillEntry }) {
  const act = useAction();
  const [editing, setEditing] = React.useState(false);
  const [undoFailed, setUndoFailed] = React.useState(false);
  const base = entry.fixed ? { label: "You", tone: "bg-muted text-foreground" } : SOURCE[entry.source] || SOURCE.profile;
  // (091 climb 2) A profile answer says how it got there ("Profile, from
  // your résumé"), never the bare word: the same words as the Review.
  const from = !entry.fixed && entry.source === "profile" && entry.origin?.kind === "profile" && entry.origin.detail ? chipFor({ kind: "profile", detail: entry.origin.detail }) : "";
  const src = from && from !== "Your profile" ? { ...base, label: from } : base;
  return (
    <li className="px-4 py-2.5">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <ClampText text={entry.label} className="text-xs text-muted-foreground" />
          <ClampText text={entry.value || "—"} className="font-medium" />
          {/* Under the answer, never beside it (091 Prove: a long "Profile, from your old
              profile" beside three buttons squeezed the question to one letter a line). */}
          <span className={cn("mt-1 inline-block max-w-full truncate rounded-full px-2 py-0.5 align-top text-[10.5px] font-medium", src.tone)} title={src.label} data-testid="source-chip">
            {src.label}
          </span>
        </div>
        {/* Its box left the page (a section saved, a row removed): nothing there to show or fix. */}
        {entry.saved && <span className="shrink-0 text-[10.5px] text-muted-foreground">Not on the page now</span>}
        {!entry.saved && (
          <Button variant="ghost" size="icon-sm" aria-label={`Show ${entry.label} on the page`} title="Show on the page" onClick={() => act(entry.frameId, "show", entry.id)}>
            <LocateFixed />
          </Button>
        )}
        {entry.kind !== "file" && !entry.saved && (
          <Button variant="ghost" size="icon-sm" aria-label={`Fix ${entry.label}`} title="Fix" onClick={() => setEditing((v) => !v)}>
            <Pencil />
          </Button>
        )}
        {entry.can_undo && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Undo ${entry.label}`}
            title="Undo"
            onClick={async () => {
              const r = (await act(entry.frameId, "undo", entry.id)) as { failed?: string[] } | null;
              setUndoFailed(!!r?.failed?.length);
            }}
          >
            <Undo2 />
          </Button>
        )}
      </div>
      {/* A choice Undo can't take back (none was chosen before), or one it
          tried and couldn't: said, so the user changes it on the page (spec 052). */}
      {(undoFailed || (!entry.can_undo && !entry.saved && UNDO_CHOICE.has(entry.kind) && !isDialCode(entry))) && (
        // (091: a plain choice that can't be un-chosen is no warning — said quietly, in
        // grey; only an Undo that was tried and failed, or a locked list, is orange.)
        <p className={`mt-1 text-[11px] ${undoFailed || entry.locked ? "text-needs" : "text-muted-foreground"}`} data-testid="cant-undo">
          {entry.locked ? WONT_EMPTY : undoFailed ? "Couldn't undo this one. Change it on the page if it's wrong." : "To change it, pick another choice on the page."}
        </p>
      )}
      {entry.unsure && (!entry.fixed || !!entry.verify) && (
        <p className="mt-1 text-[11px] text-muted-foreground" data-testid="check-note">
          {entry.check_note || "No suggestion matched it on the site: check this one."}
        </p>
      )}
      {/* Why it's under Check these (spec 057 J3): every row there says. */}
      {!entry.unsure && !entry.fixed && CHECK_REASON[entry.source] && (
        <p className="mt-1 text-[11px] text-muted-foreground" data-testid="check-note">
          {CHECK_REASON[entry.source]}
        </p>
      )}
      {entry.stale && <StaleAnswer stale={entry.stale} />}
      <OnceFrom entry={entry} />
      {editing && entry.source !== "ai" && (
        <button
          type="button"
          className="mt-1 cursor-pointer text-[11px] text-primary underline underline-offset-2"
          onClick={() => openMemory(entry.source === "learned" ? entry.label : undefined)}
        >
          Edit it for every application in the app
        </button>
      )}
      {editing && (
        <Editor
          label={`New value for ${entry.label}`}
          options={entry.options}
          initial={entry.value}
          onCancel={() => setEditing(false)}
          onSave={async (v, o) => {
            const r = await act(entry.frameId, "fix", entry.id, v, { exact: o?.exact });
            if (r?.ok) setEditing(false);
            return !!r?.ok || noWriteSays(r) || false;
          }}
        />
      )}
    </li>
  );
}

/**
 * An old saved answer that disagrees with the profile (0.55.1): the profile's
 * went in; one press forgets the old one so it never comes back.
 */
function StaleAnswer({ stale }: { stale: { key: string; answer: string } }) {
  const [state, setState] = React.useState<"idle" | "busy" | "done" | "error">("idle");
  if (state === "done") return <p className="mt-1 text-[11px] text-muted-foreground">Forgotten.</p>;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
      <span className="min-w-0 break-words">Your profile won over an old saved answer: “{shownValue(stale.answer)}”.</span>
      <button
        type="button"
        disabled={state === "busy"}
        className="cursor-pointer text-primary underline underline-offset-2 disabled:opacity-50"
        onClick={async () => {
          setState("busy");
          const r = (await send({ type: "forgetStaleAnswer", question_key: stale.key })) as { ok?: boolean } | null;
          setState(r?.ok ? "done" : "error");
        }}
      >
        Forget it
      </button>
      {state === "error" && <span className="text-destructive">Couldn't forget it. Try again.</span>}
    </div>
  );
}

/** A box that already held the right answer: shown, nothing to undo. */
function AlreadyRow({ item }: { item: FillAlready }) {
  const act = useAction();
  return (
    <li className="px-4 py-2.5">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <ClampText text={item.label} className="text-xs text-muted-foreground" />
          <ClampText text={item.value || "—"} className="font-medium" />
        </div>
        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-medium text-foreground">Already filled</span>
        <Button variant="ghost" size="icon-sm" aria-label={`Show ${item.label} on the page`} title="Show on the page" onClick={() => act(item.frameId, "show", item.id)}>
          <LocateFixed />
        </Button>
      </div>
    </li>
  );
}

// Voluntary questions (gender, race, veteran…: only you answer, and most
// sites make them optional) go last; everything else keeps the page's order.
const LAST_REASONS = new Set(["sensitive"]);

/** The Needs-you list: the ones the page requires first, then the rest, voluntary ones last (spec 044). */
function needsFirst<T extends { reason: string; required?: boolean }>(list: T[]): T[] {
  const rank = (n: T) => (LAST_REASONS.has(n.reason) ? 2 : n.required ? 0 : 1);
  return list.map((n, i) => ({ n, i })).sort((a, b) => rank(a.n) - rank(b.n) || a.i - b.i).map((x) => x.n);
}

/**
 * Several boxes the page filled with something else than your profile
 * (iCIMS' own prefill, spec 054): one press puts your profile's value in
 * each (each has Undo). What a box didn't take is said, by name.
 */
function UseAllRow({ items }: { items: FillCheck[] }) {
  const act = useAction();
  const [busy, setBusy] = React.useState(false);
  const [missed, setMissed] = React.useState<string[]>([]);
  return (
    <li className="px-4 py-2.5">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 break-words text-xs text-muted-foreground">The page filled {items.length} boxes its own way.</p>
        <Button
          variant="outline"
          size="sm"
          busy={busy}
          className="min-h-11"
          onClick={async () => {
            setBusy(true);
            const failed: string[] = [];
            for (const item of items) {
              const r = await act(item.frameId, "useWanted", item.id);
              if (!r?.ok) failed.push(item.label);
            }
            setBusy(false);
            setMissed(failed);
          }}
        >
          Use my profile for all
        </Button>
      </div>
      {missed.length > 0 && <p className="break-words text-xs text-destructive">The page didn't take: {missed.join(", ")}. Change them on the page.</p>}
    </li>
  );
}

/**
 * A box the page filled with something else than your profile (spec 044):
 * never counted as right. One press puts your profile's value in (Undo puts
 * the page's back); leave it if the page's is the one you want.
 */
function CheckRow({ item }: { item: FillCheck }) {
  const act = useAction();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  return (
    <li className="px-4 py-2.5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {item.readonly ? (
            <p className="break-words text-xs text-muted-foreground">{item.label}</p>
          ) : (
            <JumpLabel text={item.label} onJump={() => act(item.frameId, "show", item.id)} className="text-xs text-muted-foreground" />
          )}
          {/* A required box still empty (069 C): its question and why, nothing to compare. */}
          {!item.required && (
            <p className="break-words font-medium">
              <span className="text-muted-foreground">On the page: </span>
              {item.value || "—"}
            </p>
          )}
          {/* Nothing in the profile for it (an old draft's extension, spec 056): why, and no "Use mine". */}
          <p className="break-words text-xs text-muted-foreground">{item.want ? `Your profile says ${item.want}` : item.note || "Not in your profile"}</p>
          {item.readonly && <p className="break-words text-xs text-muted-foreground">To change it, use Edit on the page.</p>}
          {failed && <p className="text-xs text-destructive">This box didn't take it. Change it on the page.</p>}
        </div>
        {!item.readonly && (
          <>
            <Button variant="ghost" size="icon-sm" aria-label={`Show ${item.label} on the page`} title="Show on the page" onClick={() => act(item.frameId, "show", item.id)}>
              <LocateFixed />
            </Button>
            {item.want && (
              <Button
                variant="outline"
                size="sm"
                busy={busy}
                onClick={async () => {
                  setBusy(true);
                  const r = await act(item.frameId, "useWanted", item.id);
                  setBusy(false);
                  setFailed(!r?.ok);
                }}
              >
                {item.place ? "Use my profile's place" : "Use mine"}
              </Button>
            )}
          </>
        )}
      </div>
    </li>
  );
}


/**
 * `letterJob`: the saved job this fill used (the page's own, or the one the
 * user picked for the press), if any. Its cover-letter box with no letter
 * opens Write on "Myself" for THAT job (`onLetter`, spec 041); with no job
 * it's only a file to upload.
 */
function NeedRow({ need, letterJob, again = "Fill again", onLetter, onFill, jobAsked = false }: { need: FillNeed; letterJob?: SavedJob | null; again?: string; onLetter?: () => void; onFill?: () => void; /** 091 FR-601: the card above is already asking which job. */ jobAsked?: boolean }) {
  const act = useAction();
  const { tab } = usePanel();
  const [editing, setEditing] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const [addError, setAddError] = React.useState("");
  // "Which is this?" (084): an unsure row's choices, one tap away.
  const [choosing, setChoosing] = React.useState(false);
  // "Write it for me" (086 B): an essay box's AI draft, put in only by the user's "Use it".
  const essayOn = useEssayOn();
  const drafting = essayOn && draftAction(need) && tab.id != null;
  // "Use AI" (087 US8): any other question row, put in only by the user's "Use it".
  const asking = essayOn && !drafting && aiAction(need) && tab.id != null;
  const unsure = need.reason === "unsure_match" && !!need.choices?.length;
  // An answer given here is kept for next time unless switched off (spec 044).
  const [keep, setKeep] = React.useState(true);
  // "Not in your profile yet" (spec 034): type it once here, it's saved to
  // your profile and filled in, and every later application has it.
  const addable = need.reason === "no_data" && !!need.key && need.key in PROFILE_LABELS;
  // (`only_you`: a self-identification box, answered on the page — its choices are listed, spec 060.)
  // (The answer matcher's own rows, 084: an unsure one is answered by "Which is this?", a
  // sensitive one in the profile, a never-filled one only on the page.)
  // 090 FR-502: a row held for the job's résumé asks the job right here.
  const picksJob = need.reason === "choose_job" || need.reason === "choose_files";
  const canAnswer = !addable && !unsure && !picksJob && !need.only_you && !["secret", "sensitive", "consent", "essay", "check_entry", "add_entries", "never_fill", "confirm_sensitive"].includes(need.reason) && need.kind !== "file";
  // A cover-letter box and no letter for this fill's job: write one (no AI),
  // then fill again. The job has one now (or it didn't load): fill again.
  const letterBox = need.kind === "file" && need.reason === "no_data" && need.key === "cover_letter_file" && !!letterJob;
  const letter = letterBox && !letterJob?.cover_letter_id && !!onLetter;
  const letterReady = letterBox && !!letterJob?.cover_letter_id;
  // A dropdown's allowed answers, so you know what to type or pick (spec 044).
  const choices = CHOICE_KINDS.has(need.kind) && need.reason !== "sensitive" ? tapChoices(need.options) : [];
  // Its choices are right here as taps (spec 050): no Answer press, no dropdown.
  const tap = canAnswer && choices.length > 0;
  // Not in: the page refused it ("didn't take"), or no answer / still busy (071 P), said as such.
  const answer = (v: string, o?: { exact?: boolean }) => act(need.frameId, "fix", need.id, v, { remember: keep, exact: o?.exact }).then((r) => !!r?.ok || noWriteSays(r) || false);
  return (
    <li className="px-4 py-2.5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {/* The whole question, wrapped: two alike ones are told apart. A tap jumps to its box. */}
          <JumpLabel text={need.label} onJump={() => act(need.frameId, "show", need.id)} className="font-medium" />
          <p className="text-xs text-muted-foreground">
            {picksJob
              ? WHY[need.reason]
              : letter
                ? "No cover letter for this job yet"
                : letterReady
                  ? `This job's cover letter didn't go in: press "${again}"`
                  : need.kind === "file"
                    ? "Upload a file"
                    : WHY[need.reason] || LEFT_FOR_YOU}
            {/* Required by the page and still empty (069 C): said on its row. */}
            {need.required && need.reason !== "required" && <span data-testid="need-required"> · {WHY.required}</span>}
          </p>
          {/* Why it was left, said plainly (spec 052): a pay outside the job's, years with one skill… */}
          {whyLine(need) && (
            <p className="break-words text-xs text-muted-foreground" data-testid="need-note">
              {whyLine(need)}
            </p>
          )}
          {/* Choices you can't answer from here (an agreement…): listed so you know them. */}
          {choices.length > 0 && !tap && (
            <p className="mt-0.5 break-words text-xs text-muted-foreground" data-testid="need-choices">
              <span className="font-medium text-foreground">Choices:</span> {choices.slice(0, TAP_MAX).join(" · ")}
              {choices.length > TAP_MAX && ` · +${choices.length - TAP_MAX} more`}
            </p>
          )}
        </div>
        <Button variant="ghost" size="icon-sm" aria-label={`Show ${need.label} on the page`} title="Show on the page" onClick={() => act(need.frameId, "show", need.id)}>
          <LocateFixed />
        </Button>
        {need.saved && <UseSaved need={need} />}
        {canAnswer && !tap && (
          <Button variant="outline" size="sm" onClick={() => setEditing((v) => !v)}>
            Answer
          </Button>
        )}
        {unsure && (
          <Button variant="outline" size="sm" aria-expanded={choosing} onClick={() => setChoosing((v) => !v)}>
            Which is this?
          </Button>
        )}
        {need.reason === "confirm_sensitive" && !!appUrl() && (
          <Button variant="outline" size="sm" onClick={() => chrome.tabs.create({ url: profileUrl(appUrl(), need.key) })}>
            Open profile
          </Button>
        )}
        {letter && (
          <Button variant="outline" size="sm" onClick={onLetter}>
            Write one
          </Button>
        )}
        {need.reason === "add_entries" && onFill && (
          <Button variant="outline" size="sm" onClick={onFill}>
            {again}
          </Button>
        )}
        {addable && (
          <Button variant="outline" size="sm" aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
            Add to profile
          </Button>
        )}
      </div>
      {picksJob && onFill && !jobAsked && (
        <div className="pt-1.5">
          <JobPick action="Fill my jobs here" onDone={() => onFill()} />
        </div>
      )}
      {/* 091 FR-601: one job question at a time. The card above asks it; this row points there. */}
      {picksJob && jobAsked && (
        <p className="pt-1.5 text-xs text-muted-foreground" data-testid="need-pick-above">
          Pick the job above.{" "}
          <button type="button" className="cursor-pointer text-primary underline underline-offset-2" onClick={() => document.querySelector('[data-testid="work-choice"]')?.scrollIntoView({ block: "center", behavior: "smooth" })}>
            Show me
          </button>
        </p>
      )}
      {adding && (
        <>
          <Editor
            label={`${PROFILE_LABELS[need.key!] || need.label} for your profile`}
            options={BOOL_PROFILE.has(need.key!) ? ["Yes", "No"] : need.kind === "select" || need.kind === "radio" ? need.options : []}
            initial=""
            saveLabel="Save"
            onCancel={() => setAdding(false)}
            onSave={async (v) => {
              setAddError("");
              const r = await send({ type: "addToProfile", tabId: tab.id, frameId: need.frameId, id: need.id, key: need.key, value: v });
              if (!r?.ok) {
                setAddError(r?.reason === "update" ? UPDATE_TO_FILL : r?.error || "Couldn't save it. Try again.");
                return true; // the message below says what to do
              }
              setAdding(false);
              return true;
            }}
          />
          <Muted className="pt-1">Saved to your profile and filled in here. Every next application has it too.</Muted>
          {addError && <p className="text-xs text-destructive">{addError}</p>}
        </>
      )}
      {drafting && <EssayDraft need={need} tabId={tab.id!} />}
      {asking && <UseAi need={need} tabId={tab.id!} />}
      {unsure && choosing && tab.id != null && <WhichIsThis need={need} tabId={tab.id} onDone={() => setChoosing(false)} />}
      <AnswerOnceCard need={need} tabId={tab.id} />
      <MapCard need={need} tabId={tab.id} />
      {tap && <ChoicePicker options={choices} label={need.label} onPick={answer} />}
      {editing && !tap && (
        <Editor
          label={`Answer for ${need.label}`}
          options={[]}
          initial=""
          onCancel={() => setEditing(false)}
          onSave={async (v) => {
            const ok = await answer(v);
            if (ok === true) setEditing(false);
            return ok;
          }}
        />
      )}
      {(tap || editing) && (
        <label className="flex cursor-pointer items-center justify-between gap-3 pt-1.5 text-xs">
          <span>Save for next time</span>
          <Switch checked={keep} label="Save for next time" onCheckedChange={setKeep} />
        </label>
      )}
    </li>
  );
}

/** An unsure AI answer: shown, never filled until the user taps Use. */
function SuggestionRow({ suggestion }: { suggestion: FillSuggestion }) {
  const act = useAction();
  const [busy, setBusy] = React.useState(false);
  return (
    <li className="flex items-center gap-2 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <ClampText text={suggestion.label} className="text-xs text-muted-foreground" />
        <ClampText text={`Suggested: ${suggestion.value}`} className="font-medium" />
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Show ${suggestion.label} on the page`}
        title="Show on the page"
        onClick={() => act(suggestion.frameId, "show", suggestion.id)}
      >
        <LocateFixed />
      </Button>
      <Button
        variant="outline"
        size="sm"
        busy={busy}
        aria-label={`Use the suggestion for ${suggestion.label}`}
        onClick={async () => {
          setBusy(true);
          await act(suggestion.frameId, "use", suggestion.id);
          setBusy(false);
        }}
      >
        Use
      </Button>
    </li>
  );
}

const show = (v: string | number | boolean) => (v === true ? "Yes" : v === false ? "No" : String(v));

/**
 * A profile answer typed on a page that differs from the profile's: one tap
 * to keep it (a typo never spreads). Answers to questions need no tap: they
 * are kept by themselves as the user moves on (071 C-2).
 */
function Learned() {
  const { tab, fill } = usePanel();
  const { profile } = fill.pending;
  // The career profile's changed answers (084 D49) wait for the same tap, by field key.
  const career = fill.pending.fields || {};
  const careerKeys = Object.keys(career);
  const profileKeys = Object.keys(profile);
  const [keepP, setKeepP] = React.useState<Record<string, boolean>>({});
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState("");
  // (091 climb 2) "Saved to your profile" is said about the page it was saved
  // on: another page (the next site's "Ready to fill") never still shows it.
  React.useEffect(() => setNote(""), [tab.url]);
  if (!tab.id || (!profileKeys.length && !careerKeys.length && !note)) return null;
  // Only first answers (nothing in the profile yet, 090 FR-108): "Save for next time?".
  const firstOnly = !profileKeys.length && careerKeys.length > 0 && careerKeys.every((k) => career[k].first);
  const rows = [
    ...profileKeys.map((k) => ({ id: k, label: PROFILE_LABELS[k] || k, value: profile[k], asked: "" })),
    // The page's own question under the field's name (085-E round 3): "Security clearance" alone hid an "eligible to obtain" Yes.
    ...careerKeys.map((k) => ({ id: `field:${k}`, label: career[k].label || k, value: career[k].value, asked: career[k].asked || "" })),
  ];

  async function saveProfile() {
    const fields = Object.fromEntries(profileKeys.filter((k) => keepP[k] !== false).map((k) => [k, profile[k]]));
    setBusy(true);
    const r = await send({ type: "savePendingProfile", tabId: tab.id, fields, career: careerKeys.filter((k) => keepP[`field:${k}`] !== false) });
    setBusy(false);
    setNote(r?.ok ? "Saved to your profile. Every application uses it now." : "Couldn't save your profile. Try again.");
  }

  return (
    <>
      {note && <Alert tone="success">{note}</Alert>}
      {rows.length > 0 && (
        <Card className="flex flex-col gap-2.5">
          <SectionTitle className="text-sm">{firstOnly ? "Save for next time?" : "Update your profile?"}</SectionTitle>
          <Muted>{firstOnly ? "Saved, it fills by itself on every site. AI never sees it." : "You typed these; your profile doesn't have them yet (or has them differently)."}</Muted>
          <ul className="flex flex-col gap-1.5">
            {rows.map((row) => (
              <li key={row.id}>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--primary)]"
                    checked={keepP[row.id] !== false}
                    onChange={(e) => setKeepP((m) => ({ ...m, [row.id]: e.target.checked }))}
                  />
                  <span className="text-muted-foreground">{row.label}</span>
                  <b className="min-w-0 break-words font-medium">{show(row.value)}</b>
                </label>
                {row.asked && <p className="ml-6 break-words text-xs text-muted-foreground">Asked: “{row.asked}”</p>}
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button onClick={saveProfile} busy={busy} className="flex-1">
              {firstOnly ? "Save for next time" : "Save to my profile"}
            </Button>
            <Button variant="ghost" onClick={() => send({ type: "dismissPending", tabId: tab.id, kind: "profile" })}>
              Not now
            </Button>
          </div>
        </Card>
      )}
    </>
  );
}
