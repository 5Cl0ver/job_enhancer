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
import { ApiError, api } from "@/lib/api";
import { NEEDS_YOU_KEY } from "@/hooks/useAssistant";
import { setEmailHidden, type DetectedEvent } from "@/hooks/useEmailAccount";
import { usePipelineStages } from "@/hooks/useTracker";
import { jobName } from "@/lib/inboxSections";
import type { PipelineStage } from "@/types/api";

/** How long the toast waits for Undo before the choice is sent. */
export const WRONG_MS = 10_000;

/** The words of a toast's link to what just happened. */
export const SHOW_ME = "Show me →";

/** Where an ignored email goes. */
export const DONE_PATH = "/email-updates?view=all";

/** A saved job the email can go on instead. */
export interface WrongJob {
  savedJobId: string;
  listingId: string;
  title: string;
  company: string;
  /** Its stage now, by id (to tell whether the email moves it forward). */
  stageId: string | null;
}

export type WrongChoice = { kind: "ignore" } | { kind: "job"; job: WrongJob };

/** The app (or you) picked its job by the company: it can be undone as a link. */
export const placedBy = (ev: Pick<DetectedEvent, "match_evidence">): boolean =>
  ev.match_evidence === "likely_job" || ev.match_evidence === "user_link";

const movedIt = (ev: Pick<DetectedEvent, "status">): boolean =>
  ev.status === "applied" || ev.status === "auto_applied";

/** Statuses that never moved a job: "put-on" fixes where they sit. */
const PUT_ON = ["noted", "contact", "hidden", "skipped", "dismissed"];

type Post = (path: string, body: object) => Promise<DetectedEvent | null | undefined>;

/** Send a choice, step by step, by the email's status. */
export async function sendWrong(post: Post, ev: DetectedEvent, choice: WrongChoice): Promise<void> {
  const at = (step: string) => `/v1/email/events/${ev.id}/${step}`;
  const placed = placedBy(ev);
  const moved = movedIt(ev);

  if (choice.kind === "ignore") {
    if (moved && placed) {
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
  if (ev.status === "needs_review") {
    await post(at("resolve"), body);
    try {
      await post(at("apply"), {});
    } catch (e) {
      // That job is already further on: keep the email on it as a note.
      if (!(e instanceof ApiError) || e.status !== 409) throw e;
      await post(at("dismiss"), {});
      await post(at("put-on"), body);
    }
  } else if (ev.status === "unsaved") {
    await post(at("link"), body);
  } else if (placed && (moved || ev.status === "pending")) {
    await post(at("unlink"), {});
    await post(at("link"), body);
  } else if (moved || ev.status === "pending") {
    // Strong evidence for its job: undo what it did, then put it on the
    // right job as a note (its stage doesn't change).
    if (moved) await post(at("undo"), {});
    await post(at("dismiss"), {});
    await post(at("put-on"), body);
  } else {
    await post(at("put-on"), body);
  }
}

/** Whether going on `job` moves that job forward (and to which stage). Only
 * a link or an answer moves a job, and only forward. */
export function wrongMovesTo(
  ev: DetectedEvent,
  job: WrongJob,
  stages: Pick<PipelineStage, "id" | "name" | "sort_order">[],
): string | null {
  const links =
    ev.status === "needs_review" ||
    ev.status === "unsaved" ||
    (placedBy(ev) && (movedIt(ev) || ev.status === "pending"));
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
export function wrongWords(
  ev: DetectedEvent,
  choice: WrongChoice,
  stages: Pick<PipelineStage, "id" | "name" | "sort_order">[],
): WrongWords {
  const own = ownJob(ev);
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
    const refresh = () => Promise.all(REFRESH.map((queryKey) => qc.invalidateQueries({ queryKey })));
    // The toast decides: it closes without Undo (by itself, by its ×, by a
    // swipe, or by Show me), and only then is the choice sent. A paused toast (hovered,
    // or the tab hidden) never sends it early.
    const send = () => {
      if (done) return;
      done = true;
      void sendWrong((path, body) => api.post<DetectedEvent>(path, body), ev, choice)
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
          done = true;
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
