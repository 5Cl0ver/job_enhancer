// The panel's shared state: who's signed in, the saved jobs (a cheap change
// check, never a full-list poll — src/savedSync.js) and the tab beside us.
import * as React from "react";
import { createSavedSync, MIN_INTERVAL_MS } from "../../../src/savedSync.js";

// A tab switch or page load checks the saved jobs at most this often (spec 053).
const SWITCH_CHECK_MS = 5_000;
import { detectContext, type PageContext, type SavedJob } from "./context";
import { appUrl, send, targetTab } from "./chrome";
import { useClaudeUrlState } from "./claudeUrl";
import { CHECK_EVERY_MS } from "./update";
import { resetAnswered } from "./justAnswered";

// `latest`: the newest Job Catcher release, when this one is older (spec 019).
// `version`: this Job Catcher's own version (the update card says both).
// `isOwner`: the app's owner, who gets "Report a problem here" (spec 032).
// `mustUpdate`: this Job Catcher is older than the app still lets fill (spec 060).
// `otherAccount`: signed in to another account than the app in this browser (069 C).
type Auth = { state: "loading" | "in" | "out"; email: string; latest?: string | null; version?: string; isOwner?: boolean; mustUpdate?: boolean; otherAccount?: boolean };

/** One field autofill filled, in one frame of the tab (session.js report). */
export interface FillEntry {
  id: string;
  frameId: number;
  label: string;
  kind: string;
  source: "profile" | "learned" | "ai" | "history";
  value: string;
  options: string[];
  can_undo: boolean;
  /** A Workday list the page requires: it can't go back to "Select One" (080 A2). */
  locked?: boolean;
  fixed?: boolean;
  /** Its box left the page while the step stayed (a section saved with Dayforce's Update, spec 041). */
  saved?: boolean;
  /** An old saved answer the profile overrode (0.55.1): offered to forget. */
  stale?: { key: string; answer: string };
  /** A place typed where no suggestion matched it (0.55.1): check it. */
  unsure?: boolean;
  /** Why to check it, when it isn't an unmatched place (spec 057: the profile's usual "How did you hear"). */
  check_note?: string;
  /** Read again once the page settled (spec 060): the site changed it, or flags it as not valid. Never "Filled". */
  verify?: "changed" | "invalid";
  /** Where the answer came from, when the fill says (086: "ai_draft", "ai_draft_edited", "your_answer"…). */
  origin?: { kind: string; site?: string; answered_at?: string; detail?: string };
}
/** A field left for the user, and why. */
export interface FillNeed {
  id: string;
  frameId: number;
  label: string;
  kind: string;
  reason: string;
  options: string[];
  /** An essay answer saved before, offered with "Use saved answer" (spec 018). */
  saved?: string;
  /** Required by the page: listed first (spec 044). */
  required?: boolean;
  /** The profile answer a "Not in your profile yet" box wants (Add to profile, spec 034). */
  key?: string;
  /** Why it was left, in a few words ("This job pays $28–$38 an hour…", spec 052). */
  note?: string;
  /** A self-identification box: answered on the page, never from the panel's list (spec 060). */
  only_you?: boolean;
  /** Quick cards (spec 060 B). A personal question: never sent for an AI suggestion. Not said (an older page reader): never sent either. */
  personal?: boolean;
  /** A personal question with choices: the user's own tap on its card answers it and is kept as theirs. */
  own_ok?: boolean;
  /** An earlier answer said beside the box, never offered to use (080 B3: another job's "How did you hear"). */
  earlier?: string;
  /** The user's own earlier answer, shown on the card: to this question ("kept": no choice here matched it) or to a similar one ("near"). */
  hint?: { how: "kept" | "near"; answer: string; question?: string; /** A near wording that says the same words, filler aside. */ same?: boolean };
  /** 071 C: the one sealed AI pass's reading of this box (never a personal question). Absent: no AI (off, or not asked). */
  ai?: CardAi;
  /** 071 C: "ai_guess" — the AI filled it, check it; "ai_disagrees" — the rules filled it and the AI read it differently. 084: `true` on a `check_match` (filled, to check). */
  flag?: "ai_guess" | "ai_disagrees" | true;
  /** 084 "Which is this?": an `unsure_match` row's fields to pick from (the matcher's and the runner-up). */
  choices?: { field_key: string; label: string }[];
  /** What the box holds now (a flagged row): "Keep" keeps it as the user's own answer. */
  value?: string;
  /** What the card's typing box starts with (074 A2: a date with only the résumé's year, "MM/2023"). */
  prefill?: string;
  /** A box's own character limit (086 B "Write it for me", 087 "Use AI"). */
  max?: number;
  /** In a past job's or a school's block of the page (087 US9, the résumé help), and which one. */
  section?: "job" | "education";
  block?: number;
}
/**
 * The AI's reading of a box (071 C): `pick` is one of the page's own
 * choices (mapped back by the background from its own list, never the AI's
 * words), or null; `text` for a box to type in. `sure` only with `evidence`
 * quoted word for word from the résumé, the posting or the profile answer it was sent.
 */
export interface CardAi {
  pick: string | null;
  text?: string;
  sure: boolean;
  evidence: string;
  basis: "resume" | "posting" | "profile";
}
/** A box that already held the right answer (Chrome's own autofill): "Already filled". */
export interface FillAlready {
  id: string;
  frameId: number;
  label: string;
  kind: string;
  value: string;
}
/** A box the page filled with something else than the profile (spec 044): "check this". */
export interface FillCheck {
  id: string;
  frameId: number;
  label: string;
  kind: string;
  /** What the page holds. */
  value: string;
  /** What the profile says. */
  want: string;
  /** A place box (location, city): "Use my profile's place" (0.55.1). */
  place?: boolean;
  /** A row of a review page (spec 056): changed with the page's own Edit, never by Job Catcher. */
  readonly?: boolean;
  /** Nothing in the profile for it (an old draft's phone extension, spec 056): why it's listed; no "Use mine". */
  note?: string;
  /** Required by the page and still empty after a fill (069 C): "Required, still empty". */
  required?: boolean;
}
/** A Submit just tracked on this tab (spec 034): saved now (`created`) or moved. */
export interface Tracked {
  created: boolean;
  title: string;
  at: number;
}
/** What the site said after the user's Submit (spec 052), when nothing was marked. */
export type SubmitState = { kind: "error"; error: string; at: number } | { kind: "sent"; words: string; at: number };
/** An answer saved automatically on this tab (spec 018), shown with Edit / Undo. */
export interface SavedAnswer {
  question_key: string;
  question_text: string;
  answer: string;
  scope: "all" | "site" | "essay" | "profile";
  site?: string;
  at: number;
}
/** An unsure AI answer, offered with "Use". */
export interface FillSuggestion {
  id: string;
  frameId: number;
  label: string;
  value: string;
}
/** What the user typed that could be remembered (saved only on their press). */
/** Profile answers typed on a page that wait for one tap (answers to questions are kept by themselves, 071 C-2). */
export interface Pending {
  profile: Record<string, string | number | boolean>;
  /** The career profile's changed answers (084 D49), by field key: its label and the answer typed. */
  fields?: Record<string, { label: string; value: string | number | boolean; asked?: string; first?: boolean }>;
}
/** What a press is doing, or did (background/fillPresence.js). */
export interface FillStatus {
  phase: "filling" | "done" | "problem";
  done?: number;
  total?: number;
  note?: string;
  filled?: number;
  need?: number;
  /** fields the frames could see (0: blind, even after reading again) */
  seen?: number;
  /** boxes that already held the right answer */
  already?: number;
  /** "update": this Job Catcher is too old to fill (spec 060). */
  problem?: "signed_out" | "asleep" | "refresh" | "slow" | "update";
  /** Super autofill filled this step by itself, not a press (080 B4). */
  auto?: boolean;
  /** A page of résumé sections (Workday's My Experience, 081 A). */
  sections?: boolean;
  /** The résumé and letter wait for the user's pick of the job (spec 053). */
  held?: boolean;
  /** Filled while signed out, from what this browser kept (081 B). */
  signedOut?: boolean;
  /** A review page was checked against the profile (spec 056); `checks`: answers that differ. */
  review?: boolean;
  checks?: number;
  /** Keep going (spec 085 B2) stopped here, and why; `steps`: Next presses in this run. */
  going?: { stopped: GoingStop; steps: number };
  /** One page at a time (085): the Next page button (`ready`), why not, or the review page; `frameId`: the frame it presses in. */
  next?: NextPage;
  at: number;
}
/** One page at a time (085, autofill/keepGoing.js nextPageState): what the panel shows under the fill. */
export interface NextPage {
  ready?: boolean;
  why?: GoingStop;
  /** How many boxes need the user first. */
  need?: number;
  review?: boolean;
  frameId?: number;
}
/** Why Keep going stopped (autofill/keepGoing.js decideAfterFill). */
export type GoingStop = "user_busy" | "needs_you" | "review" | "error" | "no_change" | "sign_in" | "limit" | "unsure";
/** Does the tab have a form (any frame), and the latest status. null: not known yet. */
export interface Presence {
  form: boolean;
  app: boolean;
  /** An applicant system's Create Account page (spec 034): email only. */
  signup?: boolean;
  /** A "Review your application" page (spec 056): a press checks it, nothing is filled. */
  review?: boolean;
  fields: number;
  status: FillStatus | null;
}
/** "Point at a box" (spec 017): pointing, or the box clicked (never its value). */
export interface Pick {
  state: "pointing" | "picked";
  at: number;
  frameId?: number;
  site?: string;
  refused?: string;
  field?: { id: string; label: string; kind: string; options: string[] };
  /** What the box holds now (inspect, spec 018) — the user's own panel only. */
  value?: string;
  /** What Job Catcher would put there, and why. */
  known?: { source: "profile" | "learned" | "taught" | "none"; key: string; value?: string } | null;
  /** The box held something: saved for this box on this site (Undo). */
  // Saved by clicking a box that held an answer: for that question on every
  // site (key), or for this box on this site (id). Spec 020.
  autoSaved?: { id?: string; key?: string; answer: string; scope?: "all" | "site" | "essay" };
  // Where a correction to this box is remembered; null = this site only.
  learn?: { scope: "all" | "site"; key: string; question_text: string } | null;
  /** The box already holds what Job Catcher would put there. */
  alreadySaved?: boolean;
}
/** The box the user clicked or tabbed into (spec 057 J3): the panel's "This box" card. */
export interface Focus {
  at: number;
  frameId: number;
  site: string;
  /** `key`: the profile field it asks for, when it is one (names a box with no question, 074). */
  field: { id: string; label: string; kind: string; options: string[]; key?: string };
  /** Why Job Catcher never fills it (a password, self-ID, an agreement…); its value is never sent. */
  refused: string;
  /** What the box holds now (the user's own panel only). */
  value: string;
  /** What Job Catcher would put there ("" = nothing yet), and from where. */
  answer: string;
  source: "profile" | "learned" | "taught" | "history" | "ai" | "none";
  /** A similar question's answer: offered, never filled by itself. */
  unsure: boolean;
  /** Where "Remember everywhere" keeps it; null = not a question kept for every site. */
  learn: { scope: "all"; key: string; question_text: string } | null;
  /** A press on the card went in ("filled") and was kept ("remembered"). */
  done?: "filled" | "remembered";
}
export type Fill = {
  entries: FillEntry[];
  needYou: FillNeed[];
  suggestions: FillSuggestion[];
  frameIds: number[];
  pending: Pending;
  keep: boolean;
  presence: Presence | null;
  pick: Pick | null;
  /** The box the user is in on the page (spec 057 J3). */
  focus: Focus | null;
  saved: SavedAnswer[];
  already: FillAlready[];
  check: FillCheck[];
  tracked: Tracked | null;
  submitState: SubmitState | null;
};
const NO_FILL: Fill = { entries: [], needYou: [], suggestions: [], frameIds: [], pending: { profile: {}, fields: {} }, keep: false, presence: null, pick: null, focus: null, saved: [], already: [], check: [], tracked: null, submitState: null };
type Saved = { jobs: SavedJob[]; loaded: boolean; error: string | null };
/** `loads`: how many times the page beside the panel loaded (a reload too, 074): what belongs to one load starts fresh on the next. */
type Tab = { id: number | null; url: string; title: string; ctx: PageContext; loads: number };

interface Panel {
  auth: Auth;
  refreshAuth: () => Promise<void>;
  signedOut: () => void;
  saved: Saved;
  reloadSaved: () => Promise<unknown>;
  tab: Tab;
  refreshTab: () => Promise<void>;
  claudeUrl: string;
  setClaudeUrl: (v: string) => void;
  /** What autofill did on the tab beside the panel, every frame merged. */
  fill: Fill;
}

const PanelContext = React.createContext<Panel | null>(null);

/** The panel's state where there is one (a view also shown on its own, as the Review is in its tests): null outside the provider. */
export function usePanelMaybe(): Panel | null {
  return React.useContext(PanelContext);
}

export function usePanel(): Panel {
  const p = React.useContext(PanelContext);
  if (!p) throw new Error("usePanel outside PanelProvider");
  return p;
}

/** Page loads per tab (074): a tab switched away from and back keeps its count, so last load's answers never come back. */
const loadsByTab = new Map<number, number>();

const NO_TAB: Tab = { id: null, url: "", title: "", ctx: { kind: "none" }, loads: 0 };

export function PanelProvider({ children }: { children: React.ReactNode }) {
  const [auth, setAuth] = React.useState<Auth>({ state: "loading", email: "" });
  const [saved, setSaved] = React.useState<Saved>({ jobs: [], loaded: false, error: null });
  const [tab, setTab] = React.useState<Tab>(NO_TAB);
  const [claudeUrl, setClaudeUrl] = useClaudeUrlState(auth.state === "in");
  const emailRef = React.useRef("");
  const [fill, setFill] = React.useState<Fill>(NO_FILL);
  const tabId = tab.id;

  const fillFor = React.useRef<number | null>(null);
  const loadFill = React.useCallback(async (id: number | null) => {
    fillFor.current = id;
    if (id == null) return setFill(NO_FILL);
    const res = await send({ type: "getFillSession", tabId: id });
    if (fillFor.current !== id) return; // the panel moved to another tab
    const frames = (res?.frames || {}) as Record<
      string,
      {
        entries?: Omit<FillEntry, "frameId">[];
        need_you?: Omit<FillNeed, "frameId">[];
        suggestions?: Omit<FillSuggestion, "frameId">[];
        already?: Omit<FillAlready, "frameId">[];
        check?: Omit<FillCheck, "frameId">[];
      }
    >;
    const entries: FillEntry[] = [];
    const needYou: FillNeed[] = [];
    const suggestions: FillSuggestion[] = [];
    const already: FillAlready[] = [];
    const check: FillCheck[] = [];
    for (const [fid, f] of Object.entries(frames)) {
      const frameId = Number(fid);
      for (const e of f.entries || []) entries.push({ ...e, frameId });
      for (const n of f.need_you || []) needYou.push({ ...n, frameId });
      for (const g of f.suggestions || []) suggestions.push({ ...g, frameId });
      for (const a of f.already || []) already.push({ ...a, frameId });
      for (const c of f.check || []) check.push({ ...c, frameId });
    }
    setFill({
      entries,
      needYou,
      suggestions,
      frameIds: Object.keys(frames).map(Number),
      pending: { profile: ((res?.pending as Pending | undefined)?.profile) || {}, fields: ((res?.pending as Pending | undefined)?.fields) || {} },
      keep: !!res?.keep,
      presence: (res?.presence as Presence) || { form: false, app: false, fields: 0, status: null },
      pick: (res?.pick as Pick) || null,
      focus: (res?.focus as Focus) || null,
      saved: (res?.saved as SavedAnswer[]) || [],
      already,
      check,
      tracked: (res?.tracked as Tracked) || null,
      submitState: (res?.submitState as SubmitState) || null,
    });
  }, []);

  // The tab changed, or one of its frames filled / fixed / undid something.
  React.useEffect(() => {
    setFill(NO_FILL); // "looking at this page" until it answers
    // Ask the tab's frames to report their forms again (a page loaded before
    // the panel opened, or before the extension was updated), then read —
    // never a flash of "no form" on a page that has one.
    if (tabId != null) send({ type: "probeTab", tabId });
    const first = setTimeout(() => loadFill(tabId), tabId != null ? 400 : 0);
    const onMessage = (msg: { type?: string; tabId?: number }) => {
      if (msg?.type === "sessionChanged" && msg.tabId === tabId) loadFill(tabId);
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => {
      clearTimeout(first);
      chrome.runtime.onMessage.removeListener(onMessage);
    };
  }, [tabId, loadFill]);

  const signedOut = React.useCallback(() => {
    emailRef.current = "";
    // Never another account's Undo (074).
    resetAnswered();
    setAuth({ state: "out", email: "" });
    setSaved({ jobs: [], loaded: false, error: null });
  }, []);

  const sync = React.useMemo(
    () =>
      createSavedSync({
        fetchSummary: async (version: string | null) => {
          const res = await send({ type: "listSaved", version });
          if (!res) return { signedIn: true, error: "The extension's background didn't answer." };
          if (res.ok === false && res.error) return { signedIn: true, error: res.error };
          return res;
        },
        onJobs: (jobs: object[]) => setSaved({ jobs: jobs as SavedJob[], loaded: true, error: null }),
        onError: (error: string | null) => setSaved((s) => ({ ...s, error })),
        onSignedOut: signedOut,
        isActive: () => document.visibilityState === "visible" && document.hasFocus(),
      }),
    [signedOut],
  );

  const reloadSaved = React.useCallback(() => sync.check({ force: true }), [sync]);

  const refreshAuth = React.useCallback(async () => {
    const res = await send({ type: "authStatus" });
    if (res?.signedIn) {
      // Another account: its jobs never show under this one, not even for a
      // moment (spec 041).
      const email = res.email || "";
      if (email !== emailRef.current) {
        setSaved({ jobs: [], loaded: false, error: null });
        // Another account: the last one's answers and their Undo go (074).
        if (emailRef.current) resetAnswered();
      }
      emailRef.current = email;
      setAuth({
        state: "in",
        email: res.email || "",
        latest: res.updateAvailable ? res.latest : null,
        version: res.version || "",
        isOwner: res.isOwner === true,
        mustUpdate: res.mustUpdate === true,
        otherAccount: res.otherAccount === true,
      });
      sync.reset();
      sync.check({ force: true });
    } else {
      signedOut();
      // Out of date shows signed out too (spec 060): never unknowingly on an old copy.
      if (res) setAuth({ state: "out", email: "", latest: res.updateAvailable ? res.latest : null, version: res.version || "", mustUpdate: res.mustUpdate === true });
    }
  }, [sync, signedOut]);

  const refreshTab = React.useCallback(async () => {
    const t = await targetTab();
    const url = t?.url || "";
    const title = t?.title || "";
    setTab((prev) =>
      prev.id === (t?.id ?? null) && prev.url === url && prev.title === title
        ? prev
        : { id: t?.id ?? null, url, title, ctx: detectContext(url, appUrl()), loads: t?.id != null ? loadsByTab.get(t.id) || 0 : 0 },
    );
  }, []);

  React.useEffect(() => {
    refreshAuth();
    refreshTab();
    send({ type: "refreshAutofillCopy" });
    // A newer Job Catcher (spec 052): asked when the panel opens, when it's
    // shown again and every few hours it stays open — never only after a
    // reload. The background asks at most every 15 minutes; a new answer
    // comes back as "authChanged", which shows the update row.
    const checkVersion = () => {
      if (document.visibilityState === "visible") send({ type: "checkVersion" });
    };
    checkVersion();
    document.addEventListener("visibilitychange", checkVersion);
    const versionTimer = setInterval(checkVersion, CHECK_EVERY_MS);
    // Saved jobs: a change check on focus / visibility / each minute (skipped
    // unless the panel is visible and focused); saves force one.
    const maybe = () => sync.check();
    document.addEventListener("visibilitychange", maybe);
    window.addEventListener("focus", maybe);
    const minute = setInterval(maybe, MIN_INTERVAL_MS);
    // The tab beside us: switches and page loads (cheap, no API). A switch or
    // a new page also checks the saved jobs (one small change check, at most
    // every few seconds): a résumé or letter attached in the app a moment ago
    // is the one shown here, not the old one (spec 053). The panel beside a
    // page is shown but rarely focused: being shown is enough for this one.
    let switchedAt = 0;
    const switched = () => {
      if (document.visibilityState !== "visible" || Date.now() - switchedAt < SWITCH_CHECK_MS) return;
      switchedAt = Date.now();
      sync.check({ force: true });
    };
    const onActivated = () => {
      refreshTab();
      switched();
    };
    const onUpdated = (id: number, info: chrome.tabs.OnUpdatedInfo) => {
      // The page beside the panel loads again (a reload, the same address too).
      if (info.status === "loading") {
        loadsByTab.set(id, (loadsByTab.get(id) || 0) + 1);
        setTab((prev) => (prev.id === id ? { ...prev, loads: loadsByTab.get(id) || 0 } : prev));
      }
      if (info.status === "complete" || info.title || info.url) refreshTab();
      if (info.status === "complete") switched();
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    const tick = setInterval(refreshTab, 3000);
    // A Save button on a page saved a job: show it.
    const onMessage = (msg: { type?: string }) => {
      if (msg?.type === "jobSaved") sync.check({ force: true });
      // Connected (or signed out) elsewhere: catch up.
      if (msg?.type === "authChanged") refreshAuth();
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => {
      document.removeEventListener("visibilitychange", maybe);
      document.removeEventListener("visibilitychange", checkVersion);
      clearInterval(versionTimer);
      window.removeEventListener("focus", maybe);
      clearInterval(minute);
      clearInterval(tick);
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.runtime.onMessage.removeListener(onMessage);
    };
  }, [refreshAuth, refreshTab, sync]);

  const value = React.useMemo(
    () => ({ auth, refreshAuth, signedOut, saved, reloadSaved, tab, refreshTab, claudeUrl, setClaudeUrl, fill }),
    [auth, refreshAuth, signedOut, saved, reloadSaved, tab, refreshTab, claudeUrl, setClaudeUrl, fill],
  );
  return <PanelContext.Provider value={value}>{children}</PanelContext.Provider>;
}
