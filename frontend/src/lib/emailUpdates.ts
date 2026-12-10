/**
 * Plain-language wording and grouping for the Email Updates page.
 * Pure functions (no React) so they're easy to test.
 */
import type {
  DetectedEvent,
  EmailCategory,
  MatchCandidate,
  ReviewReason,
  ScanRun,
  UpdatesGroup,
} from "@/hooks/useEmailAccount";

/** Important updates are listed in this order. */
export const IMPORTANT_ORDER: DetectedEvent["event_type"][] = [
  "interview",
  "assessment",
  "offer",
  "rejected",
];

/** The category, falling back for older responses without one. */
export function categoryOf(ev: DetectedEvent): EmailCategory {
  if (ev.category) return ev.category;
  if (ev.status === "auto_applied") return "moved";
  const important = IMPORTANT_ORDER.includes(ev.event_type);
  if (ev.status === "pending") return important ? "important" : "confirmation";
  if (ev.status === "needs_review" && important) return "question";
  if (ev.status === "unsaved") return "unsaved";
  if (ev.status === "contact") return "contact";
  return "hidden";
}

/** The one company every candidate shares, if there is one. */
export function sharedCompany(candidates: MatchCandidate[] | undefined): string | null {
  const names = new Set((candidates ?? []).map((c) => c.company));
  return names.size === 1 ? [...names][0] : null;
}

function companyOf(ev: DetectedEvent): string | null {
  return ev.company || sharedCompany(ev.candidates);
}

/** "Acme rejected your Support Engineer application." */
export function sentence(ev: DetectedEvent): string {
  const company = companyOf(ev);
  const who = company ?? "A company";
  const role = ev.title ? ` ${ev.title}` : "";
  const forRole = ev.title ? ` for ${ev.title}` : "";
  switch (ev.event_type) {
    case "interview":
      return `${who} invited you to interview${forRole}.`;
    case "assessment":
      return `${who} sent you an assessment${forRole}.`;
    case "offer":
      return `${who} made you an offer${forRole}.`;
    case "rejected":
      return `${who} rejected your${role} application.`;
    case "applied":
      return `${who} received your${role} application.`;
    case "recruiter":
      return `A recruiter${company ? ` from ${company}` : ""} reached out${
        ev.title ? ` about ${ev.title}` : ""
      }.`;
    default:
      return company
        ? `${company} sent an email about your application, but it isn't clear what it says.`
        : "An email about a job application wasn't clear enough to act on.";
  }
}

/** The question for an important email whose job is unclear. */
export function question(ev: DetectedEvent): string {
  const who = sharedCompany(ev.candidates) ?? "A company";
  switch (ev.event_type) {
    case "interview":
      return `${who} invited you to interview. Which job is it for?`;
    case "assessment":
      return `${who} sent you an assessment. Which job is it for?`;
    case "offer":
      return `${who} made you an offer. Which job is it for?`;
    default:
      return `${who} rejected one of your applications. Which job was it?`;
  }
}

/** What applying the update does to the job, in plain words. */
export function effect(ev: DetectedEvent): string | null {
  if (!ev.target_stage) return null;
  return `Moves the job to ${ev.target_stage}.`;
}

const REASONS: Record<string, string> = {
  job_url: "The email links to this job.",
  template: "The hiring site's email names this company and job.",
  template_company:
    "The hiring site's email names only the company, and this is your only job there.",
  template_title:
    "The hiring site's email names only the job title, and this is your only job with that title.",
  job_id: "The email mentions this job's ID.",
  known_sender: "This person wrote to you about this job before.",
  company_title: "The email names the company and the job title.",
  company_date: "It's from the company, and this is your only job there.",
  likely_job: "The email names the company, and this is your only job there.",
  user_link: "You put this email on this job.",
  title_only: "Only the job title matched; the company wasn't named.",
  several_roles: "You saved more than one job at this company.",
  several_jobs: "More than one saved job fits equally well.",
  fuzzy_company: "The company name is spelled a little differently.",
  company_only: "The email is older than when you saved the job.",
  conflicting_evidence: "The clues point to different jobs.",
  unsure: "The wording didn't clearly say what happened.",
  no_match: "It couldn't be tied to one of your saved jobs.",
};

/** Why the app decided what it did — shown only under Details. */
export function reason(ev: DetectedEvent): string | null {
  const key: ReviewReason | string | null | undefined =
    ev.review_reason ?? ev.match_evidence;
  return key ? (REASONS[key] ?? null) : null;
}

/** One line on the page: the newest email, plus older repeats of the same
 * update for the same job (e.g. several rejections from one company). */
export interface UpdateGroup {
  lead: DetectedEvent;
  repeats: DetectedEvent[];
}

/** What makes two updates "the same": the saved job, or — for a job that
 * isn't saved — the company and role read from the email. */
function repeatKey(ev: DetectedEvent): string | null {
  if (ev.saved_job_id) return `${ev.saved_job_id}|${ev.event_type}`;
  if (ev.status === "unsaved" && ev.company)
    return `u|${ev.company.toLowerCase()}|${(ev.title ?? "").toLowerCase()}|${ev.event_type}`;
  return null;
}

/** Collapse same-job, same-type updates into one line (newest first). */
export function collapseRepeats(events: DetectedEvent[]): UpdateGroup[] {
  const out: UpdateGroup[] = [];
  const at = new Map<string, UpdateGroup>();
  for (const ev of events) {
    const key = repeatKey(ev);
    const existing = key ? at.get(key) : undefined;
    if (existing) {
      existing.repeats.push(ev);
      continue;
    }
    const g = { lead: ev, repeats: [] };
    out.push(g);
    if (key) at.set(key, g);
  }
  return out;
}

export interface Grouped {
  moved: DetectedEvent[];
  questions: DetectedEvent[];
  important: DetectedEvent[];
  unsaved: DetectedEvent[];
  confirmations: DetectedEvent[];
  contacts: DetectedEvent[];
  hidden: DetectedEvent[];
}

const newestFirst = (a: DetectedEvent, b: DetectedEvent) =>
  b.created_at.localeCompare(a.created_at);

export function group(events: DetectedEvent[]): Grouped {
  const out: Grouped = {
    moved: [],
    questions: [],
    important: [],
    unsaved: [],
    confirmations: [],
    contacts: [],
    hidden: [],
  };
  for (const ev of events) {
    const c = categoryOf(ev);
    if (c === "moved") out.moved.push(ev);
    else if (c === "question") out.questions.push(ev);
    else if (c === "important") out.important.push(ev);
    else if (c === "unsaved") out.unsaved.push(ev);
    else if (c === "confirmation") out.confirmations.push(ev);
    else if (c === "contact") out.contacts.push(ev);
    else out.hidden.push(ev);
  }
  const byType = (a: DetectedEvent, b: DetectedEvent) =>
    IMPORTANT_ORDER.indexOf(a.event_type) - IMPORTANT_ORDER.indexOf(b.event_type) ||
    newestFirst(a, b);
  out.important.sort(byType);
  out.unsaved.sort(byType);
  out.moved.sort(newestFirst);
  out.questions.sort(newestFirst);
  out.confirmations.sort(newestFirst);
  out.contacts.sort(newestFirst);
  out.hidden.sort(newestFirst);
  return out;
}

/** The mail server's name for the status line ("Yahoo asked us to wait…"). */
export function mailServerName(provider: string | null | undefined): string {
  const names: Record<string, string> = {
    yahoo: "Yahoo",
    gmail: "Gmail",
    aol: "AOL",
    icloud: "iCloud",
    outlook: "Outlook",
  };
  return names[provider ?? ""] ?? "Your mail server";
}

export interface ScanLine {
  text: string;
  tone: "busy" | "paused" | "done" | "wait" | "error";
}

const shortTime = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The one plain status line under "Check email" (spec 058), or null before
 * the first check. */
export function scanLine(
  run: ScanRun | null | undefined,
  provider: string | null | undefined,
  time: (iso: string) => string = shortTime,
): ScanLine | null {
  if (!run) return null;
  const server = mailServerName(provider);
  const lookBack = run.kind === "look_back";
  if (run.paused) return { text: "Paused: the app is restarting, it will carry on", tone: "paused" };
  if (run.state === "queued" || run.state === "running") {
    const doing = lookBack ? "Looking further back…" : "Checking now…";
    return {
      text: `${doing} read ${count(run.read_count, "email")} · ${run.found} about your jobs so far`,
      tone: "busy",
    };
  }
  if (run.state === "done") {
    const when = time(run.finished_at ?? run.started_at);
    const parts = [
      lookBack ? `Looked ${run.window_days ?? 30} days back ${when}` : `Checked ${when}`,
      `read ${count(run.read_count, "email")}`,
      run.found ? `${run.found} about your jobs` : "nothing new about your jobs",
    ];
    if (run.moved) parts.push(`moved ${count(run.moved, "job")} by itself`);
    if (lookBack) parts.push("no job moved");
    return { text: parts.join(" · "), tone: "done" };
  }
  if (run.stop_reason === "login_failed")
    return { text: "Login failed — check your app password.", tone: "error" };
  if (run.wait_until) {
    const until = time(run.wait_until);
    return {
      text:
        run.stop_reason === "rate_limited"
          ? `${server} asked us to wait until ${until}`
          : `Couldn't reach ${server}. Try again after ${until}`,
      tone: "wait",
    };
  }
  if (run.stop_reason === "too_long")
    return {
      text: `Stopped after a long check (${run.read_count} read). Press Check email to carry on.`,
      tone: "error",
    };
  return {
    text: "The check stopped. What it read is saved — press Check email to carry on.",
    tone: "error",
  };
}

/** The name of the mail site a link goes to, for the button that opens it. */
export function mailName(link: string): string {
  if (link.includes("mail.google.")) return "Gmail";
  if (link.includes("mail.aol.")) return "AOL Mail";
  if (link.includes("mail.yahoo.")) return "Yahoo Mail";
  return "your mail";
}

const EMAIL_LABEL: Record<string, string> = {
  interview: "Interview email",
  assessment: "Assessment email",
  offer: "Offer email",
  rejected: "Rejection email",
  applied: "Confirmation email",
  recruiter: "Recruiter email",
  action: "Needs-more-from-you email",
};

/** A few words for an email on a job's card ("Interview email"). */
export function emailLabel(eventType: string): string {
  return EMAIL_LABEL[eventType] ?? "Email";
}

const clock = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** A moment as a person says it: "Today 9:14 AM", "Yesterday 4:02 PM",
 * "Mon 9:14 AM" within a week, then "Nov 12". Days are calendar days. */
export function whenText(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const dayOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((dayOf(now) - dayOf(d)) / 86_400_000);
  if (days <= 0) return `Today ${clock(d)}`;
  if (days === 1) return `Yesterday ${clock(d)}`;
  if (days < 7) return `${d.toLocaleDateString([], { weekday: "short" })} ${clock(d)}`;
  return d.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** When an email arrived. Emails recorded before the app kept their date only
 * have the time a scan found them, and say so. */
export function emailWhen(
  ev: { email_date?: string | null; created_at: string },
  now: Date = new Date(),
): string {
  return ev.email_date ? whenText(ev.email_date, now) : `Found ${whenText(ev.created_at, now)}`;
}

// ---------------------------------------------------------------------------
// The Email updates page as New / Done, grouped by check or by job (spec 058
// E2). Pure, so the page's words are tested alone.

/** What a row is waiting for, or what happened to it. */
export type RowState =
  | "question" // an important email: which of your jobs is it?
  | "unsure" // an update about a job the app couldn't place
  | "waiting" // a clear update the card waits on your click for
  | "moved" // the app moved the card by itself (Undo)
  | "noted" // on a job, no move needed
  | "handled" // you applied it, or set it aside
  | "other"; // recruiter, unclear, or looked-at: folded under "Other emails"

export function rowState(ev: Pick<DetectedEvent, "status">): RowState {
  switch (ev.status) {
    case "needs_review":
      return "question";
    case "unsaved":
      return "unsure";
    case "pending":
      return "waiting";
    case "auto_applied":
      return "moved";
    case "noted":
      return "noted";
    case "contact":
    case "hidden":
    case "skipped":
      return "other";
    default:
      return "handled";
  }
}

/** The rows a group shows, and the low-value ones folded under "Other". */
export function splitOther<T extends Pick<DetectedEvent, "status">>(
  events: T[],
): { main: T[]; other: T[] } {
  const main: T[] = [];
  const other: T[] = [];
  for (const ev of events) (rowState(ev) === "other" ? other : main).push(ev);
  return { main, other };
}

const KIND_WORD: Record<string, string> = {
  interview: "Interview",
  assessment: "Assessment",
  offer: "Offer",
  rejected: "Rejection",
  applied: "Application received",
  recruiter: "Recruiter",
};

/** A few words for an email's kind ("Rejection"). */
export const kindWord = (eventType: string): string => KIND_WORD[eventType] ?? "Email";

/** "Interview · Platform Engineer at Vellacor"; falls back to the subject. */
export function rowTitle(ev: DetectedEvent): string {
  const job = [ev.title, companyOf(ev)].filter(Boolean).join(" at ");
  return `${kindWord(ev.event_type)} · ${job || ev.subject || "(no subject)"}`;
}

/** What the row is waiting for, or what happened, in a few words. */
export function rowStatus(ev: DetectedEvent): string {
  switch (rowState(ev)) {
    case "question":
      return "Which job is it?";
    case "unsure":
      return "Not sure which job";
    case "waiting":
      if (ev.target_stage && ev.current_stage === ev.target_stage)
        return `Job already in ${ev.target_stage}`;
      return ev.target_stage ? `Waiting: move to ${ev.target_stage}?` : "Waiting for you";
    case "moved":
      return ev.target_stage ? `Moved to ${ev.target_stage}` : "Moved for you";
    case "noted":
      return "On your job";
    case "handled":
      if (ev.status !== "applied") return "Set aside";
      return ev.target_stage ? `You moved it to ${ev.target_stage}` : "You put it on a job";
    default:
      if (ev.status === "contact") return "Recruiter message";
      if (ev.status === "skipped") return "Looked at, not put on a job";
      return "Not clear enough to act on";
  }
}

/** What happened to an update under Done (never "Waiting…"). */
export function doneStatus(ev: DetectedEvent): string {
  switch (ev.status) {
    case "applied":
      return ev.target_stage ? `Moved to ${ev.target_stage}` : "You put it on a job";
    case "auto_applied":
      return ev.target_stage ? `Moved to ${ev.target_stage} by the app` : "Moved by the app";
    case "dismissed":
      return "You set it aside";
    case "noted":
      return ev.seen_at ? "Seen on its job" : "Put away by the update";
    case "contact":
    case "hidden":
    case "skipped":
      return "Put away by the app";
    default:
      return "You cleared it";
  }
}

/** "6 updates". */
export const updatesText = (n: number) => count(n, "update");

/** "Dec 7, 9:14 AM". */
export function scanWhen(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${shortTime(iso)}`;
}

/** A group's heading: "Scan · Dec 7, 9:14 AM", "Earlier", or the job. */
export function groupTitle(g: UpdatesGroup): string {
  switch (g.kind) {
    case "scan":
      return g.scan
        ? `${g.scan.kind === "look_back" ? "Look back" : "Scan"} · ${scanWhen(g.scan.started_at)}`
        : "Scan";
    case "earlier":
      return "Earlier";
    case "job":
      return [g.job?.title, g.job?.company].filter(Boolean).join(" at ") || "A saved job";
    default:
      return "Not on My Jobs";
  }
}

/** The line on a job card: "Rejection · Dec 6 · Scan Dec 7". */
export function cardEmailLine(
  email: {
    event_type: string;
    email_date?: string | null;
    created_at: string;
    scan_started_at?: string | null;
  },
  day: (iso: string) => string,
): string {
  const parts = [kindWord(email.event_type), day(email.email_date ?? email.created_at)];
  if (email.scan_started_at) parts.push(`Scan ${day(email.scan_started_at)}`);
  return parts.join(" · ");
}
