// Where each answer of an application came from (spec 086 C, "review with
// sources"): the one list of origins every part of 086 shares, the chip the
// Review shows for each, how a fill record with no `origin` is worked out
// from its `source` / `matchLayer`, and the Review's order (guesses first).
// PURE (no React, no chrome.*, no "@/" imports): the background's review log
// (src/background/reviewLog.js) imports it too. Unit-tested in
// test/review-sources-086c.spec.js.

import { siteName } from "../../../src/autofill/siteName.js";
import { instantOf } from "../../../src/autofill/answerOnce.js";
export const ORIGIN_KINDS = ["profile", "your_answer", "ai_guess", "ai_draft", "ai_draft_edited", "resume", "letter", "you_typed", "left_for_you"] as const;
export type OriginKind = (typeof ORIGIN_KINDS)[number];

/** Where one answer came from. `site` and `answered_at` (ms or an ISO date) for the user's own earlier answer. */
export interface Origin {
  kind: OriginKind;
  site?: string;
  answered_at?: number | string;
  detail?: string;
}

/** What a box of the review log knows about itself (src/autofill/reviewSnap.js). */
export interface SourceFacts {
  origin?: unknown;
  /** The fill entry's source: profile, learned, ai, rule, history, … (null: Job Catcher didn't fill it). */
  source?: string | null;
  /** The answer matcher's layer (084), or A's "meaning". */
  layer?: string | null;
  kind?: string;
  question?: string;
  /** The user changed what Job Catcher put in. */
  changed?: boolean;
  empty?: boolean;
  required?: boolean;
}

const KINDS = new Set<string>(ORIGIN_KINDS);
const str = (v: unknown, n = 200) => (typeof v === "string" ? v.slice(0, n) : "");

/** A given origin, checked: null when it isn't one. */
export function cleanOrigin(raw: unknown): Origin | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.kind !== "string" || !KINDS.has(r.kind)) return null;
  const out: Origin = { kind: r.kind as OriginKind };
  const site = str(r.site, 120).trim();
  if (site) out.site = site;
  if (typeof r.answered_at === "number" && Number.isFinite(r.answered_at)) out.answered_at = r.answered_at;
  else if (typeof r.answered_at === "string" && !Number.isNaN(Date.parse(r.answered_at))) out.answered_at = r.answered_at.slice(0, 40);
  const detail = str(r.detail, 200).trim();
  if (detail) out.detail = detail;
  return out;
}

const LETTER = /\bcover\b|\bletter\b|motivation/i;

/**
 * The origin of one box. What the user did last wins (changed, typed, left
 * empty); then the fill's own `origin`; else it's worked out from the fill
 * entry's `source` and the matcher's layer.
 */
export function originOf(b: SourceFacts): Origin | null {
  const given = cleanOrigin(b.origin);
  const filled = !!b.source || !!given;
  if (b.empty) return b.required ? { kind: "left_for_you" } : null;
  if (!filled || b.changed) {
    // An AI draft the user edited stays an AI draft, edited.
    if (given && (given.kind === "ai_draft" || given.kind === "ai_draft_edited") && b.changed) return { ...given, kind: "ai_draft_edited" };
    return { kind: "you_typed" };
  }
  if (given) return given;
  if (b.kind === "file") return { kind: LETTER.test(b.question || "") ? "letter" : "resume" };
  if (b.layer === "meaning") return { kind: "your_answer" };
  if (b.source === "ai" || b.layer === "ai") return { kind: "ai_guess" };
  if (b.source === "learned" || b.source === "site") return { kind: "your_answer" };
  return { kind: "profile" };
}

/** A date for a chip: "Dec 3, 2026", or "" when there's none. */
export function shortDate(at: number | string | undefined): string {
  if (at == null || at === "") return "";
  // (A time with no zone is the app's UTC, never this computer's own: 091.)
  const d = new Date(instantOf(at));
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

// How a profile answer got there (the app's answer source), in plain words.
const PROFILE_FROM: Record<string, string> = {
  you: "Profile, from your answers",
  form: "Profile, from your answers",
  resume: "Profile, from your résumé",
  import: "Profile, from your old profile",
  account: "Profile, from your account",
  claude: "Profile, from a chat with Claude",
  derived: "Profile, worked out from your answers",
  restore: "Profile, restored by you",
};

/** The chip's words. */
export function chipFor(o: Origin | null): string {
  if (!o) return "";
  switch (o.kind) {
    case "profile":
      // 091 FR-401: how it got into the profile, in plain words (never the raw code).
      return PROFILE_FROM[o.detail || ""] || "Your profile";
    case "your_answer": {
      const when = shortDate(o.answered_at);
      // 091 FR-402: "Your answer on Chime (Greenhouse)", never a raw host.
      const where = o.site ? siteName(o.site) || o.site : "";
      if (where) return when ? `Your answer on ${where} (${when})` : `Your answer on ${where}`;
      return when ? `Your earlier answer (${when})` : "Your earlier answer";
    }
    case "ai_guess":
      return "AI guess";
    case "ai_draft":
      return "AI draft";
    case "ai_draft_edited":
      return "AI draft, edited";
    case "resume":
      return "Résumé";
    case "letter":
      return "Cover letter";
    case "you_typed":
      return "Typed by you";
    case "left_for_you":
      return "Left for you";
  }
}

/** A guess: something to check before Submit. */
export function isGuess(o: Origin | null, sure = true): boolean {
  if (!o) return false;
  return o.kind === "ai_guess" || o.kind === "your_answer" || o.kind === "left_for_you" || o.kind === "ai_draft" || !sure;
}

/** The chip's tone: guesses stand out. */
export function chipTone(o: Origin | null, sure = true): "guess" | "you" | "plain" {
  if (isGuess(o, sure)) return "guess";
  if (o?.kind === "you_typed" || o?.kind === "ai_draft_edited") return "you";
  return "plain";
}

export interface ReviewBox {
  id: string;
  frame: number;
  question: string;
  shown_value: string;
  origin: Origin | null;
  sure: boolean;
  required: boolean;
  empty: boolean;
  ai_seen_ref?: number;
  verdict?: "right" | "not_same";
  /** 087 PR 4: the pair a reused answer came from (never its value). */
  pair?: { field_key: string; wording?: string };
  /** The profile key a profile fill took ("phone"). */
  profile_key?: string;
  /** The box's fingerprint (question + kind, hashed). */
  fp?: string;
  /** The fill entry's source (profile, learned, pair, …). */
  source?: string;
  /** 090 FR-605: why it's to check ("The page changed it to …"). */
  why?: string;
}
export interface ReviewPage {
  id?: string;
  url: string;
  title: string;
  step: string;
  partly_seen?: boolean;
  boxes: ReviewBox[];
  ai_seen?: unknown;
}
export interface ReviewRecord {
  key: string;
  started_at: number;
  updated_at: number;
  /** The page the tab shows now. */
  current?: string;
  pages: ReviewPage[];
}

export interface ReviewRow extends ReviewBox {
  /** 1-based page number. */
  page: number;
  /** The row's page is the one on show now. */
  onShow: boolean;
  pageTitle: string;
  chip: string;
  guess: boolean;
}

/**
 * The review's rows: guesses first (AI guesses, the user's earlier answers,
 * unsure fills, boxes left for the user), then the rest; each part in page
 * order. Every box of every page, nothing dropped.
 */
export function reviewRows(rec: ReviewRecord | null | undefined): ReviewRow[] {
  if (!rec || !Array.isArray(rec.pages)) return [];
  const rows: ReviewRow[] = [];
  rec.pages.forEach((p, i) => {
    for (const b of p.boxes || []) {
      rows.push({ ...b, page: i + 1, onShow: !!p.id && p.id === rec.current, pageTitle: p.title || p.step || `Page ${i + 1}`, chip: chipFor(b.origin), guess: isGuess(b.origin, b.sure) });
    }
  });
  return [...rows.filter((r) => r.guess), ...rows.filter((r) => !r.guess)];
}

/** How many boxes, and how many are guesses to check. */
export function reviewCounts(rec: ReviewRecord | null | undefined): { boxes: number; guesses: number; pages: number; partly: boolean } {
  const rows = reviewRows(rec);
  return { boxes: rows.length, guesses: rows.filter((r) => r.guess).length, pages: rec?.pages?.length || 0, partly: !!rec?.pages?.some((p) => p.partly_seen) };
}

// ── 087 PR 4: what the review list can teach ─────────────────────────────

/** A pair of the user's (GET /v1/answers/answer-once/pairs). Never a value. */
export interface OncePair {
  id: string;
  question: string;
  field_key: string;
  verdict: "same" | "different";
  by: "ai" | "you";
  updated_at: string | null;
}

const MASKS = new Set(["••••", "(your saved answer)"]);
const plain = (s: unknown) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .slice(0, 200);

/**
 * The user's own "same" link that filled this row, or null: a row Job
 * Catcher filled (not typed, not empty) whose question is the wording the
 * user said "Use it" for. Its chip says "Filled because you said same on
 * <date>", with Undo.
 */
export function sameLinkFor(row: Pick<ReviewBox, "question" | "origin" | "empty">, pairs: OncePair[] | null | undefined): OncePair | null {
  if (!row || row.empty || !row.origin || row.origin.kind === "you_typed" || row.origin.kind === "left_for_you") return null;
  const q = plain(row.question);
  if (!q) return null;
  return (pairs || []).find((p) => p.verdict === "same" && p.by === "you" && plain(p.question) === q) || null;
}

export type AnswerOffer =
  | { kind: "everywhere"; label: string; field_key: string }
  | { kind: "profile_field"; label: string; field_key: string }
  | { kind: "profile"; label: string; key: string };

/**
 * A row the user changed after Job Catcher filled it: what to offer, only
 * ever on the user's tap (FR-20: read-back never overwrites a profile
 * value). A custom answer → "Use this new answer everywhere?"; a profile
 * field → "Update your profile?". Nothing for an empty or masked row.
 */
export function answerOffer(row: Pick<ReviewBox, "origin" | "shown_value" | "empty" | "pair" | "profile_key">): AnswerOffer | null {
  if (!row || row.empty || row.origin?.kind !== "you_typed") return null;
  const v = String(row.shown_value || "").trim();
  if (!v || MASKS.has(v)) return null;
  const key = row.pair?.field_key || "";
  if (key.startsWith("custom.")) return { kind: "everywhere", label: "Use this new answer everywhere?", field_key: key };
  if (key) return { kind: "profile_field", label: "Update your profile?", field_key: key };
  if (row.profile_key) return { kind: "profile", label: "Update your profile?", key: row.profile_key };
  return null;
}
