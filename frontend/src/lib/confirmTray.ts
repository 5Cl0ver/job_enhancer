/**
 * "Waiting for your OK" (spec 048 B), the pure part: which cards to show.
 *
 * The server lists only requests still waiting. A request that times out
 * while the tray is open would just vanish, so the tray keeps the ones it has
 * seen and shows them greyed ("Timed out") until the user clears them.
 */

export interface TrayCard {
  confirm_id: string;
  summary: string;
  expires_at: string;
}

export interface Shown<T extends TrayCard> {
  card: T;
  expired: boolean;
}

/**
 * The cards to show, oldest first.
 * - `current`: what the server says is waiting now.
 * - `seen`: every card shown before (kept by the caller).
 * - `done`: confirmed, declined or cleared here: never shown again.
 * - `timedOut`: the server said it waited too long (410).
 */
export function trayCards<T extends TrayCard>(
  current: T[],
  seen: Map<string, T>,
  done: ReadonlySet<string>,
  timedOut: ReadonlySet<string>,
  now: number,
): Shown<T>[] {
  const live = new Set(current.map((c) => c.confirm_id));
  const out: Shown<T>[] = [];
  for (const card of current) {
    if (done.has(card.confirm_id)) continue;
    const expired = timedOut.has(card.confirm_id) || Date.parse(card.expires_at) <= now;
    out.push({ card, expired });
  }
  for (const [id, card] of seen) {
    if (live.has(id) || done.has(id)) continue;
    // Gone from the server after its time ran out: it timed out. (One gone
    // before then was answered elsewhere: `answeredElsewhere` moves it to
    // `done` when it disappears, so it never shows here.)
    if (timedOut.has(id) || Date.parse(card.expires_at) <= now) out.push({ card, expired: true });
  }
  return out.sort((a, b) => Date.parse(a.card.expires_at) - Date.parse(b.card.expires_at));
}

/**
 * Cards seen before that the server no longer lists while their time is
 * still ahead: answered elsewhere (another tab, the phone). The caller marks
 * them done at once, so they never come back as "Timed out" later.
 */
export function answeredElsewhere<T extends TrayCard>(
  current: T[],
  seen: Map<string, T>,
  timedOut: ReadonlySet<string>,
  now: number,
): string[] {
  const live = new Set(current.map((c) => c.confirm_id));
  return [...seen.values()]
    .filter(
      (c) => !live.has(c.confirm_id) && !timedOut.has(c.confirm_id) && Date.parse(c.expires_at) > now,
    )
    .map((c) => c.confirm_id);
}

/** "Mark Acme as applied" → "Mark Acme as applied?"; a sentence that already
 * ends ("Can't be done any more: …") stays as it is. */
export function asQuestion(summary: string): string {
  const s = summary.trim();
  if (/[.?!]$/.test(s) || /^can.?t be done/i.test(s)) return s;
  return `${s}?`;
}

/** "18 min left", "1 min left", or "" once it's past. */
export function timeLeft(expiresAt: string, now: number): string {
  const ms = Date.parse(expiresAt) - now;
  if (ms <= 0) return "";
  const min = Math.max(1, Math.round(ms / 60_000));
  return `${min} min left`;
}
