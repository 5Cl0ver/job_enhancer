/**
 * Apply for me (spec 045): an application the app runs itself, no AI. What
 * the run screen shows for each status, in plain words, and the small rules
 * behind the files step, the step review and the receipt. Pure: no React,
 * no fetching (tested on its own).
 */
import type {
  ApplyRun,
  ApplyRunShort,
  CheckItem,
  NeedItem,
  RunFile,
  RunFiles,
  SheetRow,
  SheetStep,
} from "@/lib/apply";

/** The four parts of the run screen, plus the ends. */
export type AppStage = "files" | "filling" | "needs" | "review" | "final" | "submitting" | "sent" | "ended";

export function appStage(run: Pick<ApplyRunShort, "status">): AppStage {
  switch (run.status) {
    case "prepare":
      return "files";
    case "needs_you":
      return "needs";
    case "review":
      return "review";
    case "final_check":
      return "final";
    case "submitting":
      return "submitting";
    case "sent":
      return "sent";
    case "stopped":
    case "not_sent":
      return "ended";
    default:
      return "filling";
  }
}

/** The run screen's stepper: Your files → Filling → Final check → Sent. */
export const APP_STEPS = [
  { key: "files", label: "Your files" },
  { key: "filling", label: "Filling" },
  { key: "final", label: "Final check" },
  { key: "sent", label: "Sent" },
] as const;

export type AppStepKey = (typeof APP_STEPS)[number]["key"];

/** Which stepper step a run is on (a stopped run: the last it got to). */
export function appStep(run: Pick<ApplyRun, "status" | "files" | "pages" | "checklist">): AppStepKey {
  switch (appStage(run)) {
    case "files":
      return "files";
    case "final":
    case "submitting":
      return "final";
    case "sent":
      return "sent";
    case "ended":
      if (run.checklist) return "final";
      return run.files?.ok_at || run.pages?.length ? "filling" : "files";
    default:
      return "filling";
  }
}

/** One line: where an Apply for me run is. */
export function appStatusLine(run: ApplyRunShort): string {
  switch (run.status) {
    case "prepare":
      return "Check your files";
    case "needs_you": {
      const n = run.needs?.length ?? 0;
      return n ? `${n} question${n === 1 ? "" : "s"} for you` : "A step needs you";
    }
    case "review":
      return `Look over ${run.paused_title || "this step"}`;
    case "final_check":
      return "Last step: your final check";
    case "submitting":
      return run.ask_if_sent ? "Did it go through?" : "OK'd. Press the site's Submit yourself";
    case "sent":
      return run.review?.confirmed ? "Sent, confirmed" : "Sent";
    case "stopped":
      return "Stopped";
    case "not_sent":
      return "Not sent";
    default:
      return "Job Catcher is filling the application…";
  }
}

/** Is an Apply for me run waiting for the user (the top banner)? */
export function appNeedsYou(run: ApplyRunShort): boolean {
  if (run.ask_if_sent) return true;
  return ["prepare", "needs_you", "review", "final_check"].includes(run.status);
}

const GO_ON = new Set(["page", "continue"]);
const FILL_EVENTS = new Set(["files_ok", "page", "continue", "fixes_sent", "went_back", "not_sent", "needs_you", "step_check"]);

/** How long answers may take to go in before the app says something's wrong
 * (Job Catcher gives up on one after 20 s itself, 0.55.1). */
export const FIX_LATE_MS = 25_000;

/** While Job Catcher fills: what's going on right now, in one line. */
export function fillingLine(run: Pick<ApplyRun, "pages" | "events" | "fixes" | "tab_hidden">, now: number = Date.now()): string {
  // Filling waits while the application's tab is in the background (0.55.1).
  if (run.tab_hidden) return "Switch to the application tab to keep filling.";
  const sent = (run.fixes ?? []).filter((f) => f.status === "sent");
  if (sent.length) {
    const since = Math.min(...sent.map((f) => Date.parse(f.sent_at || f.at) || now));
    if (now - since > FIX_LATE_MS) {
      return "Job Catcher hasn't put your answers in yet. Is the application open in Chrome? Open it again, or answer on the page.";
    }
    return "Putting your answers in…";
  }
  const n = run.pages.length;
  if (!n) return "Open the application: Job Catcher fills step 1 by itself.";
  const last = [...run.events].reverse().find((e) => FILL_EVENTS.has(e.kind));
  if (last && GO_ON.has(last.kind)) {
    return `Step ${n} is filled. Press Next on the page: Job Catcher fills the next step by itself.`;
  }
  return `Filling step ${n}…`;
}

// --- Your files ------------------------------------------------------------

/**
 * The résumé to send at the OK: one the user picked on the job since (it
 * wins), else the one the app proposed. When the user cleared the job's own
 * résumé, their usual one.
 */
export function pickResume({
  proposed,
  jobResumeId,
  jobResumeName,
  usual,
}: {
  proposed: RunFile | null;
  jobResumeId: string | null;
  jobResumeName?: string | null;
  usual: RunFile | null;
}): RunFile | null {
  if (jobResumeId) {
    if (proposed?.id === jobResumeId) return proposed;
    return { id: jobResumeId, filename: jobResumeName || "Your résumé", from: "job" };
  }
  if (proposed && proposed.from !== "job") return proposed;
  return usual ?? proposed;
}

export type LetterChoice = "use" | "none";

/** The letter to send: the job's own (it may have changed since the start),
 * else the one proposed. */
export function pickLetter(proposed: RunFile | null, jobLetterId: string | null, jobLetterName?: string | null) {
  if (jobLetterId) {
    if (proposed?.id === jobLetterId) return proposed;
    return { id: jobLetterId, filename: jobLetterName || "Cover letter", from: "job" } as RunFile;
  }
  return null;
}

/**
 * The user's other letters to offer at the files step (0.55.1): ones written
 * for this job first (newest first), then the rest — never the one already
 * shown as this job's.
 */
export function letterOptions<T extends { id: string; job_listing_id: string | null; created_at: string }>(
  letters: T[],
  listingId: string,
  shownId: string | null | undefined,
): { forJob: T[]; others: T[] } {
  const rest = letters.filter((l) => l.id !== shownId);
  const newest = (a: T, b: T) => String(b.created_at).localeCompare(String(a.created_at));
  return {
    forJob: rest.filter((l) => l.job_listing_id === listingId).sort(newest),
    others: rest.filter((l) => l.job_listing_id !== listingId).sort(newest),
  };
}

/** The files-ok body, or null while the letter isn't decided yet. */
export function filesOkBody({
  files,
  resume,
  letter,
  choice,
}: {
  files: RunFiles;
  resume: RunFile | null;
  letter: RunFile | null;
  choice: LetterChoice | null;
}): { resume_id?: string; cover_letter_id?: string; no_letter?: boolean } | null {
  const body: { resume_id?: string; cover_letter_id?: string; no_letter?: boolean } = {};
  if (resume && resume.id !== files.resume?.id) body.resume_id = resume.id;
  if (choice === "none") return { ...body, no_letter: true };
  if (!letter) return null;
  body.cover_letter_id = letter.id;
  return body;
}

export const FROM_LABEL: Record<NonNullable<RunFile["from"]>, string> = {
  job: "This job's",
  type: "From its résumé type",
  master: "Your main résumé",
  you: "You picked it",
  built: "Built for this job",
};

// --- A step's boxes --------------------------------------------------------

export type ChipKind = NonNullable<SheetRow["from"]> | "page" | "empty";

export const CHIP_LABEL: Record<ChipKind, string> = {
  profile: "Profile",
  saved: "Saved",
  taught: "Taught",
  you: "You",
  resume: "Résumé",
  page: "On the page",
  empty: "Empty",
};

/** Where a box's value came from, for its chip. */
export function chipOf(row: Pick<SheetRow, "a" | "from">): ChipKind {
  if (!String(row.a ?? "").trim()) return "empty";
  return row.from ?? "page";
}

/** The photos Job Catcher took of one step (its apply-log page). */
export function stepPhotos(run: Pick<ApplyRun, "pages">, key: string): string[] {
  return run.pages.filter((p) => p.step === key).flatMap((p) => p.photo_ids);
}

/** The step being looked over, from the sheet. */
export function stepOf(run: Pick<ApplyRun, "sheet">, key: string | null | undefined): SheetStep | null {
  if (!key) return null;
  return run.sheet?.steps.find((s) => s.key === key) ?? null;
}

/** Answers to Needs you, as fixes (only the ones answered). */
export function needFixes(
  needs: NeedItem[],
  answers: Record<string, string>,
  keep: boolean,
): { step: string; q: string; k: number; to: string; keep: boolean }[] {
  return needs
    .map((n) => ({ n, to: (answers[needKey(n)] ?? "").trim() }))
    .filter(({ to }) => !!to)
    .map(({ n, to }) => ({ step: n.step, q: n.q, k: n.k, to, keep }));
}

export const needKey = (n: Pick<NeedItem, "step" | "q" | "k">) => `${n.step}\u0000${n.q}\u0000${n.k}`;

// --- Final check -----------------------------------------------------------

/** The checklist items still open. */
export const openChecks = (items: CheckItem[] | null | undefined) => (items ?? []).filter((i) => !i.ok);

// --- Receipt ----------------------------------------------------------------

export interface Receipt {
  at: string | null;
  /** What the site's thank-you page said; null when the user said it went. */
  words: string | null;
}

export function receiptOf(run: Pick<ApplyRun, "status" | "finished_at" | "review">): Receipt | null {
  if (run.status !== "sent") return null;
  return { at: run.finished_at, words: run.review?.confirmed?.words ?? null };
}
