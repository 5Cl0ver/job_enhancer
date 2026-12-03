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
 * - `signOutOnPurpose()` marks the user's own Sign out, which is never undone.
 * - `freshToken()` is one refresh at a time, for a request the server refused.
 */
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";

let lastGood: Pick<Session, "access_token" | "refresh_token" | "expires_at"> | null = null;
let leaving = false;
let recovering: Promise<Session | null> | null = null;
let refreshing: Promise<string | null> | null = null;
let watching: SupabaseClient | null = null;

/** Seconds before expiry an access token still counts as usable. */
const MARGIN_S = 10;

function stillValid(s: { expires_at?: number } | null): boolean {
  return !!s?.expires_at && s.expires_at - MARGIN_S > Date.now() / 1000;
}

/** Remember every session this tab sees, once per client. */
export function watchSession(client: SupabaseClient = createClient()): void {
  if (watching === client) return;
  watching = client;
  client.auth.onAuthStateChange((_event, session) => {
    if (session) {
      leaving = false;
      lastGood = {
        access_token: session.access_token,
        refresh_token: session.refresh_token,
        expires_at: session.expires_at,
      };
    }
  });
}

/** The user pressed Sign out: no recovering from that one. */
export async function signOutOnPurpose(client: SupabaseClient = createClient()): Promise<void> {
  leaving = true;
  lastGood = null;
  await client.auth.signOut();
}

/** The session after an unexpected sign-out, or null when it's really gone. */
export function recoverSession(client: SupabaseClient = createClient()): Promise<Session | null> {
  recovering ??= (async () => {
    try {
      if (leaving) return null;
      const { data } = await client.auth.getSession();
      if (data.session) return data.session;
      // Put back the newest session this tab saw, while it still works:
      // its refresh token is the one the server holds now.
      const keep = lastGood;
      if (!keep || !stillValid(keep)) return null;
      const { data: restored, error } = await client.auth.setSession({
        access_token: keep.access_token,
        refresh_token: keep.refresh_token,
      });
      return error ? null : restored.session;
    } catch {
      return null;
    } finally {
      recovering = null;
    }
  })();
  return recovering;
}

/**
 * A new access token after the server said 401: one refresh at a time,
 * whoever asks. Null when there's no way back (signed out).
 */
export function freshToken(client: SupabaseClient = createClient()): Promise<string | null> {
  refreshing ??= (async () => {
    try {
      if (leaving) return null;
      const { data, error } = await client.auth.refreshSession();
      if (!error && data.session) return data.session.access_token;
      // Lost a race to another tab: its session is the one to use.
      return (await recoverSession(client))?.access_token ?? null;
    } catch {
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** For tests: forget everything. */
export function resetSessionState(): void {
  lastGood = null;
  leaving = false;
  recovering = null;
  refreshing = null;
  watching = null;
}
