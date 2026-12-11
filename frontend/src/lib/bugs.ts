/**
 * Bugs & ideas (spec 032): the shapes the inbox works with and the plain
 * words it shows. Pure, so the list, the detail, the add form and the copy
 * text all say the same thing.
 */

export type BugType = "bug" | "idea";
export type BugSection =
  "app" | "job_catcher" | "email" | "scout" | "apply" | "other";
export type BugSeverity = "blocker" | "major" | "minor";
export type BugSource = "owner" | "owner_ai" | "run" | "caught" | "user";
export type BugStatus =
  | "new"
  | "confirmed"
  | "working"
  | "fixed"
  | "wont_fix"
  | "planned"
  | "done"
  | "no";

export interface BugContext {
  device?: string;
  browser?: string;
  theme?: string;
  app_version?: string;
  api_version?: string;
  job_catcher?: string;
  playbook?: string;
  /** Report a problem from a user (spec 044): who sent it. */
  reporter?: string;
}

/** One report, as the list has it (everything but its history). */
export interface BugRow {
  id: string;
  type: BugType;
  title: string;
  section: BugSection;
  severity: BugSeverity | null;
  status: BugStatus;
  source: BugSource;
  count: number;
  first_seen: string;
  last_seen: string;
  came_back_at: string | null;
  needs_check: boolean;
  fixed_in: string | null;
  pinned: boolean;
  place: string | null;
  has_shot: boolean;
  kind: string;
  box: string | null;
  steps: string[];
  actual: string;
  expected: string;
  confidence: "sure" | "not_sure";
  context: BugContext;
  run_id: string | null;
}

export interface BugEvent {
  id: string;
  kind:
    "seen" | "status" | "edit" | "note" | "merge" | "split" | "link" | "unlink";
  by: "owner" | "claude" | "app";
  at: string;
  data: Record<string, unknown>;
}

export interface BugDetail extends BugRow {
  /** `own`: the owner's own run or job, so it can be opened; another
   * user's is named, never linked. */
  run: { id: string; own: boolean } | null;
  job: { id: string; title: string; company: string; own: boolean } | null;
  events: BugEvent[];
  links: { id: string; title: string; type: BugType; status: BugStatus }[];
  shots: { id: string; size: number }[];
}

/** An open report that looks like the same problem (after adding one). */
export interface BugSimilar {
  id: string;
  title: string;
  status: BugStatus;
  score: number;
}

export interface BugList {
  items: BugRow[];
  total: number;
  counts: {
    bugs_open: number;
    ideas_open: number;
    sections: Record<BugSection, number>;
  };
}

export interface BugFilters {
  type: BugType;
  section?: BugSection;
  /** A status, "open" (the default) or "all". */
  status: BugStatus | "open" | "all";
  severity?: BugSeverity;
  source?: BugSource;
  came_back?: boolean;
  needs_check?: boolean;
  q?: string;
}

/** What the owner types (the add and edit forms). */
export interface BugDraft {
  type: BugType;
  title: string;
  section: BugSection;
  severity: BugSeverity;
  actual: string;
  expected: string;
  steps: string;
  place?: string;
  box?: string;
}

export const SECTIONS: BugSection[] = [
  "app",
  "job_catcher",
  "email",
  "scout",
  "apply",
  "other",
];

export const SECTION_LABEL: Record<BugSection, string> = {
  app: "App",
  job_catcher: "Job Catcher",
  email: "Inbox",
  scout: "Scout",
  apply: "Apply with Claude",
  other: "Account & other",
};

export const SEVERITIES: BugSeverity[] = ["blocker", "major", "minor"];

export const SEVERITY_LABEL: Record<BugSeverity, string> = {
  blocker: "Blocker",
  major: "Major",
  minor: "Minor",
};

export const SOURCE_LABEL: Record<BugSource, string> = {
  owner: "You",
  owner_ai: "Your AI",
  run: "Claude in a run",
  caught: "Caught by the app",
  user: "A user",
};

export const STATUS_LABEL: Record<BugStatus, string> = {
  new: "New",
  confirmed: "Confirmed",
  working: "Working on it",
  fixed: "Fixed",
  wont_fix: "Won't fix",
  planned: "Planned",
  done: "Done",
  no: "No",
};

export const BUG_STATUSES: BugStatus[] = [
  "new",
  "confirmed",
  "working",
  "fixed",
  "wont_fix",
];
export const IDEA_STATUSES: BugStatus[] = ["new", "planned", "done", "no"];

export function statusesFor(type: BugType): BugStatus[] {
  return type === "bug" ? BUG_STATUSES : IDEA_STATUSES;
}

export function isOpen(r: Pick<BugRow, "type" | "status">): boolean {
  return r.type === "bug"
    ? ["new", "confirmed", "working"].includes(r.status)
    : ["new", "planned"].includes(r.status);
}

/** The section a page belongs to, for the add form's first guess. */
export function sectionForPath(pathname: string, search = ""): BugSection {
  if (pathname.startsWith("/email-updates")) return "email";
  if (
    pathname.startsWith("/job-catcher") ||
    pathname.startsWith("/autofill") ||
    pathname.startsWith("/me/job-catcher") ||
    pathname.startsWith("/me/profile") ||
    pathname.startsWith("/me/answers")
  )
    return "job_catcher";
  if (pathname.startsWith("/apply/")) return "apply";
  // Find's bots and Claude's searches (spec 049); the board search is the app.
  if (
    (pathname.startsWith("/find") && !pathname.startsWith("/find/boards")) ||
    pathname.startsWith("/bots") ||
    (pathname.startsWith("/search") && new URLSearchParams(search).get("tab") === "scout")
  )
    return "scout";
  if (pathname.startsWith("/settings") || pathname.startsWith("/me")) return "other";
  return "app";
}

/** "Chrome 131", "Safari 18", "Firefox 133", "Edge 131". */
export function browserName(ua: string): string {
  const tests: [string, RegExp][] = [
    ["Edge", /Edg\/(\d+)/],
    ["Samsung Internet", /SamsungBrowser\/(\d+)/],
    ["Firefox", /(?:Firefox|FxiOS)\/(\d+)/],
    ["Chrome", /(?:Chrome|CriOS)\/(\d+)/],
    ["Safari", /Version\/(\d+).*Safari/],
  ];
  for (const [name, re] of tests) {
    const m = ua.match(re);
    if (m) return `${name} ${m[1]}`;
  }
  return "Another browser";
}

/** "Steps" as typed: one a line, numbers the owner typed taken off. */
export const STEPS_MAX = 12;
export const STEP_MAX = 300;

function stepLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*(\d+[.)]|[-*•])\s*/, "").trim())
    .filter(Boolean);
}

export function stepsFrom(text: string): string[] {
  return stepLines(text).slice(0, STEPS_MAX);
}

/** What's wrong with the typed steps, said before saving: a step that's too
 * long stops the save; past 12, the rest are left out (and the form says so). */
export function stepsCheck(text: string): {
  tooLong: number | null;
  tooMany: boolean;
} {
  const lines = stepLines(text);
  const long = lines.findIndex((line) => line.length > STEP_MAX);
  return {
    tooLong: long === -1 ? null : long + 1,
    tooMany: lines.length > STEPS_MAX,
  };
}

const FIELD_NAME: Record<string, string> = {
  title: "Title",
  actual: "What happened",
  expected: "What you expected",
  steps: "Steps",
  section: "Section",
  severity: "Severity",
  fixed_in: "Fixed in",
  place: "Where",
};

/** A failed save in plain words: the server's reason when it refused the
 * text (422), or "Couldn't save, try again." */
export function saveErrorText(err: unknown): string {
  const e = err as { status?: number; message?: string } | null;
  if (e?.status === 422 && e.message) {
    try {
      const body = JSON.parse(e.message) as {
        detail?: { loc?: unknown[]; msg?: string }[];
      };
      const first = Array.isArray(body.detail) ? body.detail[0] : undefined;
      if (first?.msg) {
        const field = (first.loc ?? []).find(
          (part) => typeof part === "string" && part in FIELD_NAME,
        ) as string | undefined;
        return `${field ? `${FIELD_NAME[field]}: ` : ""}${first.msg}.`;
      }
    } catch {
      return e.message; // already a sentence from the server
    }
  }
  return "Couldn't save, try again.";
}

/** "3 times" / "once". */
export function timesText(count: number): string {
  return count === 1 ? "once" : `${count} times`;
}

/** Report a problem's pictures (spec 070 C): what the server takes. */
export const REPORT_SHOTS_MAX = 3;
export const REPORT_SHOT_MAX_MB = 5;
export const REPORT_SHOT_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const REPORT_SHOT_ACCEPT = REPORT_SHOT_TYPES.join(",");

/** Why a picture can't go with a report, or null when it can. */
export function reportShotProblem(file: Blob & { name?: string }): string | null {
  const name = file.name ? `${file.name}: ` : "";
  if (!(REPORT_SHOT_TYPES as readonly string[]).includes(file.type))
    return `${name}only PNG, JPEG or WebP pictures.`;
  if (file.size === 0) return `${name}the picture is empty.`;
  if (file.size > REPORT_SHOT_MAX_MB * 1024 * 1024) return `${name}over ${REPORT_SHOT_MAX_MB} MB.`;
  return null;
}
