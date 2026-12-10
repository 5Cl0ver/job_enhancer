/**
 * "Wrong?" on an email update (spec 068): the one way to say the app got an
 * email wrong, from every list. Two choices, each said in plain words before
 * it is pressed:
 *
 *   • It's about a different job: it goes on the job you pick.
 *   • Ignore it: it's not about my jobs, or the app read it wrong.
 *
 * Pressing one hides the email at once everywhere and shows one toast with
 * Undo and Show me. Nothing goes to the server until that toast closes
 * without Undo. The server calls each choice makes depend on the email's
 * status; they live here, in one place, for every row.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ApiError, api, getAccessToken, sendOnExit } from "@/lib/api";
import { NEEDS_YOU_KEY } from "@/hooks/useAssistant";
import { setEmailHidden, type DetectedEvent } from "@/hooks/useEmailAccount";
import { usePipelineStages } from "@/hooks/useTracker";
import { jobName } from "@/lib/inboxSections";
import type { PipelineStage } from "@/types/api";

/** How long the toast waits for Undo before the choice is sent. */
export const WRONG_MS = 10_000;

/** The words of a toast's link to what just happened. */
export const SHOW_ME = "Show me →";

/** Where an ignored email goes: All updates, on its Done tab. */
export const DONE_PATH = "/email-updates?view=all&state=done";

/** Where an email sent back to be placed again shows: Needs you. */
export const NEEDS_PATH = "/email-updates";

/** A saved job the email can go on instead. */
export interface WrongJob {
  savedJobId: string;
  listingId: string;
  title: string;
  company: string;
  /** Its stage now, by id (to tell whether the email moves it forward). */
  stageId: string | null;
}

/** ignore: not about my jobs, or read wrong · job: a different saved job ·
 * unsaved: a job I haven't saved (back to Needs you, to add it). */
export type WrongChoice = { kind: "ignore" } | { kind: "job"; job: WrongJob } | { kind: "unsaved" };

type Stages = Pick<PipelineStage, "id" | "name" | "sort_order">[];

/** The app (or you) picked its job by the company: it can be undone as a link. */
export const placedBy = (ev: Pick<DetectedEvent, "match_evidence">): boolean =>
  ev.match_evidence === "likely_job" || ev.match_evidence === "user_link";

const movedIt = (ev: Pick<DetectedEvent, "status">): boolean =>
  ev.status === "applied" || ev.status === "auto_applied";

/** A placement the server can take back (/unlink): it's then never put on
 * that job again, nor are later emails from the same sender. */
export const canUnlink = (ev: Pick<DetectedEvent, "match_evidence" | "status">): boolean =>
  placedBy(ev) && ["applied", "auto_applied", "pending", "hidden"].includes(ev.status);

/** Statuses that never moved a job: "put-on" fixes where they sit. */
const PUT_ON = ["noted", "contact", "hidden", "skipped", "dismissed"];

type Post = (path: string, body: object) => Promise<DetectedEvent | null | undefined>;

const isConflict = (e: unknown) => e instanceof ApiError && e.status === 409;

/** Send a choice, step by step, by the email's status. */
export async function sendWrong(post: Post, ev: DetectedEvent, choice: WrongChoice, stages: Stages = []): Promise<void> {
  const at = (step: string) => `/v1/email/events/${ev.id}/${step}`;
  const moved = movedIt(ev);

  if (choice.kind === "unsaved") {
    // Back to Needs you as an unsaved update; one that's already there stays.
    if (canUnlink(ev)) await post(at("unlink"), {});
    return;
  }

  if (choice.kind === "ignore") {
    if (canUnlink(ev)) {
      // Unlink first, so later emails from this sender don't land there.
      await post(at("unlink"), {});
      await post(at("dismiss"), {});
    } else if (moved) {
      const back = await post(at("undo"), {});
      // An update you approved comes back to decide again: set it aside too.
      if (back && (back.status === "pending" || back.status === "needs_review")) await post(at("dismiss"), {});
    } else if (PUT_ON.includes(ev.status)) {
      await post(at("put-on"), { saved_job_id: null });
    } else {
      // pending, needs_review, unsaved
      await post(at("dismiss"), {});
    }
    return;
  }

  const body = { saved_job_id: choice.job.savedJobId };
  // Kept on the job as a note: its stage doesn't change.
  const asNote = async () => {
    await post(at("dismiss"), {});
    await post(at("put-on"), body);
  };
  if (ev.status === "needs_review") {
    // A job at or past the email's stage: the server won't resolve onto it.
    if (!wrongMovesTo(ev, choice.job, stages)) return asNote();
    try {
      await post(at("resolve"), body);
    } catch (e) {
      if (!isConflict(e)) throw e;
      return asNote();
    }
    try {
      await post(at("apply"), {});
    } catch (e) {
      if (!isConflict(e)) throw e;
      await asNote();
    }
  } else if (ev.status === "unsaved") {
    await post(at("link"), body);
  } else if (canUnlink(ev) && ev.status !== "hidden") {
    await post(at("unlink"), {});
    await post(at("link"), body);
  } else if (moved || ev.status === "pending") {
    // Strong evidence for its job: undo what it did, then put it on the
    // right job as a note (its stage doesn't change).
    if (moved) await post(at("undo"), {});
    await asNote();
  } else {
    await post(at("put-on"), body);
  }
}

/** The first call a choice makes, worked out by sendWrong itself (the call
 * runs before its first await): what a closing tab sends as keepalive. */
export function firstCall(ev: DetectedEvent, choice: WrongChoice, stages: Stages = []): { path: string; body: object } | null {
  let first: { path: string; body: object } | null = null;
  const stop = new Error("first call only");
  void sendWrong(
    (path, body) => {
      first ??= { path, body };
      return Promise.reject(stop);
    },
    ev,
    choice,
    stages,
  ).catch(() => {});
  return first;
}

/** Whether going on `job` moves that job forward (and to which stage). Only
 * a link or an answer moves a job, and only forward. */
export function wrongMovesTo(
  ev: DetectedEvent,
  job: WrongJob,
  stages: Stages,
): string | null {
  const links =
    ev.status === "needs_review" ||
    ev.status === "unsaved" ||
    (canUnlink(ev) && ev.status !== "hidden");
  if (!links || !ev.target_stage) return null;
  const target = stages.find((s) => s.name === ev.target_stage);
  if (!target) return null;
  const now = stages.find((s) => s.id === job.stageId);
  return !now || target.sort_order > now.sort_order ? target.name : null;
}

/** What the email's own job does: goes back, stays, or there is none. */
function ownJob(ev: DetectedEvent): { line: string; done: string } | null {
  if (!ev.saved_job_id) return null;
  const name = jobName(ev);
  // It moved the job, and the job is still where it put it: it goes back.
  if (movedIt(ev) && (!ev.current_stage || !ev.target_stage || ev.current_stage === ev.target_stage)) {
    const back = ev.previous_stage ? `goes back to ${ev.previous_stage}` : "goes back where it was";
    return { line: `${name} ${back}`, done: `${name} ${back}` };
  }
  const stays = ev.current_stage ? `${name} stays in ${ev.current_stage}` : `${name} doesn't move`;
  return movedIt(ev) ? { line: stays, done: stays } : { line: "No job moves", done: stays };
}

export interface WrongWords {
  /** Said under the choice before it is pressed. */
  lines: string[];
  /** The toast after it. */
  toast: string;
  /** Where Show me goes. */
  show: string;
}

/** The plain words for a choice: before (lines) and after (toast). */
export function wrongWords(ev: DetectedEvent, choice: WrongChoice, stages: Stages): WrongWords {
  const own = ownJob(ev);
  if (choice.kind === "unsaved") {
    const back = own && movedIt(ev) ? ` ${own.done}.` : "";
    return {
      lines: [`It comes back under Needs you, where you can add it as a new job.${back}`],
      toast: `Taken off ${jobName(ev)}. It's under Inbox › Needs you, where you can add it as a new job.${back}`,
      show: NEEDS_PATH,
    };
  }
  if (choice.kind === "ignore") {
    const line = own ? own.line : "No job moves";
    const done = own ? own.done : "No job moved";
    return {
      lines: [`${line}.`, "It goes to Inbox › All updates › Done."],
      toast: `Ignored. ${done}. It's in Inbox › All updates › Done.`,
      show: DONE_PATH,
    };
  }
  const { job } = choice;
  const named = `${job.title} at ${job.company}`;
  const to = wrongMovesTo(ev, job, stages);
  const stage = to ?? stages.find((s) => s.id === job.stageId)?.name ?? null;
  // The job it was on goes back, when it had moved it.
  const back = own && movedIt(ev) && ev.saved_job_id !== job.savedJobId ? ` ${own.done}.` : "";
  return {
    lines: [`It goes on ${named}. ${to ? `That job moves to ${to}` : "Its stage doesn't change"}.${back}`],
    toast: `Put on ${named}${stage ? `, now in ${stage}` : ""}.${back}`,
    show: `/jobs/${job.listingId}`,
  };
}

/** Choices whose toast is still up: sent as keepalive if the tab goes
 * away first (a phone switching apps, a closed tab), so none is lost. */
interface Unsent {
  first: { path: string; body: object } | null;
  token: string | null;
  /** Marks it sent, so the toast closing later doesn't send it again. */
  claim: () => boolean;
  /** After a keepalive send: read the lists again and stop hiding it (the
   * page may come back, e.g. a phone switching apps and back). */
  after: () => void;
}
const unsent = new Map<string, Unsent>();
let listening = false;

/** The tab is going away: send the first call of each waiting choice now. */
export function flushUnsent() {
  for (const [id, u] of [...unsent]) {
    unsent.delete(id);
    if (u.first && u.claim()) {
      sendOnExit(u.first.path, "POST", u.token, u.first.body);
      u.after();
    }
  }
}

function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("pagehide", flushUnsent);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushUnsent();
  });
}

/** Every list that shows emails, read again once a choice is sent. */
const REFRESH = [
  ["email-events"],
  ["email-new"],
  ["email-unseen"],
  ["email-looked-at"],
  ["job-emails"],
  ["saved-jobs"],
  ["tracker"],
  ["link-options"],
  NEEDS_YOU_KEY,
  ["notify-today"],
];

/** A toast that says what happened, with Undo and Show me (068). */
export function useDoneToast() {
  const navigate = useNavigate();
  return ({ text, undo, show }: { text: string; undo?: () => void; show?: string }) =>
    toast.success(text, {
      duration: WRONG_MS,
      action: undo ? { label: "Undo", onClick: undo } : undefined,
      cancel: show ? { label: SHOW_ME, onClick: () => navigate(show) } : undefined,
    });
}

/** "Wrong?": the words for each choice, and making one. */
export function useWrongEmail() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: stages = [] } = usePipelineStages();

  const words = (ev: DetectedEvent, choice: WrongChoice) => wrongWords(ev, choice, stages);

  const choose = (ev: DetectedEvent, choice: WrongChoice) => {
    const said = words(ev, choice);
    setEmailHidden(qc, ev.id, true);
    let done = false;
    const claim = () => {
      if (done) return false;
      done = true;
      unsent.delete(ev.id);
      return true;
    };
    const refresh = () => Promise.all(REFRESH.map((queryKey) => qc.invalidateQueries({ queryKey })));
    const waiting: Unsent = {
      first: firstCall(ev, choice, stages),
      token: null,
      claim,
      after: () => window.setTimeout(() => void refresh().finally(() => setEmailHidden(qc, ev.id, false)), 2_000),
    };
    unsent.set(ev.id, waiting);
    listen();
    // Read now: a closing tab has no time to wait for it.
    void Promise.resolve()
      .then(() => getAccessToken())
      .then((t) => {
        waiting.token = t;
      })
      .catch(() => {});
    // The toast decides: it closes without Undo (by itself, by its ×, by a
    // swipe, or by Show me), and only then is the choice sent. A paused
    // toast (hovered) never sends it early; a tab going away sends its first
    // call as keepalive (flushUnsent).
    const send = () => {
      if (!claim()) return;
      void sendWrong((path, body) => api.post<DetectedEvent>(path, body), ev, choice, stages)
        // Once the lists know, it no longer needs hiding.
        .then(() => refresh().finally(() => setEmailHidden(qc, ev.id, false)))
        .catch((e: unknown) => {
          setEmailHidden(qc, ev.id, false);
          void refresh();
          toast.error(e instanceof ApiError && e.message ? e.message : "That didn't work. Try again.");
        });
    };
    toast.success(said.toast, {
      duration: WRONG_MS,
      onAutoClose: send,
      onDismiss: send,
      action: {
        label: "Undo",
        onClick: () => {
          claim();
          setEmailHidden(qc, ev.id, false);
        },
      },
      // sonner's own buttons close the toast without onDismiss: Show me
      // sends it itself (it means "yes, go and look").
      cancel: {
        label: SHOW_ME,
        onClick: () => {
          send();
          navigate(said.show);
        },
      },
    });
  };

  return { words, choose };
}
