// Quick answers (spec 060 B): the questions a fill left for the user, one
// card at a time. PURE (no chrome.*, no React): which questions get a card,
// what each card shows, what is asked of the AI and what "Use all" may fill.
// Unit-tested in test/quick-cards-060b.spec.js.
//
// A card is the same row as in "Need you" (same data, another view). A hint
// or a suggestion only ever marks a choice: nothing is filled without a tap.
import { tapChoices } from "./choices";
import type { CardAi, FillNeed } from "./store";
import { refusedQuestion } from "../../../src/background/essayDraft.js";
import { refusedForAi } from "../../../src/background/aiAnswer.js";

export type { CardAi };

/** Profile answers "Add to profile" can save (the profile's own fields), by their words. */
export const PROFILE_LABELS: Record<string, string> = {
  first_name: "First name",
  middle_name: "Middle name",
  preferred_name: "Preferred name",
  last_name: "Last name",
  phone: "Phone",
  address_line1: "Address",
  address_line2: "Address line 2",
  city: "City",
  state: "State",
  postal_code: "ZIP / postal code",
  country: "Country",
  linkedin_url: "LinkedIn",
  github_url: "GitHub",
  portfolio_url: "Website",
  authorized_to_work: "Authorized to work",
  requires_sponsorship: "Needs sponsorship",
  willing_to_relocate: "Willing to relocate",
  desired_salary: "Desired salary",
  notice_period: "Notice / start",
  over_18: "18 or older",
  citizen: "Citizen of your country",
  based_in_country: "Live in your country",
};
/** The profile's Yes / No answers. */
export const BOOL_PROFILE = new Set(["authorized_to_work", "requires_sponsorship", "willing_to_relocate", "over_18", "citizen", "based_in_country"]);

/** The kinds of question whose choices show as taps. */
export const CHOICE_KINDS = new Set(["select", "radio", "buttons", "combobox", "checkbox_list"]);

/**
 * A suggestion, as the background hands it over. The app only said which
 * earlier question of the user's asks the same (it never sees an answer);
 * the answer, the choice to mark and `sure` were worked out on this
 * computer from the user's own copy (src/autofill/classify/suggestHint.js).
 */
export interface AiSuggestion {
  /** What the user answered to the earlier question. */
  answer: string;
  /** The choice that means it (the strict mapper), or the text to offer; null: say the answer only, the user taps. */
  pick: string | null;
  from_question: string;
  /** Both wordings say the same words, nothing clashes, and `pick` is a strict match. Never the AI's word. */
  sure: boolean;
}

/**
 * What a card shows under its choices. `how`: "kept" — the user's own answer
 * to this question, which no choice here matched; "near" — their answer to a
 * similar question; "ai" — their answer to the earlier question the app's AI
 * matched this one to. `sure`: may be part of "Use all" — decided by rules
 * alone (the same words asked, a strict match of the answer), never by the AI.
 */
export interface CardHint {
  how: "kept" | "near" | "ai";
  answer: string;
  question?: string;
  sure?: boolean;
}

/**
 * How a card's answer goes in. "answer": the box is fixed and the answer
 * kept (Need you's own path). "own": a personal question with choices — the
 * user's tap picks that very choice and is kept as their own answer.
 * "profile": a box the profile should answer — saved to the profile, then
 * filled.
 */
export type CardMode = "answer" | "own" | "profile";

export interface Card {
  /** frame + box: the same key as its row in Need you. */
  key: string;
  need: FillNeed;
  mode: CardMode;
  /** The choices to tap ([] = a box to type in). */
  choices: string[];
  hint: CardHint | null;
  /** The choice the hint points at (marked, never chosen), or the text it offers. */
  pick: string | null;
  /** 071 C: the AI's reading (optional: a card renders the same without it). */
  ai?: CardAi;
  /** 071 C: "ai_guess" — the AI filled this box (check it); "ai_disagrees" — the rules filled it, the AI read it differently. */
  flag?: "ai_guess" | "ai_disagrees";
  /** 071 C: the choice (or text) the AI picked, when it is one of this card's; it carries the "AI's guess" chip. */
  aiPick?: string | null;
}

/** How long a card's Undo stays after a tap or a typed answer (071 C). */
export const UNDO_MS = 6000;

export const cardKey = (n: { frameId: number; id: string }) => `${n.frameId}:${n.id}`;

const fold = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

// Never answered from a card: only on the page (a code, an agreement, an
// essay, a file, the site's own reading, rows to add there).
const NO_CARD = new Set(["secret", "consent", "essay", "check_entry", "add_entries", "choose_files", "choose_job", "not_added"]);

/**
 * "Write it for me" (086 B): an essay box gets a draft action on its row
 * (still no card: a draft is never put in by itself). Never on a box whose
 * words say pay, work rights, checks, age, self-ID, health, a gap or a
 * conviction to explain, or a signature (the app refuses them too).
 */
export function draftAction(need: FillNeed): boolean {
  return need.reason === "essay" && need.kind !== "file" && !refusedQuestion(need.label);
}

// Never "Use AI" (087 US8): a code, a self-ID, a legal or personal box, an
// agreement, the site's own reading, rows to add, files.
const NO_AI = new Set(["secret", "sensitive", "consent", "essay", "check_entry", "add_entries", "choose_files", "choose_job", "not_added", "never_fill", "confirm_sensitive", "other_person"]);
const NO_AI_KINDS = new Set(["file", "password", "unknown", "unknown_choice", "section"]);
// 090 FR-209: a tick box is an agreement or a pick, never a draft.
const NO_USE_AI_KINDS = new Set([...NO_AI_KINDS, "checkbox"]);

/**
 * "Use AI" (087 US8): any question row but an essay's (that one has "Write a
 * draft"), a personal one (`personal` must be said false: an older page
 * reader that doesn't say is never asked about), a self-ID one, and one whose
 * words or choices are refused (pay, work rights, checks, age, self-ID,
 * health, secrets, contact details, signatures). The app refuses them too.
 */
export function aiAction(need: FillNeed): boolean {
  if (draftAction(need) || NO_AI.has(need.reason) || NO_USE_AI_KINDS.has(need.kind)) return false;
  if (need.personal !== false || need.only_you || need.own_ok) return false;
  // 090 FR-209: a row that already offers the user's own answer (saved, kept or near) needs no AI.
  if (need.saved || need.hint?.answer || need.choices?.length) return false;
  // How the user heard, an acknowledgement ("Please double-check…"), pay, work rights…: the app's own list (090 FR-205).
  return !refusedForAi(need.label, CHOICE_KINDS.has(need.kind) ? need.options || [] : []);
}

// A box asking for a part of a past job or a school, when the page's
// sections weren't told apart (087 US9).
const HISTORY_WORDS = /\b(employer|company|job title|position|school|university|college|degree|major|field of study|responsibilit\w*|duties|accomplishment\w*|start date|end date|dates? (?:worked|attended|employed|of employment))\b/i;
const NO_HISTORY = new Set(["secret", "sensitive", "consent", "check_entry", "add_entries", "choose_files", "choose_job", "not_added", "never_fill", "confirm_sensitive", "other_person"]);

/**
 * The résumé help (087 US9): the left boxes of an "enter your résumé" page.
 * Shown when one sits in a job or school block (the fill said so), or two or
 * more read as one ("Employer", "Degree"…).
 */
export function historyNeeds(needs: readonly FillNeed[]): FillNeed[] {
  const ok = needs.filter((n) => !NO_HISTORY.has(n.reason) && !NO_AI_KINDS.has(n.kind) && n.kind !== "checkbox" && !n.only_you);
  const placed = ok.filter((n) => n.section === "job" || n.section === "education");
  const worded = ok.filter((n) => !n.section && HISTORY_WORDS.test(n.label));
  if (!placed.length && worded.length < 2) return [];
  return [...placed, ...worded];
}

/** How this question is answered from a card, or null: no card (it's answered on the page). */
export function cardMode(need: FillNeed): CardMode | null {
  if (NO_CARD.has(need.reason) || need.kind === "file") return null;
  if (need.reason === "no_data" && !!need.key && need.key in PROFILE_LABELS) return "profile";
  // A personal question: only with its choices listed, as the user's own tap.
  if (need.own_ok) return CHOICE_KINDS.has(need.kind) && tapChoices(need.options).length ? "own" : null;
  if (need.only_you || need.reason === "sensitive") return null;
  return "answer";
}

function choicesOf(need: FillNeed, mode: CardMode): string[] {
  if (mode === "profile") return BOOL_PROFILE.has(need.key || "") ? ["Yes", "No"] : need.kind === "select" || need.kind === "radio" ? tapChoices(need.options) : [];
  return CHOICE_KINDS.has(need.kind) ? tapChoices(need.options) : [];
}

/** The choice that says exactly this (case and spaces aside), or null: never a near one. */
export function sameChoice(choices: readonly string[], answer: string): string | null {
  const want = fold(answer);
  return (want && choices.find((c) => fold(c) === want)) || null;
}

/**
 * The cards, in Need you's order. A local hint (the user's own kept answer)
 * comes before a suggestion; a suggestion marks a choice only when the
 * strict mapper found it among this card's.
 */
export function buildCards(needs: readonly FillNeed[], ai: Record<string, AiSuggestion> = {}): Card[] {
  const cards: Card[] = [];
  for (const need of needs) {
    const mode = cardMode(need);
    if (!mode) continue;
    const key = cardKey(need);
    const choices = choicesOf(need, mode);
    let hint: CardHint | null = null;
    let pick: string | null = null;
    const local = need.hint?.answer ? need.hint : null;
    const s = !local && mode === "answer" && need.personal === false ? ai[key] : undefined;
    if (local) {
      pick = choices.length ? sameChoice(choices, local.answer) : mode === "profile" ? null : local.answer;
      // Sure: a near wording that says the same words, and the very answer (that choice, or the text).
      const sure = local.how === "near" && !!local.same && !!pick && mode === "answer";
      hint = { how: local.how === "kept" ? "kept" : "near", answer: local.answer, ...(local.question ? { question: local.question } : {}), ...(sure ? { sure } : {}) };
    } else if (s?.answer) {
      // The choice the strict mapper found — only when it really is one of this card's.
      pick = choices.length ? (s.pick && choices.includes(s.pick) ? s.pick : null) : s.answer;
      hint = { how: "ai", answer: s.answer, question: s.from_question, ...(s.sure && pick ? { sure: true } : {}) };
    }
    // 071 C: the AI's reading, only for a card nothing else marks (the user's own answers win).
    let aiPick: string | null = null;
    if (need.ai && mode !== "profile") {
      aiPick = choices.length ? (need.ai.pick && choices.includes(need.ai.pick) ? need.ai.pick : null) : need.ai.text?.trim() || null;
    }
    const flag = need.flag === "ai_guess" || need.flag === "ai_disagrees" ? need.flag : undefined;
    if (!hint && mode !== "profile") {
      // What the box holds (a flagged row): kept by "Keep". Else the AI's guess, marked, never filled.
      const held = flag && need.value?.trim() ? (choices.length ? sameChoice(choices, need.value) : need.value.trim()) : null;
      pick = held ?? (flag === "ai_disagrees" ? null : aiPick);
    }
    // (091 climb 2) A one-tap suggestion with no earlier question behind it (the
    // résumé's years, the profile's "would you relocate"): its choice is
    // marked "suggested", so the note above the choices says which one it means.
    if (!hint && !pick && !flag && mode === "answer" && need.saved && choices.length) pick = sameChoice(choices, need.saved);
    cards.push({ key, need, mode, choices, hint, pick, ...(need.ai ? { ai: need.ai, aiPick } : {}), ...(flag ? { flag } : {}) });
  }
  return cards;
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * The small line under a card's choices, in plain words. `marked`: one of
 * the choices is marked (or the text is offered); else the answer is said
 * and the user taps the choice that means it.
 */
/**
 * The line under a question that says why it's the user's (091 review).
 * "How did you hear about us?": with an earlier answer on offer (a hint or
 * an answer-once card) that card says it all, so the bare "isn't known
 * here" line is dropped; with an earlier answer no choice here says, that
 * answer is said, with what to do. Anything else: its own note.
 */
export function whyLine(need: { key?: string; note?: string; earlier?: string; hint?: { answer?: string } | null; once?: unknown }): string {
  const heard = need.key === "how_heard" || !!need.earlier || (need.note || "").startsWith("Where you found this job isn't known here");
  if (!heard) return need.note || "";
  if (need.hint?.answer || need.once) return "";
  if (need.earlier) return `You said “${cut(need.earlier, 80)}” before. No choice here says exactly that: pick the one that means it.`;
  return need.note || "";
}

export function hintLine(hint: CardHint, marked = true): string {
  const q = hint.question ? cut(hint.question, 90) : "";
  const a = cut(hint.answer, 80);
  if (hint.how === "kept") return `You answered “${a}” before`;
  if (hint.how === "ai") return marked ? `It matched this to your answer to “${q}”.` : `You answered “${a}” to “${q}”: tap the choice that means it`;
  return q ? `From your answer to “${q}”` : `You answered “${a}” to a similar question`;
}

/** Where a tap's answer came from, for the fill record: a suggestion, the user's earlier answer, or just theirs. */
export function viaOf(card: Card, value: string): "ai" | "hint" | undefined {
  if (!card.hint && card.aiPick && fold(card.aiPick) === fold(value)) return "ai";
  if (!card.hint || !card.pick || fold(card.pick) !== fold(value)) return undefined;
  return card.hint.how === "ai" ? "ai" : "hint";
}

/** What "Use all" may fill: only cards whose hint is sure (by rules, never the AI's word), each with the one answer it marks. */
export function sureCards(cards: readonly Card[]): Card[] {
  return cards.filter((c) => !!c.hint?.sure && !!c.pick);
}

/**
 * The questions to ask the AI about: a plain card with no hint of its own,
 * marked not personal by the page reader (a reader too old to say is never
 * asked about). The background checks again and sends at most 20.
 */
export function toAsk(cards: readonly Card[]): { id: string; question: string; options: string[]; widget: string; personal: boolean }[] {
  return cards
    // 071 C: a box the sealed AI pass already read is never asked again.
    .filter((c) => c.mode === "answer" && !c.need.hint && c.need.personal === false && !c.need.ai && !c.need.flag)
    .map((c) => ({ id: c.key, question: c.need.label, options: c.choices, widget: c.need.kind, personal: false }));
}

/** Where the deck is: the card's key (it stays put while others are answered) and its place. */
export interface DeckState {
  key: string | null;
  index: number;
}
export type DeckAction = { type: "sync"; keys: string[] } | { type: "next"; keys: string[] } | { type: "prev"; keys: string[] };

/**
 * The deck's place. "sync" (the cards changed): the same card when it's
 * still open; when it was answered, the one that took its place — the next
 * one. "next" / "prev" go round.
 */
export function deckReducer(state: DeckState, action: DeckAction): DeckState {
  const keys = action.keys;
  if (!keys.length) return { key: null, index: 0 };
  const at = state.key ? keys.indexOf(state.key) : -1;
  let index = at >= 0 ? at : Math.min(state.index, keys.length - 1);
  if (action.type === "next") index = (index + 1) % keys.length;
  if (action.type === "prev") index = (index - 1 + keys.length) % keys.length;
  return keys[index] === state.key && index === state.index ? state : { key: keys[index], index };
}

/** A key pressed on the deck: 1-9 pick a choice button, → skips. Never while typing in a box, never a key held down. */
export function keyAction(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; repeat?: boolean }, card: Card | null, typing: boolean, buttons: number): { type: "pick"; value: string } | { type: "skip" } | null {
  if (!card || typing || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === "ArrowRight") return { type: "skip" };
  if (/^[1-9]$/.test(e.key)) {
    const i = Number(e.key) - 1;
    return i < Math.min(buttons, card.choices.length) ? { type: "pick", value: card.choices[i] } : null;
  }
  return null;
}

const BASIS: Record<CardAi["basis"], string> = { resume: "your résumé", posting: "the job posting", profile: "your profile" };

/**
 * The line under an AI's guess (071 C), in plain words: what it read, from
 * where — or that it isn't sure.
 */
export function aiLine(card: Card): string {
  const ai = card.ai;
  if (!ai) return "";
  const quote = ai.evidence.trim();
  if (card.flag === "ai_disagrees") {
    const other = card.aiPick || ai.text || ai.pick || "";
    return other ? `The AI read this differently: “${cut(other, 80)}”${quote ? `, from ${BASIS[ai.basis]}: “${cut(quote, 160)}”` : ""}.` : "";
  }
  if (quote) return `From ${BASIS[ai.basis]}: “${cut(quote, 160)}”${ai.sure ? "" : ". Not sure: check it."}`;
  return "The AI isn't sure about this one: check it.";
}

/** What "Keep" keeps on a flagged card: what the box holds now (the user's own from now on). */
export function keepValue(card: Card): string | null {
  if (!card.flag) return null;
  return card.need.value?.trim() || card.pick || null;
}
