/**
 * The Ask bar's brain (spec 048 B): a fixed set of plain commands, no AI.
 *
 *   parse(text, data)   → the one command it means, or "which one?" choices,
 *                         or "Try: …" when it doesn't know the words
 *   suggest(text, data) → the closest commands, as chips, while typing
 *
 * Pure: the user's own jobs, bots, résumé types and places come in as `data`
 * (the lists the app already has), so every phrasing is unit-tested without
 * a server. What a command DOES lives in components/ask (the same hooks and
 * routes the buttons use).
 */
import { isAppQuestion } from "@/lib/boostWords";
import { FIND, boardsLink } from "@/lib/find";

export interface AskJob {
  savedJobId: string;
  listingId: string;
  title: string;
  company: string;
  applied: boolean;
  /** Made from an email: no posting to apply on. */
  canApply: boolean;
  location?: string;
  /** When it was saved (ISO). */
  savedAt?: string;
  /** Tells twin jobs apart (tagTwins): "Shelbyville, IL" or "saved Nov 3". */
  tag?: string;
}

export interface AskBot {
  id: string;
  name: string;
  /** A run is going now (it can be stopped). */
  working: boolean;
  runId: string | null;
}

export interface AskData {
  jobs: AskJob[];
  bots: AskBot[];
  /** Résumé type names ("IT Support"): good things to find. */
  tracks: string[];
  /** Places from the user's bots and jobs ("Dayton, OH"); the first is home. */
  places: string[];
  /** The job page the user is on, for "apply to this". */
  currentListingId?: string | null;
}

export type Command =
  | { kind: "find"; title: string; place: string | null }
  | { kind: "run_bot"; bot: AskBot }
  | { kind: "stop_bot"; bot: AskBot }
  | { kind: "apply"; job: AskJob }
  | { kind: "build_resume"; job: AskJob }
  | { kind: "write_letter"; job: AskJob }
  | { kind: "match"; job: AskJob }
  | { kind: "needs_me" }
  | { kind: "bots_report" }
  | { kind: "show_applied" }
  /** An application question to draft an answer for (050 F); the job page
   * you're on, if any, is the job it's for. */
  | { kind: "draft_answer"; question: string; jobId?: string };

export type Kind = Command["kind"];

/** Commands that change something: they wait for a Confirm tap. */
export const CHANGES: ReadonlySet<Kind> = new Set<Kind>(["run_bot", "stop_bot", "apply"]);

export function changesData(c: Command): boolean {
  return CHANGES.has(c.kind);
}

export interface Parsed {
  /** Exactly what was meant; show its preview. */
  command?: Command;
  /** Otherwise: what to say ("Which job?", "Try:") and the chips to pick. */
  message?: string;
  choices: Command[];
}

// ---------------------------------------------------------------- words --

/** Lower case, no accents or punctuation, single spaces. */
export function norm(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9+#&]+/g, " ")
    .trim();
}

// Words that don't pick out a job or a bot.
const FILLER = new Set([
  "the",
  "a",
  "an",
  "my",
  "job",
  "jobs",
  "one",
  "role",
  "position",
  "posting",
  "please",
  "for",
  "me",
  "at",
  "with",
  "bot",
  "now",
  "run",
  "search",
]);

function words(text: string): string[] {
  return norm(text)
    .split(" ")
    .filter((w) => w && !FILLER.has(w));
}

/** How well `query` names `target`, 0–1: the share of the query's words that
 * start a word of the target, plus a little for the words in order. */
export function closeness(query: string, target: string): number {
  const q = words(query);
  const t = norm(target).split(" ").filter(Boolean);
  if (q.length === 0 || t.length === 0) return 0;
  let hit = 0;
  for (const w of q) {
    if (t.some((x) => x === w)) hit += 1;
    else if (w.length >= 2 && t.some((x) => x.startsWith(w))) hit += 0.85;
    else if (w.length >= 4 && t.some((x) => x.length >= 4 && w.startsWith(x))) hit += 0.7;
  }
  let score = hit / q.length;
  if (score > 0 && norm(target).includes(q.join(" "))) score = Math.min(1, score + 0.1);
  return score;
}

/** The best matches for `query` (ties kept together), best first. */
function best<T>(query: string, items: T[], name: (t: T) => string, floor = 0.6): T[] {
  const scored = items
    .map((item) => ({ item, s: closeness(query, name(item)) }))
    .filter((x) => x.s >= floor)
    .sort((a, b) => b.s - a.s);
  if (scored.length === 0) return [];
  const top = scored[0].s;
  return scored.filter((x) => x.s >= top - 0.05).map((x) => x.item);
}

export function jobName(j: Pick<AskJob, "title" | "company" | "tag">): string {
  const name = j.company ? `${j.title} at ${j.company}` : j.title;
  return j.tag ? `${name} (${j.tag})` : name;
}

/** Twin jobs (the same title and company) get a `tag` so they don't look the
 * same: their place when that tells them apart, else the day each was saved,
 * else "saved 1", "saved 2". */
export function tagTwins(jobs: AskJob[]): AskJob[] {
  const groups = new Map<string, AskJob[]>();
  for (const j of jobs) {
    const k = norm(`${j.title}|${j.company}`);
    groups.set(k, [...(groups.get(k) ?? []), j]);
  }
  const tags = new Map<string, string>();
  for (const twins of groups.values()) {
    if (twins.length < 2) continue;
    const unique = (vals: (string | undefined)[]) =>
      vals.every((v) => !!v) && new Set(vals.map((v) => norm(v!))).size === vals.length;
    const places = twins.map((j) => j.location?.trim() || undefined);
    const days = twins.map((j) =>
      j.savedAt
        ? `saved ${new Date(j.savedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
        : undefined,
    );
    const pick = unique(places) ? places : unique(days) ? days : twins.map((_, i) => `saved ${i + 1}`);
    twins.forEach((j, i) => tags.set(j.savedJobId, pick[i]!));
  }
  return jobs.map((j) => (tags.has(j.savedJobId) ? { ...j, tag: tags.get(j.savedJobId) } : j));
}

/** A command's identity (ids, not words): chip keys and de-duplication. */
export function commandKey(c: Command): string {
  switch (c.kind) {
    case "find":
      return `find|${norm(c.title)}|${norm(c.place ?? "")}`;
    case "run_bot":
    case "stop_bot":
      return `${c.kind}|${c.bot.id}`;
    case "apply":
    case "build_resume":
    case "write_letter":
    case "match":
      return `${c.kind}|${c.job.savedJobId}`;
    case "draft_answer":
      return `draft_answer|${norm(c.question)}`;
    default:
      return c.kind;
  }
}

// --------------------------------------------------------------- phrases --

/** A command in the words the bar shows (and parses back). */
export function phrase(c: Command): string {
  switch (c.kind) {
    case "find":
      return c.place ? `find ${c.title} near ${c.place}` : `find ${c.title}`;
    case "run_bot":
      return `run my ${c.bot.name}`;
    case "stop_bot":
      return `stop ${c.bot.name}`;
    case "apply":
      return `apply to ${jobName(c.job)}`;
    case "build_resume":
      return `build my résumé for ${jobName(c.job)}`;
    case "write_letter":
      return `write my letter for ${jobName(c.job)}`;
    case "match":
      return `match ${jobName(c.job)}`;
    case "needs_me":
      return "what needs me?";
    case "bots_report":
      return "how did my bots do?";
    case "show_applied":
      return "show my applied jobs";
    case "draft_answer":
      return `draft an answer to ${c.question}`;
  }
}

/** A chip's short words ("Draft an answer to this" for a draft). */
function chipWords(c: Command): string {
  switch (c.kind) {
    case "draft_answer":
      return "Draft an answer to this";
    default:
      return phrase(c);
  }
}

/** A chip's words in two parts: `main` may be cut short on a narrow chip,
 * `detail` never is (it's what tells two jobs apart: the company, and the
 * place or day for twins). */
export function chipParts(c: Command): { main: string; detail: string } {
  switch (c.kind) {
    case "apply":
    case "build_resume":
    case "write_letter":
    case "match": {
      const full = phrase(c);
      const name = jobName(c.job);
      const verb = full.slice(0, full.length - name.length);
      const detail = [c.job.company && `at ${c.job.company}`, c.job.tag && `(${c.job.tag})`]
        .filter(Boolean)
        .join(" ");
      return { main: `${verb}${c.job.title}`, detail };
    }
    default:
      return { main: chipWords(c), detail: "" };
  }
}

/** Where a command that only opens a screen goes (pre-filled), or null for
 * one that changes data (it waits for Confirm) or answers right in the bar. */
export function routeFor(c: Command): string | null {
  switch (c.kind) {
    case "find":
      return boardsLink(c.title, c.place);
    case "build_resume":
      return `/jobs/${c.job.listingId}?build=resume`;
    case "write_letter":
      return `/jobs/${c.job.listingId}?build=letter`;
    case "match":
      return `/jobs/${c.job.listingId}`;
    case "show_applied":
      return "/jobs?applied=1";
    case "bots_report":
      return FIND.bots;
    default:
      return null;
  }
}

// ----------------------------------------------------------------- parse --

type JobKind = "apply" | "build_resume" | "write_letter" | "match";

const THIS = /^(this|this one|this job|it|that|that one|that job|here)$/;

function jobCommand(kind: JobKind, job: AskJob): Command {
  return { kind, job };
}

/** Jobs worth offering for `kind` when none was named: not yet applied first. */
function jobPool(kind: JobKind, data: AskData): AskJob[] {
  const pool = kind === "apply" ? data.jobs.filter((j) => j.canApply) : data.jobs;
  return [...pool.filter((j) => !j.applied), ...pool.filter((j) => j.applied)];
}

function resolveJob(kind: JobKind, rest: string, data: AskData): Parsed {
  const pool = jobPool(kind, data);
  const what = norm(rest);
  if (THIS.test(what) || what === "") {
    const here = data.currentListingId
      ? data.jobs.find((j) => j.listingId === data.currentListingId)
      : undefined;
    if (here) return { command: jobCommand(kind, here), choices: [] };
    if (pool.length === 0) return { message: "You have no saved jobs yet.", choices: [] };
    return {
      message: "Which job?",
      choices: pool.slice(0, 4).map((j) => jobCommand(kind, j)),
    };
  }
  const found = best(rest, pool, (j) => `${j.title} ${j.company} ${j.tag ?? ""}`);
  if (found.length === 1) return { command: jobCommand(kind, found[0]), choices: [] };
  if (found.length > 1) {
    return { message: "Which one?", choices: found.slice(0, 4).map((j) => jobCommand(kind, j)) };
  }
  const near = best(rest, pool, (j) => `${j.title} ${j.company} ${j.tag ?? ""}`, 0.3).slice(0, 4);
  return {
    message: `No saved job matches "${rest.trim()}".${near.length ? " Did you mean:" : ""}`,
    choices: near.map((j) => jobCommand(kind, j)),
  };
}

function resolveBot(kind: "run_bot" | "stop_bot", rest: string, data: AskData): Parsed {
  const pool = kind === "stop_bot" ? data.bots.filter((b) => b.working) : data.bots;
  if (data.bots.length === 0) return { message: "You have no bots yet.", choices: [] };
  if (pool.length === 0) return { message: "None of your bots is running now.", choices: [] };
  const what = words(rest).filter((w) => w !== "bots");
  if (what.length === 0 || THIS.test(what.join(" "))) {
    if (pool.length === 1) return { command: { kind, bot: pool[0] }, choices: [] };
    return { message: "Which bot?", choices: pool.slice(0, 4).map((bot) => ({ kind, bot })) };
  }
  const found = best(rest, pool, (b) => b.name, 0.5);
  if (found.length === 1) return { command: { kind, bot: found[0] }, choices: [] };
  return {
    message: found.length > 1 ? "Which bot?" : `No bot called "${rest.trim()}".`,
    choices: (found.length ? found : pool).slice(0, 4).map((bot) => ({ kind, bot })),
  };
}

const NEAR_ME = /^(me|here|home|my area|where i live)$/;

function parseFind(rest: string, data: AskData): Parsed {
  // "find help desk jobs near Dayton, OH" → title + place (the last near/in).
  const m = rest.match(/^(.*?)\s+(?:near|in|around|close to|by)\s+(.+)$/i);
  let title = (m ? m[1] : rest).trim();
  let place: string | null = m ? m[2].trim().replace(/[?.!]+$/, "") : null;
  title = title.replace(/^(?:me\s+|some\s+|a\s+|an\s+)/i, "").replace(/\s+(?:jobs?|roles?|work)$/i, "");
  if (place && NEAR_ME.test(norm(place))) place = data.places[0] ?? null;
  if (!title) {
    return {
      message: "Find what?",
      choices: data.tracks.slice(0, 4).map((t) => ({ kind: "find", title: t, place: data.places[0] ?? null })),
    };
  }
  return { command: { kind: "find", title, place }, choices: [] };
}

/** Draft an answer to a question, for the job page you're on (if any). */
function draftAnswer(question: string, data: AskData): Parsed {
  const here = data.currentListingId
    ? data.jobs.find((j) => j.listingId === data.currentListingId)
    : undefined;
  const q = question.slice(0, 500);
  return {
    command: here ? { kind: "draft_answer", question: q, jobId: here.savedJobId } : { kind: "draft_answer", question: q },
    choices: [],
  };
}

/** What the user meant, from their words. */
export function parse(text: string, data: AskData): Parsed {
  const raw = text.trim().replace(/[?!.]+$/, "").trim();
  const t = norm(raw.replace(/résumé/gi, "resume"));
  if (!t) return { message: "Try:", choices: starters(data) };

  // Questions and lists first (no names in them).
  if (/\bneeds? me\b|\bwaiting (on|for) me\b|^whats waiting|^what do i (need|have) to do|^to ?do$|^what now$/.test(t)) {
    return { command: { kind: "needs_me" }, choices: [] };
  }
  if (/^how (did|are|were|is)\b.*\bbots?\b|^bots? (report|summary|today)$|^(todays|today) (finds|summary)$/.test(t)) {
    return { command: { kind: "bots_report" }, choices: [] };
  }
  if (/^(show|list|see|open)( me)?( my)? applied( jobs)?$|^my applied( jobs)?$|^applied jobs$|^(what|which)( jobs)? (did|have) i appl(y|ied)( to| for)?$|^jobs i applied( to| for)?$/.test(t)) {
    return { command: { kind: "show_applied" }, choices: [] };
  }

  // The words after the verb, in the user's own spelling (for names).
  const after = (n: number) => raw.split(/\s+/).slice(n).join(" ");
  const verbWords = (re: RegExp) => {
    const m = t.match(re);
    return m ? m[0].split(" ").length : 0;
  };

  let n = verbWords(/^(build|make|tailor|create|do)( me)?( my| a)? (resume|cv)( for| to)?\b/);
  if (n) return resolveJob("build_resume", after(n), data);
  n = verbWords(/^(write|build|make|create|do)( me)?( my| a)?( cover)? letter( for| to)?\b/);
  if (n) return resolveJob("write_letter", after(n), data);
  n = verbWords(/^(match|score|fit)( me)?( to| for| with| against)?\b|^how (well )?(do|would) i (fit|match)( for| with)?\b/);
  if (n) return resolveJob("match", after(n), data);
  n = verbWords(/^(apply|send( my)? application)( for me)?( to| for| at)?\b/);
  if (n) return resolveJob("apply", after(n).replace(/\s+for me$/i, ""), data);
  n = verbWords(/^(run|start)( my)?\b/);
  if (n && !/^(run|start)( my)? (apply|application)/.test(t)) return resolveBot("run_bot", after(n), data);
  n = verbWords(/^(stop|pause|cancel|halt)( my)?\b/);
  if (n) return resolveBot("stop_bot", after(n), data);
  n = verbWords(/^(draft|write)( me)?( an?)? answer( for| to)?\b/);
  if (n) {
    const question = text.trim().split(/\s+/).slice(n).join(" ").replace(/^[:\s]+/, "");
    if (question) return draftAnswer(question, data);
    return { message: "Type the question after it, e.g. draft an answer to why do you want to work here?", choices: [] };
  }
  n = verbWords(/^(find|search( for)?|look for|get me|show me)\b/);
  if (n) return parseFind(after(n), data);

  // An application question ("Why do you want to work here?"): draft an
  // answer (050 F). Only once it's none of the commands above.
  if (isAppQuestion(text)) return draftAnswer(text.trim(), data);

  const tries = suggest(raw, data, 4);
  // Maybe it's a question from an application: offered, never assumed.
  const draft = draftAnswer(text.trim(), data).command!;
  return {
    message: "Not sure what you mean. Try:",
    choices: [...(tries.length ? tries : starters(data)).slice(0, 5), draft],
  };
}

// --------------------------------------------------------------- suggest --

/** What to offer before anything is typed. */
export function starters(data: AskData): Command[] {
  const out: Command[] = [{ kind: "needs_me" }];
  if (data.bots.length) out.push({ kind: "bots_report" }, { kind: "run_bot", bot: data.bots[0] });
  const here = data.currentListingId
    ? data.jobs.find((j) => j.listingId === data.currentListingId)
    : undefined;
  const next = here ?? data.jobs.find((j) => !j.applied && j.canApply);
  if (next) out.push({ kind: "apply", job: next }, { kind: "build_resume", job: next });
  if (data.tracks[0]) out.push({ kind: "find", title: data.tracks[0], place: data.places[0] ?? null });
  out.push({ kind: "show_applied" });
  return out.slice(0, 6);
}

/** Every command the bar could offer for this user's data. */
function everything(data: AskData): Command[] {
  const out: Command[] = [{ kind: "needs_me" }, { kind: "bots_report" }, { kind: "show_applied" }];
  for (const bot of data.bots) {
    out.push({ kind: "run_bot", bot });
    if (bot.working) out.push({ kind: "stop_bot", bot });
  }
  for (const title of data.tracks) out.push({ kind: "find", title, place: data.places[0] ?? null });
  const jobs = [...data.jobs.filter((j) => !j.applied), ...data.jobs.filter((j) => j.applied)].slice(0, 60);
  for (const job of jobs) {
    if (job.canApply && !job.applied) out.push({ kind: "apply", job });
    out.push({ kind: "build_resume", job }, { kind: "write_letter", job }, { kind: "match", job });
  }
  return out;
}

/** The closest commands to what's typed so far, best first. */
export function suggest(text: string, data: AskData, limit = 6): Command[] {
  const typed = norm(text.replace(/résumé/gi, "resume"));
  if (!typed) return starters(data);
  const last = typed.split(" ").pop() ?? "";
  let scored: { c: Command; s: number; prefix: boolean }[] = [];
  for (const c of everything(data)) {
    const p = norm(phrase(c).replace(/résumé/gi, "resume"));
    const words = p.split(" ");
    if (p.startsWith(typed)) {
      // Starts with what's typed: first; better still when the word being
      // typed starts a name in it ("run m" → Morning IT), shorter first.
      const named = typed.includes(" ") && words.some((w) => w !== "my" && w !== last && w.startsWith(last));
      scored.push({ c, s: 2 + (named ? 0.5 : 0) - p.length / 1000, prefix: true });
      continue;
    }
    let s = closeness(typed, p);
    // The first word typed must be in it somewhere ("acme" → its commands).
    if (!words.some((w) => w.startsWith(typed.split(" ")[0]))) s *= 0.5;
    if (s >= 0.6) scored.push({ c, s, prefix: false });
  }
  // Typing a verb ("ap"): only that verb's commands.
  if (scored.some((x) => x.prefix)) scored = scored.filter((x) => x.prefix || x.s >= 0.95);
  scored.sort((a, b) => b.s - a.s);
  // A free search is always on offer once "find …" is typed.
  const find = typed.match(/^(find|search|look for) (.+)/);
  if (find) {
    const parsed = parseFind(text.trim().split(/\s+/).slice(find[1].split(" ").length).join(" "), data);
    if (parsed.command) scored.unshift({ c: parsed.command, s: 3, prefix: true });
  }
  const seen = new Set<string>();
  const out: Command[] = [];
  for (const { c } of scored) {
    const key = commandKey(c);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
    if (out.length >= limit) break;
  }
  return out;
}
