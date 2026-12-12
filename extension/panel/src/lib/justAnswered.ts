// "Just answered" (074): every answer given on a quick card keeps its Undo
// until the page changes — never a toast that a refill or the next card
// wipes after a few seconds. Kept per tab and per page load OUTSIDE the
// cards' component, so a remount (the panel redrawing while the page fills
// again) never loses it. PURE apart from React's subscription hook.
import * as React from "react";

/** One answer given on a card: the box, what went in, what it kept. `said`: how its Undo went. */
export interface JustAnswered {
  key: string;
  frameId: number;
  id: string;
  label: string;
  value: string;
  /** The kept answers this answer made (question keys), put back by Undo. */
  saved: string[];
  /** The account it was given under (its email, "" signed out): Undo is for that one only. */
  account: string;
  /** A profile card's answer: the profile field, what it held before (null: empty), and what went in. */
  profile?: { key: string; previous: string | number | boolean | null; answered: string | number | boolean | null };
  said?: string;
  at: number;
}

/** How many are shown: the newest first. */
export const JUST_MAX = 3;

type Held = { page: string; rows: JustAnswered[] };
const byTab = new Map<number, Held>();
const listeners = new Set<() => void>();
const EMPTY: JustAnswered[] = [];
const tell = () => listeners.forEach((l) => l());

/** This tab's answers on this page (a new page starts with none). */
export function justAnswered(tabId: number | null | undefined, page: string): JustAnswered[] {
  if (tabId == null) return EMPTY;
  const held = byTab.get(tabId);
  return held && held.page === page ? held.rows : EMPTY;
}

/** An answer went in: listed first (the same box answered again replaces its row). */
export function addAnswered(tabId: number, page: string, row: Omit<JustAnswered, "at">): void {
  const held = byTab.get(tabId);
  const rows = held && held.page === page ? held.rows : [];
  const next = [{ ...row, at: Date.now() }, ...rows.filter((r) => !(r.frameId === row.frameId && r.id === row.id) && !r.said)].slice(0, JUST_MAX);
  byTab.set(tabId, { page, rows: next });
  tell();
}

/** How its Undo went (the row stays, saying so, until the next answer or page). */
export function sayAnswered(tabId: number, page: string, row: JustAnswered, said: string): void {
  const held = byTab.get(tabId);
  if (!held || held.page !== page) return;
  byTab.set(tabId, { page, rows: held.rows.map((r) => (r === row || (r.frameId === row.frameId && r.id === row.id && r.at === row.at) ? { ...r, said } : r)) });
  tell();
}

/** Forget every tab's list (tests; a sign-out). */
export function resetAnswered(): void {
  byTab.clear();
  tell();
}

/** The list for this tab and page, following changes. */
export function useJustAnswered(tabId: number | null | undefined, page: string): JustAnswered[] {
  const subscribe = React.useCallback((l: () => void) => {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return React.useSyncExternalStore(subscribe, () => justAnswered(tabId, page));
}
