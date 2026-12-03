/**
 * Staying signed in (spec 052).
 *
 * Supabase hands out a new refresh token each time the session is refreshed,
 * and an old one works only briefly. Two refreshes with the same token (two
 * tabs waking at once, a refresh whose answer was lost) get "Invalid Refresh
 * Token: Already Used" for the loser, and supabase-js then clears the shared
 * session, signing EVERY tab out, even the one whose refresh just worked.
 *
 * So the app never takes a sign-out it didn't ask for at face value:
 * - `recoverSession()` (one at a time, shared by every caller) first re-reads
 *   the session (another tab may have saved a fresh one), then puts back the
 *   newest session this tab saw, while its access token still works.
 * - `signOutOnPurpose()` marks the user's own Sign out in shared storage
 *   BEFORE signing out, so no tab (this one after its reload, or any other)
 *   ever puts that session back. Only a real sign-in clears the mark
 *   (`markSignedIn()`, from the sign-in pages).
 * - `freshToken()` is one refresh at a time, for a request the server refused.
 */
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

/** Shared by every tab of this app (localStorage), kept across reloads. */
export const SIGNED_OUT_KEY = "je:signed-out";

let lastGood: Pick<Session, "access_token" | "refresh_token" | "expires_at"> | null = null;
let recovering: Promise<Session | null> | null = null;
let refreshing: Promise<string | null> | null = null;
let watching: SupabaseClient | null = null;

/** Seconds before expiry an access token still counts as usable. */
const MARGIN_S = 10;

function stillValid(s: { expires_at?: number } | null): boolean {
  return !!s?.expires_at && s.expires_at - MARGIN_S > Date.now() / 1000;
}

/** The user signed out on purpose, in this tab or another. */
export function signedOutOnPurpose(): boolean {
  try {
    return localStorage.getItem(SIGNED_OUT_KEY) !== null;
  } catch {
    return false;
  }
}

function setMark(on: boolean): void {
  try {
    if (on) localStorage.setItem(SIGNED_OUT_KEY, String(Date.now()));
    else localStorage.removeItem(SIGNED_OUT_KEY);
  } catch {
    // Storage blocked: this tab's own memory (lastGood = null) still holds.
  }
}

/** A real sign-in (password, sign-up, GitHub, a reset link): sessions may be
 * kept and put back again. Call only from the sign-in pages. */
export function markSignedIn(session?: Session | null): void {
  setMark(false);
  if (session) remember(session);
}

function remember(session: Session): void {
  lastGood = {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at,
  };
}

/** Remember every session this tab sees, once per client. */
export function watchSession(client: SupabaseClient = createClient()): void {
  if (watching === client) return;
  watching = client;
  client.auth.onAuthStateChange((_event, session) => {
    // Never remember a session after a Sign out: it must never come back.
    if (session && !signedOutOnPurpose()) remember(session);
  });
  // Another tab signed out on purpose: forget the session this tab saw too,
  // so a later race can never bring that one back.
  try {
    window.addEventListener("storage", (e) => {
      if (e.key === SIGNED_OUT_KEY && e.newValue !== null) lastGood = null;
    });
  } catch {
    // no window (tests without a DOM)
  }
}

/**
 * The user pressed Sign out: no tab recovers from that one. The mark goes
 * down first; if the server couldn't be told (offline), it tries once more,
 * and says so (`false`) so the caller can tell the user. This device is
 * signed out either way (supabase-js clears it locally).
 */
export async function signOutOnPurpose(client: SupabaseClient = createClient()): Promise<boolean> {
  setMark(true);
  lastGood = null;
  try {
    const { error } = await client.auth.signOut();
    if (!error) return true;
    const again = await client.auth.signOut();
    return !again.error;
  } catch {
    return false;
  }
}

/** The session after an unexpected sign-out, or null when it's really gone. */
export function recoverSession(client: SupabaseClient = createClient()): Promise<Session | null> {
  if (signedOutOnPurpose()) return Promise.resolve(null);
  recovering ??= (async () => {
    const { data } = await client.auth.getSession();
    if (data.session) return data.session;
    // Put back the newest session this tab saw, while it still works:
    // its refresh token is the one the server holds now.
    const keep = lastGood;
    if (!keep || !stillValid(keep) || signedOutOnPurpose()) return null;
    const { data: restored, error } = await client.auth.setSession({
      access_token: keep.access_token,
      refresh_token: keep.refresh_token,
    });
    return error ? null : restored.session;
  })()
    .catch(() => null)
    .finally(() => {
      recovering = null;
    });
  return recovering;
}

/**
 * A new access token after the server said 401: one refresh at a time,
 * whoever asks. Null when there's no way back (signed out).
 */
export function freshToken(client: SupabaseClient = createClient()): Promise<string | null> {
  if (signedOutOnPurpose()) return Promise.resolve(null);
  refreshing ??= (async () => {
    const { data, error } = await client.auth.refreshSession();
    if (!error && data.session) return data.session.access_token;
    // Lost a race to another tab: its session is the one to use.
    return (await recoverSession(client))?.access_token ?? null;
  })()
    .catch(() => null)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/** For tests: forget everything (`keepMark`: as a page reload does). */
export function resetSessionState({ keepMark = false } = {}): void {
  lastGood = null;
  recovering = null;
  refreshing = null;
  watching = null;
  if (!keepMark) setMark(false);
}
