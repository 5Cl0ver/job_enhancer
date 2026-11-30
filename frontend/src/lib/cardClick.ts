/** A press on these starts their own action, never a drag or an open of the
 *  card (the title opens the job on a click but may start a drag: data-drag-ok). */
export const CARD_CONTROLS =
  "button, a, input, select, textarea, [role='button'], [contenteditable='true']";

/**
 * Does a click open the job card it bubbled up to (spec 044)? Only a click
 * really on the card: not on its own buttons and links, not while text is
 * selected, and not inside a dialog the card opened (a portal: React bubbles
 * its clicks through the card although it's elsewhere on the page).
 */
export function cardClickOpens(card: Element, target: EventTarget | null, selected = ""): boolean {
  if (!(target instanceof Node) || !card.contains(target)) return false;
  if (target instanceof Element && target.closest(CARD_CONTROLS)) return false;
  if (!(target instanceof Element) && target.parentElement?.closest(CARD_CONTROLS)) return false;
  return !selected;
}
