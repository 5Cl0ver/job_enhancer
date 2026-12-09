// Quick answers (spec 060 B): the questions a fill left for the user, one
// card at a time. PURE (no chrome.*, no React): which questions get a card,
// what each card shows, what is asked of the AI and what "Use all" may fill.
// Unit-tested in test/quick-cards-060b.spec.js.
//
// A card is the same row as in "Need you" (same data, another view). A hint
// or a suggestion only ever marks a choice: nothing is filled without a tap.
import { tapChoices } from "./choices";
import type { FillNeed } from "./store";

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

/** A suggestion from the app (`/v1/answers/suggest`), as the background hands it over. */
export interface AiSuggestion {
  answer: string;
  from_question: string;
  from_answer: string;
  source: "answer" | "profile";
  confidence: "high" | "medium";
}

/**
 * What a card shows under its choices. `how`: "kept" — the user's own answer
 * to this question, which no choice here matched; "near" — their answer to a
 * similar question; "ai" — a suggestion taken from their answer to `question`.
 * `sure`: confident enough for "Use all" (only ever an AI suggestion that is
 * word for word what they answered before).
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
}

export const cardKey = (n: { frameId: number; id: string }) => `${n.frameId}:${n.id}`;

const fold = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

// Never answered from a card: only on the page (a code, an agreement, an
// essay, a file, the site's own reading, rows to add there).
const NO_CARD = new Set(["secret", "consent", "essay", "check_entry", "add_entries", "choose_files", "not_added"]);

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
 * comes before an AI suggestion; a suggestion for a question with choices
 * counts only when it is one of them.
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
      hint = { how: local.how === "kept" ? "kept" : "near", answer: local.answer, ...(local.question ? { question: local.question } : {}) };
      pick = choices.length ? sameChoice(choices, local.answer) : mode === "profile" ? null : local.answer;
    } else if (s?.answer) {
      const choice = choices.length ? sameChoice(choices, s.answer) : s.answer;
      if (choice) {
        hint = { how: "ai", answer: choice, question: s.from_question, sure: s.confidence === "high" };
        pick = choice;
      }
    }
    cards.push({ key, need, mode, choices, hint, pick });
  }
  return cards;
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The small line under a card's choices, in plain words. */
export function hintLine(hint: CardHint): string {
  const q = hint.question ? cut(hint.question, 90) : "";
  if (hint.how === "kept") return `You answered “${cut(hint.answer, 80)}” before`;
  if (hint.how === "ai") return q ? `Suggested from your answer to “${q}”` : "Suggested from your profile";
  return q ? `From your answer to “${q}”` : `You answered “${cut(hint.answer, 80)}” to a similar question`;
}

/** Where a tap's answer came from, for the fill record: a suggestion, the user's earlier answer, or just theirs. */
export function viaOf(card: Card, value: string): "ai" | "hint" | undefined {
  if (!card.hint || !card.pick || fold(card.pick) !== fold(value)) return undefined;
  return card.hint.how === "ai" ? "ai" : "hint";
}

/** What "Use all" may fill: only cards whose suggestion is sure, each with the one answer it marks. */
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
    .filter((c) => c.mode === "answer" && !c.need.hint && c.need.personal === false)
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

/** A key pressed on the deck: 1-9 pick a choice button, → skips. Never while typing in a box. */
export function keyAction(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }, card: Card | null, typing: boolean, buttons: number): { type: "pick"; value: string } | { type: "skip" } | null {
  if (!card || typing || e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === "ArrowRight") return { type: "skip" };
  if (/^[1-9]$/.test(e.key)) {
    const i = Number(e.key) - 1;
    return i < Math.min(buttons, card.choices.length) ? { type: "pick", value: card.choices[i] } : null;
  }
  return null;
}
