// A question's choices as tap targets (spec 050): a few → one button each;
// many → a search box over them. Pure, so it's unit-tested
// (test/panel-choices-050e.spec.js).

/** At most this many choices show as buttons; more get a search box. */
export const TAP_MAX = 8;

// A list's "nothing chosen" row is never a choice.
const PLACEHOLDER = /^(select( one| an option)?|choose( one| an option)?|please (select|choose)( one)?|none selected|-+|…|\.\.\.)$/i;

/** The real choices, once each, in the list's order. */
export function tapChoices(options: readonly string[] | null | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of options || []) {
    const o = String(raw ?? "").trim();
    const key = o.toLowerCase();
    if (!o || PLACEHOLDER.test(o) || seen.has(key)) continue;
    seen.add(key);
    out.push(o);
  }
  return out;
}

/** Buttons for a few, a search for many, nothing for none. */
export function choiceMode(choices: readonly string[]): "none" | "buttons" | "search" {
  if (!choices.length) return "none";
  return choices.length <= TAP_MAX ? "buttons" : "search";
}

/** The choices a search shows: every word typed, anywhere in the choice. */
export function filterChoices(choices: readonly string[], query: string): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...choices];
  return choices.filter((c) => {
    const l = c.toLowerCase();
    return words.every((w) => l.includes(w));
  });
}
