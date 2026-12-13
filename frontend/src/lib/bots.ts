/**
 * Job Bots (spec 046 E): the API's shapes and the pure helpers behind the
 * Bots pages — the plain-English bot card, status pills, site health dots,
 * the live run checklist and receipt, "why" chips, freshness, and the
 * one-tap rule change for a filtered-out job. No React here: tested alone.
 */
import type { FindingItem } from "@/lib/scout";

export type SourceKey = "feeds" | "apis" | "indeed" | "ziprecruiter" | "linkedin";
export const SOURCE_ORDER: SourceKey[] = [
  "feeds",
  "apis",
  "indeed",
  "ziprecruiter",
  "linkedin",
];
export const SOURCE_LABEL: Record<SourceKey, string> = {
  feeds: "Company job lists",
  apis: "Job search services",
  indeed: "Indeed",
  ziprecruiter: "ZipRecruiter",
  linkedin: "LinkedIn",
};
export const SOURCE_HINT: Record<SourceKey, string> = {
  feeds: "Straight from companies' own sites — often hours before the boards",
  apis: "Adzuna, JSearch, Remotive and more, read on our server",
  indeed: "Read in your own browser by Job Catcher, slowly",
  ziprecruiter: "Read in your own browser by Job Catcher, slowly",
  linkedin: "Off unless you turn it on",
};
export const LINKEDIN_NOTE =
  "LinkedIn doesn't allow automated reading. I'll go slowly and stop if it asks for a check, but there's some risk to your LinkedIn account. Turn on?";
export const PROMISE = "I never apply and never sneak past a site.";

/** Company job lists (applicant systems) and their names. */
export const FEED_SITES: Record<string, string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  smartrecruiters: "SmartRecruiters",
  recruitee: "Recruitee",
  workday: "Workday",
};
const BOARD_SITES = ["indeed", "ziprecruiter", "linkedin"];
/** The job boards Job Catcher reads in your browser (spec 082): the
 * optional extra, "Job boards in your browser". */
export const BOARD_SOURCES: SourceKey[] = ["indeed", "ziprecruiter", "linkedin"];
/** Each board's own site, for "1 · Open Indeed" (Job Catcher's HOMES). */
export const BOARD_HOME: Record<string, string> = {
  indeed: "https://www.indeed.com/",
  ziprecruiter: "https://www.ziprecruiter.com/",
  linkedin: "https://www.linkedin.com/jobs/",
};
const API_LABELS: Record<string, string> = {
  adzuna: "Adzuna",
  jsearch: "JSearch",
  remotive: "Remotive",
  jobicy: "Jobicy",
};

export type BotStatus = "working" | "sleeping" | "needs_you" | "paused" | "idle";

export interface BotPlace {
  text?: string | null;
  country?: string | null;
  region?: string | null;
  city?: string | null;
  /** "No place for this bot", even when the profile has one (049 D). */
  anywhere?: boolean;
}
export type RemoteRule = "any" | "only" | "no";
/** What a bot really uses, and where each came from (049 D). */
export interface BotEffective {
  min_pay: BotPay | null;
  min_pay_from: "profile" | "type" | "bot";
  place: BotPlace | null;
  place_from: "profile" | "bot";
  radius: number | null;
  radius_unit: "mi" | "km";
  radius_from: "profile" | "bot";
  remote: RemoteRule;
  remote_from: "profile" | "bot";
  avoid_words: string[];
  skip_companies: string[];
}
export interface BotPay {
  amount: number;
  currency: string;
  period: "hour" | "day" | "week" | "month" | "year";
}
export interface BotSchedule {
  mode: "off" | "daily" | "weekdays";
  time?: string | null;
  tz?: string | null;
}
export interface BotRules {
  exclude: string[];
  skip_companies: string[];
  dismissed: string[];
  /** Words let through for this bot only (049 D). */
  allow?: string[];
}
export interface BotRunSummary {
  id: string;
  status: string;
  started_at: string | null;
  finished_at: string | null;
  found: number;
  kept: number;
  /** Best + Possible kept (spec 082 C); null for runs from before it was
   * counted. `kept` also counts long shots, so it's never shown as "new". */
  for_you?: number | null;
  great: number;
  note: string | null;
}
/** A source as the user sees it (spec 082, the API's `sources_view`):
 * where it runs ("anywhere" on the server, or "computer" through Job
 * Catcher), on or off, and whether it waits for the user. */
export interface SourceView {
  key: string;
  label: string;
  where: "anywhere" | "computer";
  on: boolean;
  needs_you?: boolean;
  /** The admin only: false when the server is missing its keys. */
  ready?: boolean;
}

export interface Bot {
  id: string;
  name: string;
  resume_track_id: string;
  titles: string[];
  /** Overrides only: null = the profile's (049 D). */
  place: BotPlace | null;
  radius: number | null;
  radius_unit: "mi" | "km";
  remote: RemoteRule | null;
  min_pay: BotPay | null;
  /** What the bot really uses. */
  effective?: BotEffective;
  posted_within_days: number;
  sources: Record<SourceKey, boolean>;
  /** Spec 082: each source with where it runs; browser boards only with
   * the account's switch on. Older servers leave it out. */
  sources_view?: SourceView[];
  limits: Record<string, Record<string, number>>;
  schedule: BotSchedule;
  paused: boolean;
  rules?: BotRules;
  status: BotStatus;
  next_run_at: string | null;
  last_run: BotRunSummary | null;
  created_at: string;
  updated_at: string;
}

export interface BotInput {
  name: string;
  resume_track_id: string;
  titles: string[];
  place: BotPlace | null;
  radius: number | null;
  radius_unit: "mi" | "km";
  remote: RemoteRule | null;
  min_pay: BotPay | null;
  posted_within_days: number;
  sources: Record<SourceKey, boolean>;
  linkedin_confirmed?: boolean;
  limits?: Record<string, Record<string, number>>;
  schedule: BotSchedule;
}

/** A title the user would be good at, read from their résumé (049 B). */
export interface TitleSuggestion {
  title: string;
  why: string;
  occupation: string | null;
}

/** What bot setup starts from (GET /v1/bots/title-suggestions). */
export interface BotSetup {
  titles: TitleSuggestion[];
  place: BotPlace;
  currency: string | null;
  resume: { id: string; filename: string; master: boolean } | null;
  years: number | null;
  /** With no titles, why: "no_resume", "no_titles" or "no_ideas" (050 F). */
  reason?: string | null;
}

/** The draft's place after the profile's, when the user set none. */
export function prefillPlace(
  current: BotPlace | null,
  from: BotPlace | undefined,
): BotPlace | null {
  if (current?.text || current?.city || current?.country) return current;
  if (!from || !(from.text || from.city || from.country)) return current;
  return {
    text: from.text ?? null,
    city: from.city ?? null,
    region: from.region ?? null,
    country: from.country ?? null,
  };
}

/** Tap a suggested title: on when off, off when on (case doesn't matter). */
export function toggleTitle(titles: string[], title: string): string[] {
  const on = titles.some((t) => t.toLowerCase() === title.toLowerCase());
  return on ? titles.filter((t) => t.toLowerCase() !== title.toLowerCase()) : [...titles, title];
}

export interface SourceTally {
  found?: number;
  opened?: number;
  kept?: number;
  great?: number;
  dropped?: Record<string, number>;
  skipped?: string;
  /** A board left out at the run's start that can be tried again (050). */
  retry?: boolean;
  error?: string;
  attribution?: string;
}
export interface WorkOrder {
  id: string;
  site: string;
  title: string;
  status: "queued" | "working" | "waiting" | "done" | "skipped" | "stopped";
  why: string | null;
  counts?: { pages?: number; opened?: number; total?: number };
  limits?: {
    page_limit?: number;
    posting_limit?: number;
    min_wait_ms_page?: number;
    min_wait_ms_posting?: number;
  };
}
export interface BotRun {
  id: string;
  bot_id: string | null;
  name: string;
  status: string;
  note: string | null;
  started_at: string | null;
  finished_at: string | null;
  found: number;
  opened: number;
  kept: number;
  /** Best + Possible kept (spec 082 C); null for older runs. */
  for_you?: number | null;
  great: number;
  /** Per reason: how many the run counted, and how many are kept to look at. */
  dropped: { reason: string; label: string; count: number; stored?: number }[];
  by_source: Record<string, SourceTally>;
  orders: WorkOrder[];
  needs_you: { site: string; problem: string | null; since: string | null }[];
}

export interface Drop {
  id: string;
  source: string;
  stage: string;
  reason: string;
  label: string;
  why: string;
  title: string;
  company: string;
  place: string | null;
  pay_text: string | null;
  url: string | null;
  detail?: Record<string, string | number>;
  created_at: string;
}

export interface SiteHealth {
  site: string;
  status: "ok" | "needs_you" | "not_reading" | "limit_reached" | "off";
  last_ok_at: string | null;
  last_problem_at: string | null;
  problem: string | null;
  failures_in_row: number;
  waiting_since: string | null;
}

export interface Offer {
  key: string;
  kind: "exclude_word" | "skip_company";
  value: string;
  count: number;
  text: string;
}

export type RuleKind =
  | "exclude_word"
  | "unexclude_word"
  | "unallow_word"
  | "skip_company"
  | "allow_level_word"
  | "block_level_word"
  | "min_pay"
  | "radius"
  | "remote"
  | "add_title"
  | "dismiss";
export interface RuleInput {
  kind: RuleKind;
  value?: string;
  amount?: number;
}

export interface Today {
  headline: string;
  /** ``to_review``: found jobs waiting on the user, all runs — the one
   * count the nav, Needs you and Results' New show too (spec 050). */
  counts: { new: number; great: number; filtered: number; to_review?: number };
  needs_you: string[];
  top: TodayJob[];
}

export interface TodayJob {
  id: string;
  title: string;
  company: string;
  fit: number;
  band: string;
  source: string;
  why: string[];
  url?: string;
  location?: string | null;
  ai_note?: string | null;
  /** Every reason, good and not, for the job's detail. */
  reasons?: { text: string; plus: boolean }[];
}

export interface NotifyPrefs {
  time: string;
  tz: string;
  push_on: boolean;
  email_on: boolean;
  push_ready: boolean;
  email_ready: boolean;
  vapid_key: string | null;
  devices: number;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------
function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** "8:00" from "08:00". */
export function clock(time: string | null | undefined): string {
  const m = /^(\d\d):(\d\d)$/.exec(time ?? "");
  if (!m) return "8:00";
  return `${Number(m[1])}:${m[2]}`;
}

const PERIOD_WORD: Record<BotPay["period"], string> = {
  hour: "an hour",
  day: "a day",
  week: "a week",
  month: "a month",
  year: "a year",
};

export function money(amount: number, currency = "USD"): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${Math.round(amount)} ${currency}`;
  }
}

export function payWords(pay: BotPay | null): string | null {
  if (!pay || !pay.amount) return null;
  return `${money(pay.amount, pay.currency)} ${PERIOD_WORD[pay.period]}`;
}

/** A bot's place, radius, remote and pay as it really runs: its own
 * overrides, else the profile's (spec 049 D). */
export type InUse = Pick<Bot, "place" | "radius" | "radius_unit" | "min_pay"> & {
  remote: RemoteRule;
};

export function inUse(b: Bot): InUse {
  const e = b.effective;
  if (!e) {
    return {
      place: b.place,
      radius: b.radius,
      radius_unit: b.radius_unit,
      remote: b.remote ?? "any",
      min_pay: b.min_pay,
    };
  }
  return {
    place: e.place,
    radius: e.radius,
    radius_unit: e.radius_unit,
    remote: e.remote,
    min_pay: e.min_pay,
  };
}

export function placeWords(
  b: Pick<Bot, "place" | "radius" | "radius_unit" | "remote">,
): string {
  if (b.remote === "only") return "remote only";
  const where = b.place?.text || [b.place?.city, b.place?.region].filter(Boolean).join(", ");
  let out = where
    ? b.radius
      ? `within ${b.radius} ${b.radius_unit} of ${where}`
      : `in ${where}`
    : "anywhere";
  if (b.remote === "any" && where) out += " or remote";
  if (b.remote === "no") out += ", on-site only";
  return out;
}

export function scheduleWords(s: BotSchedule | null | undefined): string {
  if (!s || s.mode === "off") return "when you press Start";
  const at = clock(s.time);
  return s.mode === "weekdays" ? `every weekday at ${at}` : `every day at ${at}`;
}

/** "IT Support within 25 mi of Maplecrest, every weekday at 8:00". */
export function botSummary(
  b: Pick<Bot, "titles" | "place" | "radius" | "radius_unit" | "remote" | "schedule">,
  trackName?: string,
): string {
  const what =
    b.titles.length > 0
      ? b.titles.length > 2
        ? `${b.titles.slice(0, 2).join(", ")} +${b.titles.length - 2}`
        : b.titles.join(" or ")
      : trackName || "Jobs";
  return `${what} ${placeWords(b)}, ${scheduleWords(b.schedule)}`;
}

/** A bot card's line (spec 070 C): where the bot really looks, the
 * profile's place and remote when it has none of its own (a Welcome bot
 * near Hillsboro said "anywhere"). */
export function botCardSummary(b: Bot, trackName?: string): string {
  return botSummary({ ...b, ...inUse(b) }, trackName);
}

export type Tone = "green" | "yellow" | "red" | "grey" | "blue";

/** The status pill: Working / Next: Mon 8:00 / Paused. A board waiting
 * for its check is the board's own row, never the whole bot (spec 082: the
 * other sources keep running, so nothing goes red). */
export function statusPill(
  b: Pick<Bot, "status" | "next_run_at">,
  now: Date = new Date(),
  /** "Job boards in your browser" is on: a board's check means the run
   * is still going; with them off it's not the user's, so the usual pill. */
  boards = false,
): { label: string; tone: Tone } {
  const status = b.status === "needs_you" && !boards ? (b.next_run_at ? "sleeping" : "idle") : b.status;
  switch (status) {
    case "working":
    case "needs_you":
      return { label: "Working", tone: "blue" };
    case "paused":
      return { label: "Paused", tone: "grey" };
    case "sleeping": {
      if (!b.next_run_at) return { label: "Sleeping", tone: "grey" };
      return { label: `Next: ${whenWords(b.next_run_at, now)}`, tone: "grey" };
    }
    default:
      return { label: "Ready", tone: "grey" };
  }
}

/** "8:00" today, "Tue 8:00" another day. */
export function whenWords(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
  if (at.toDateString() === now.toDateString()) return time;
  const day = at.toLocaleDateString(undefined, { weekday: "short" });
  return `${day} ${time}`;
}

/** "6 for you · 2 best" for a bot's last run (spec 082 C): Best + Possible,
 * the same rule as every other count; never `kept`, which has long shots.
 * A run from before "for you" was counted says its best only. */
export function lastRunLine(r: BotRunSummary | null): string | null {
  if (!r) return null;
  if (r.status === "running") return "Running now";
  if (r.for_you == null) return r.great ? `${r.great} best` : "Done";
  return `${r.for_you} for you · ${r.great} best`;
}

// ---------------------------------------------------------------------------
// Site health
// ---------------------------------------------------------------------------
const HEALTH_WORDS: Record<SiteHealth["status"], [Tone, string]> = {
  ok: ["green", "Reading fine"],
  limit_reached: ["yellow", "Daily limit reached — back tomorrow"],
  off: ["yellow", "Off for now"],
  needs_you: ["red", "Wants you to confirm it's you"],
  not_reading: ["red", "Not reading right — skipped and reported"],
};
const TONE_RANK: Record<Tone, number> = { green: 0, grey: 0, blue: 0, yellow: 1, red: 2 };

export function siteLabel(site: string): string {
  if (site in SOURCE_LABEL) return SOURCE_LABEL[site as SourceKey];
  return FEED_SITES[site] ?? API_LABELS[site] ?? site.charAt(0).toUpperCase() + site.slice(1);
}

export interface HealthDot {
  key: SourceKey;
  label: string;
  tone: Tone;
  reason: string;
}

/** One dot per source the bot uses. Company lists and APIs show the worst
 * of the sites behind them; a site never read yet is green. */
export function healthDots(
  sources: Record<SourceKey, boolean>,
  health: SiteHealth[],
): HealthDot[] {
  const out: HealthDot[] = [];
  for (const key of SOURCE_ORDER) {
    if (!sources[key]) continue;
    const members = health.filter((h) =>
      key === "feeds"
        ? h.site in FEED_SITES
        : key === "apis"
          ? !(h.site in FEED_SITES) && !BOARD_SITES.includes(h.site)
          : h.site === key,
    );
    let tone: Tone = "green";
    let reason = members.length ? "Reading fine" : "Not read yet";
    for (const h of members) {
      const [t, words] = HEALTH_WORDS[h.status] ?? ["green", "Reading fine"];
      if (TONE_RANK[t] > TONE_RANK[tone]) {
        tone = t;
        const who = key === "feeds" || key === "apis" ? `${siteLabel(h.site)}: ` : "";
        reason = `${who}${h.problem && t === "red" ? h.problem : words}`;
      }
    }
    out.push({ key, label: SOURCE_LABEL[key], tone, reason });
  }
  return out;
}

/** One source row on a bot card (spec 082): its health dot, its label,
 * and where it works ("Works anywhere" / "Needs your computer"). */
export interface SourceRow extends HealthDot {
  where: "anywhere" | "computer";
  needsYou: boolean;
}

/** A bot's sources that are on, as rows. From the API's `sources_view`;
 * an older server's bot falls back on its `sources` switches, boards shown
 * only with "Job boards in your browser" on. */
export function sourceRows(
  bot: Pick<Bot, "sources" | "sources_view">,
  health: SiteHealth[],
  boards: boolean,
): SourceRow[] {
  const view: SourceView[] =
    bot.sources_view ??
    SOURCE_ORDER.filter((k) => boards || !BOARD_SOURCES.includes(k)).map((k) => ({
      key: k,
      label: SOURCE_LABEL[k],
      where: BOARD_SOURCES.includes(k) ? "computer" : "anywhere",
      on: !!bot.sources[k],
      needs_you:
        BOARD_SOURCES.includes(k) && health.some((h) => h.site === k && h.status === "needs_you"),
    }));
  const on = view.filter((v) => v.on);
  const dots = healthDots(
    Object.fromEntries(on.map((v) => [v.key, true])) as Record<SourceKey, boolean>,
    health,
  );
  return on.map((v) => {
    const dot = dots.find((d) => d.key === v.key);
    const board = v.where === "computer";
    const needsYou = !!v.needs_you;
    // A board's trouble stays amber on its own row, never red (spec 082).
    let tone: Tone = dot?.tone ?? "green";
    if (board && tone === "red") tone = "yellow";
    if (needsYou) tone = "yellow";
    return {
      key: v.key as SourceKey,
      label: SOURCE_LABEL[v.key as SourceKey] ?? v.label,
      tone,
      reason: needsYou ? "Wants you to confirm it's you" : (dot?.reason ?? "Not read yet"),
      where: board ? "computer" : "anywhere",
      needsYou,
    };
  });
}

// ---------------------------------------------------------------------------
// The live run
// ---------------------------------------------------------------------------
export type StepState = "done" | "working" | "waiting" | "needs_you" | "skipped" | "error";
export interface Step {
  key: string;
  label: string;
  state: StepState;
  text: string;
  /** A board left out that can be tried again now (050): its site. */
  retrySite?: string;
}

/** "greenhouse:acme" → "Greenhouse · acme"; "adzuna" → "Adzuna". */
export function sourceName(key: string): string {
  const [site, board] = key.split(":");
  const label = siteLabel(site);
  return board ? `${label} · ${board}` : label;
}

function readText(t: SourceTally): string {
  return `${t.found ?? 0} read · ${t.kept ?? 0} new`;
}

/** One row per source the run touched: ✓ Greenhouse 42 read · 5 new,
 * ⟳ Indeed page 2 of 3, ⚠ needs you. */
export function checklist(run: BotRun): Step[] {
  const steps: Step[] = [];
  for (const [key, t] of Object.entries(run.by_source ?? {})) {
    if (t.skipped) {
      steps.push({
        key,
        label: sourceName(key),
        state: "skipped",
        text: `Skipped: ${t.skipped}`,
        ...(t.retry && BOARD_SITES.includes(key) ? { retrySite: key } : {}),
      });
    } else if (t.error) {
      steps.push({
        key,
        label: sourceName(key),
        state: "error",
        text: `Couldn't read it (${t.error}); moved on`,
      });
    } else {
      steps.push({ key, label: sourceName(key), state: "done", text: readText(t) });
    }
  }
  const waiting = new Set(run.needs_you.map((n) => n.site));
  for (const o of run.orders ?? []) {
    const label = `${siteLabel(o.site)}${o.title ? ` · ${o.title}` : ""}`;
    const pages = o.counts?.pages ?? 0;
    const of = o.limits?.page_limit;
    let state: StepState = "done";
    let text = "";
    if (o.status === "waiting" || (waiting.has(o.site) && o.status !== "done")) {
      state = "needs_you";
      text = `${siteLabel(o.site)} wants you to confirm it's you — open it, then press Continue`;
    } else if (o.status === "working") {
      state = "working";
      text = `Page ${pages + 1}${of ? ` of ${of}` : ""}`;
    } else if (o.status === "queued") {
      state = "waiting";
      text = "Waiting its turn — needs Chrome open with Job Catcher";
    } else if (o.status === "skipped" || o.status === "stopped") {
      state = "skipped";
      text = o.why || (o.status === "stopped" ? "Stopped" : "Skipped");
    } else {
      const t = run.by_source?.[o.site];
      text = t ? readText(t) : `${pages} page${pages === 1 ? "" : "s"} read`;
    }
    steps.push({ key: o.id, label, state, text });
  }
  if (run.status === "running" && steps.every((s) => s.state !== "working")) {
    steps.push({ key: "_next", label: "Next source", state: "working", text: "Reading…" });
  }
  return steps;
}

/**
 * Why the jobs read were filtered out, in plain words (050): the top reasons
 * with their counts, so "0 kept" is never a mystery ("None kept: 1,100 found
 * before · 40 too senior · 12 not one of your titles."). Null when nothing
 * was filtered out.
 */
export function dropSummary(run: Pick<BotRun, "dropped" | "kept" | "found">, top = 3): string | null {
  const reasons = run.dropped.filter((d) => d.count > 0).sort((a, b) => b.count - a.count);
  if (!reasons.length) return null;
  const words = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);
  const parts = reasons.slice(0, top).map((d) => `${d.count.toLocaleString("en-US")} ${words(d.label)}`);
  const rest = reasons.slice(top).reduce((n, d) => n + d.count, 0);
  if (rest) parts.push(`${rest.toLocaleString("en-US")} for other reasons`);
  const lead = run.kept === 0 && run.found > 0 ? "None kept: " : "Filtered out: ";
  return `${lead}${parts.join(" · ")}.`;
}

/** The run receipt: what it read, how fast, its limits. */
export function receipt(run: BotRun, bot?: Pick<Bot, "limits"> | null): string[] {
  const out: string[] = [];
  const sources = Object.keys(run.by_source ?? {}).length;
  out.push(
    `Read ${plural(run.found, "job")} from ${plural(sources + (run.orders?.length ?? 0), "source")}; opened ${run.opened}; kept ${run.kept} (${run.great} great).`,
  );
  const dropped = run.dropped.reduce((n, d) => n + d.count, 0);
  if (dropped) out.push(`Filtered out ${dropped}, each with its reason.`);
  if (run.started_at) {
    const end = run.finished_at ? new Date(run.finished_at) : new Date();
    const secs = Math.max(1, Math.round((end.getTime() - new Date(run.started_at).getTime()) / 1000));
    out.push(`Took ${secs < 90 ? `${secs} s` : `${Math.round(secs / 60)} min`}.`);
  }
  const pages = (run.orders ?? []).reduce((n, o) => n + (o.counts?.pages ?? 0), 0);
  const waits = (run.orders ?? [])
    .map((o) => o.limits?.min_wait_ms_page)
    .filter((n): n is number => typeof n === "number");
  if (run.orders?.length) {
    const pace = waits.length ? ` at least ${Math.round(Math.min(...waits) / 1000)} s apart` : "";
    out.push(`In your browser: ${plural(pages, "page")} read${pace}.`);
  }
  const limits = bot?.limits ?? {};
  const daily = BOARD_SITES.filter((s) => limits[s]?.postings_per_day != null).map(
    (s) => `${siteLabel(s)} ${limits[s].postings_per_day}/day`,
  );
  if (daily.length) out.push(`Daily limits: ${daily.join(", ")}.`);
  return out;
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------
const MINUS = [
  "doesn't",
  "above yours",
  "under your",
  "none of your",
  "asks ",
  "covers 0 of",
  "place unclear",
];

/** "a; b; c" into its reasons; a "; " before "you" stays inside one
 * ("Asks 8+ years; you have 5"), as the server splits them. */
const REASON_SPLIT = /;\s+(?!you)/;

/**
 * A result's reasons as two lists (spec 082 R4): Why it fits (only what
 * matches) and Watch out (misses, a level above yours, an unclear place).
 * From the API's `why_list` / `gap_list`; before a server sends them, the
 * old strings are split and any miss among the fits moves to Watch out.
 */
export function reasonLists(
  f: Pick<FindingItem, "why_fit" | "gaps" | "driver"> & {
    why_list?: string[] | null;
    gap_list?: string[] | null;
  },
): { fits: string[]; gaps: string[] } {
  if (Array.isArray(f.why_list) || Array.isArray(f.gap_list))
    return { fits: f.why_list ?? [], gaps: f.gap_list ?? [] };
  const split = (text: string | null | undefined): string[] => {
    const t = (text ?? "").trim();
    if (!t) return [];
    if ((f.driver ?? "claude") !== "bot") return [t];
    return t
      .split(REASON_SPLIT)
      .map((p) => p.trim())
      .filter(Boolean);
  };
  const isMiss = (t: string) => MINUS.some((m) => t.toLowerCase().includes(m));
  const why = split(f.why_fit);
  return {
    fits: why.filter((t) => !isMiss(t)),
    gaps: [...why.filter(isMiss), ...split(f.gaps)],
  };
}

/** "+ Title matches", "+ 6 of 8 skills", "− Asks 8+ years; you have 5". */
export function whyChips(
  f: Pick<FindingItem, "why_fit" | "gaps"> & {
    flags?: { text?: string }[] | null;
    why_list?: string[] | null;
    gap_list?: string[] | null;
  },
): { text: string; plus: boolean }[] {
  // The server's own lists (spec 082) when it sends them.
  const parts =
    Array.isArray(f.why_list) || Array.isArray(f.gap_list)
      ? [
          ...(f.why_list ?? []).map((text) => ({ text, plus: true })),
          ...(f.gap_list ?? []).map((text) => ({ text, plus: false })),
        ]
      : (f.why_fit ?? "")
          .split(";")
          .map((p) => p.trim())
          .filter(Boolean)
          .map((text) => ({ text, plus: !MINUS.some((m) => text.toLowerCase().includes(m)) }));
  const flags = (f.flags ?? []).map((x) => x.text).filter((t): t is string => !!t);
  const seen = new Set(parts.map((p) => p.text.toLowerCase()));
  for (const t of flags) if (!seen.has(t.toLowerCase())) parts.push({ text: t, plus: false });
  return parts;
}

/** "Posted 2 hours ago" (found today), "Posted 3 days ago", and for a
 * company's own list "On the company's site — may not be on LinkedIn yet". */
export function freshness(
  f: Pick<FindingItem, "posted" | "found_at" | "source">,
  now: Date = new Date(),
): string[] {
  const out: string[] = [];
  if (f.posted === "today") {
    const hours = Math.max(0, Math.round((now.getTime() - new Date(f.found_at).getTime()) / 3600000));
    out.push(hours < 1 ? "Posted within the hour" : `Posted today · found ${plural(hours, "hour")} ago`);
  } else if (f.posted) {
    out.push(`Posted ${f.posted}`);
  }
  if (f.source in FEED_SITES) out.push("On the company's site — may not be on LinkedIn yet");
  return out;
}

export const SKIP_REASONS: { value: string; label: string }[] = [
  { value: "not_my_field", label: "Not my field" },
  { value: "too_senior", label: "Too senior" },
  { value: "contract", label: "Contract" },
  { value: "pay", label: "Pay too low" },
  { value: "too_far", label: "Too far" },
  { value: "company", label: "This company" },
  { value: "other", label: "Other" },
];

// ---------------------------------------------------------------------------
// The Filtered-out bin
// ---------------------------------------------------------------------------
const PER_YEAR: Record<BotPay["period"], number> = {
  hour: 2080,
  day: 260,
  week: 52,
  month: 12,
  year: 1,
};

/** The one tap that would have kept a filtered-out job, or null. */
export function dropFix(
  d: Pick<Drop, "reason" | "detail" | "title">,
  bot: Pick<Bot, "min_pay" | "radius" | "radius_unit" | "remote">,
  trackName = "this résumé type",
): { label: string; rule: RuleInput } | null {
  const word = d.detail?.word != null ? String(d.detail.word) : null;
  switch (d.reason) {
    case "too_senior":
      return word
        ? {
            label: `Allow “${word}” titles for ${trackName}`,
            rule: { kind: "allow_level_word", value: word },
          }
        : null;
    case "excluded":
      return word
        ? { label: `Stop leaving out “${word}”`, rule: { kind: "unexclude_word", value: word } }
        : null;
    case "pay_too_low": {
      const top = Number(d.detail?.yearly_top);
      if (!bot.min_pay || !top) return { label: "Remove the minimum pay", rule: { kind: "min_pay", amount: 0 } };
      const per = PER_YEAR[bot.min_pay.period] ?? 1;
      const amount = Math.floor(top / per);
      return {
        label: `Lower minimum pay to ${money(amount, bot.min_pay.currency)} ${PERIOD_WORD[bot.min_pay.period]}`,
        rule: { kind: "min_pay", amount },
      };
    }
    case "too_far": {
      const r = (bot.radius ?? 25) * 2;
      return { label: `Look up to ${r} ${bot.radius_unit} away`, rule: { kind: "radius", amount: r } };
    }
    case "not_remote":
      return { label: "Show on-site jobs too", rule: { kind: "remote", value: "any" } };
    case "remote":
      return { label: "Show remote jobs too", rule: { kind: "remote", value: "any" } };
    case "title_off":
      return {
        label: `Add “${d.title}” to this bot's titles`,
        rule: { kind: "add_title", value: d.title.slice(0, 100) },
      };
    default:
      return null;
  }
}

/** What puts things back after a one-tap rule change: the previous values,
 * as a bot rule, a bot edit and/or a résumé type edit. */
export interface Undo {
  rule?: RuleInput;
  bot?: Partial<Pick<Bot, "titles">>;
  track?: {
    level_words?: { too_senior: string[]; fine: string[] } | null;
    skip_rules?: { degree_only: boolean; max_years: number | null; exclude: string[] };
  };
}

export function undoOf(
  rule: RuleInput,
  bot: Pick<Bot, "min_pay" | "radius" | "remote" | "titles" | "rules">,
  track?: {
    level_words?: { too_senior: string[]; fine: string[] } | null;
    skip_rules?: { degree_only: boolean; max_years: number | null; exclude: string[] };
  } | null,
): Undo | null {
  const same = (a: string, b?: string) => a.toLowerCase() === (b ?? "").toLowerCase();
  switch (rule.kind) {
    case "min_pay":
      return { rule: { kind: "min_pay", amount: bot.min_pay?.amount ?? 0 } };
    case "radius":
      return { rule: { kind: "radius", amount: bot.radius ?? 25 } };
    case "remote":
      return { rule: { kind: "remote", value: bot.remote ?? "any" } };
    case "add_title":
      return { bot: { titles: [...bot.titles] } };
    case "allow_level_word":
    case "block_level_word":
      return track ? { track: { level_words: track.level_words ?? null } } : null;
    case "unexclude_word": {
      // The bot's own word comes back; a word the profile avoids was only let
      // through for this bot, so that is taken back (049 D).
      const out: Undo = {
        rule: bot.rules?.exclude.some((w) => same(w, rule.value))
          ? { kind: "exclude_word", value: rule.value }
          : { kind: "unallow_word", value: rule.value },
      };
      if (track?.skip_rules?.exclude.some((w) => same(w, rule.value)))
        out.track = { skip_rules: track.skip_rules };
      return out;
    }
    default:
      return null;
  }
}

/** One reason a run left jobs out: how many it counted, and how many are
 * kept to look at (fewer past the storage cap, or after 90 days). */
export type DropReason = BotRun["dropped"][number];

/** The reasons with something counted, biggest first (the server's counts). */
export function dropGroups(reasons: DropReason[]): DropReason[] {
  return reasons.filter((r) => r.count > 0).sort((a, b) => b.count - a.count);
}

/** Said under a reason's list when fewer are kept than were counted (050 C),
 * so the count and the list never seem to disagree. */
export function dropsKeptLine(g: Pick<DropReason, "count" | "stored">): string | null {
  const stored = g.stored ?? g.count;
  if (stored >= g.count) return null;
  return stored
    ? `Showing ${stored} of ${g.count}: the rest were only counted.`
    : `${g.count} counted: they're no longer kept to look at.`;
}

// ---------------------------------------------------------------------------
// Starter templates
// ---------------------------------------------------------------------------
export interface Template {
  key: string;
  name: string;
  titles: string[];
  /** Set when the template is one of the user's own résumé types. */
  trackId?: string;
}

/** A few fields so anyone can start in one tap (any field, anywhere). */
export const GENERIC_TEMPLATES: Template[] = [
  { key: "it", name: "IT Support", titles: ["IT Support Specialist", "Help Desk Technician"] },
  { key: "nurse", name: "Nursing", titles: ["Registered Nurse", "Staff Nurse"] },
  { key: "retail", name: "Retail", titles: ["Retail Associate", "Store Associate"] },
  { key: "dev", name: "Software", titles: ["Software Developer", "Web Developer"] },
  { key: "warehouse", name: "Warehouse", titles: ["Warehouse Associate", "Forklift Operator"] },
  {
    key: "service",
    name: "Customer service",
    titles: ["Customer Service Representative", "Call Center Agent"],
  },
  { key: "accounting", name: "Accounting", titles: ["Staff Accountant", "Bookkeeper"] },
  { key: "teaching", name: "Teaching", titles: ["Teacher", "Teaching Assistant"] },
];

// Indeed and ZipRecruiter are off for new bots (spec 082): they run only with
// the account's "Job boards in your browser" on. Mirrors models/bots.py.
export const DEFAULT_SOURCES: Record<SourceKey, boolean> = {
  feeds: true,
  apis: true,
  indeed: false,
  ziprecruiter: false,
  linkedin: false,
};

export function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
