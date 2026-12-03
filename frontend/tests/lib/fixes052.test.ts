/**
 * Spec 052 pure pieces: local-day dates, the Remote tag, the cover-letter
 * dropdown's groups, staying signed in. Invented data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));

import { localDay, serverDate, serverTime } from "@/lib/dates";
import { groupLetters, RECENT_LETTERS } from "@/lib/jobFiles";
import { saysHybrid, showsRemote } from "@/lib/workplace";
import {
  SIGNED_OUT_KEY,
  freshToken,
  markSignedIn,
  recoverSession,
  resetSessionState,
  signOutOnPurpose,
  watchSession,
} from "@/lib/session";
import type { CoverLetterItem } from "@/hooks/useCoverLetters";

describe("dates on the user's own day", () => {
  it("reads a time without a zone as UTC, not local", () => {
    expect(serverDate("2026-11-30T03:15:00")?.toISOString()).toBe("2026-11-30T03:15:00.000Z");
    expect(serverDate("2026-11-30T03:15:00+00:00")?.toISOString()).toBe("2026-11-30T03:15:00.000Z");
    expect(serverDate("2026-11-30T03:15:00Z")?.toISOString()).toBe("2026-11-30T03:15:00.000Z");
  });

  it("reads a plain date as that day here, never the day before", () => {
    const d = serverDate("2026-11-30")!;
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 10, 30]);
    expect(localDay("2026-11-30", { month: "short", day: "numeric" }, "en-US")).toBe("Nov 30");
  });

  it("shows the local calendar day of a UTC time", () => {
    const iso = "2026-12-01T03:00:00Z";
    const local = new Date(iso);
    const want = local.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    expect(localDay(iso, undefined, "en-US")).toBe(want);
    // The zone-less copy of the same time says the same day.
    expect(localDay("2026-12-01T03:00:00", undefined, "en-US")).toBe(want);
  });

  it("is empty or NaN for nothing", () => {
    expect(localDay(null)).toBe("");
    expect(localDay("not a date")).toBe("");
    expect(Number.isNaN(serverTime(undefined))).toBe(true);
  });
});

describe("Remote tag", () => {
  it("never tags a hybrid job Remote", () => {
    expect(showsRemote({ is_remote: true, title: "Data Analyst (Hybrid)", location: "Riverton, CO" })).toBe(false);
    expect(showsRemote({ is_remote: true, title: "Data Analyst", location: "Hybrid - Riverton, CO" })).toBe(false);
    expect(showsRemote({ is_remote: true, title: "Hybrid Cloud Engineer", location: "Remote" })).toBe(true);
    expect(showsRemote({ is_remote: false, title: "Data Analyst", location: "Remote" })).toBe(false);
    expect(saysHybrid("Analyst - Hybrid", "")).toBe(true);
  });
});

describe("cover-letter dropdown groups", () => {
  const letter = (id: string, day: number, job: string | null): CoverLetterItem => ({
    id,
    job_listing_id: job,
    job_title: "Analyst",
    company: "Bramblewood Outfitters",
    created_at: `2026-11-${String(day).padStart(2, "0")}T10:00:00Z`,
  });
  const many = Array.from({ length: 30 }, (_, i) => letter(`o${i}`, (i % 28) + 1, `other${i}`));

  it("puts this job's letters first, then the newest few, the rest behind Show all", () => {
    const mine = letter("m1", 2, "job1");
    const g = groupLetters([...many, mine], "job1", "", false);
    expect(g.thisJob.map((l) => l.id)).toEqual(["m1"]);
    expect(g.others).toHaveLength(RECENT_LETTERS);
    expect(g.hidden).toBe(30 - RECENT_LETTERS);
    // Newest first.
    const times = g.others.map((l) => Date.parse(l.created_at));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it("keeps the picked letter in, and shows everything on Show all", () => {
    const oldest = many.reduce((a, b) => (a.created_at < b.created_at ? a : b));
    const g = groupLetters(many, "job1", oldest.id, false);
    expect(g.others.some((l) => l.id === oldest.id)).toBe(true);
    expect(groupLetters(many, "job1", "", true)).toMatchObject({ hidden: 0 });
    expect(groupLetters(many, "job1", "", true).others).toHaveLength(30);
  });
});

describe("staying signed in", () => {
  type Listener = (event: string, session: unknown) => void;
  let listener: Listener;
  const auth = {
    onAuthStateChange: vi.fn((fn: Listener) => {
      listener = fn;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }),
    getSession: vi.fn(),
    setSession: vi.fn(),
    refreshSession: vi.fn(),
    signOut: vi.fn().mockResolvedValue({ error: null }),
  };
  const client = { auth } as never;
  const soon = () => Math.floor(Date.now() / 1000) + 3600;
  const fresh = { access_token: "a2", refresh_token: "r2", expires_at: soon() };

  beforeEach(() => {
    resetSessionState();
    vi.clearAllMocks();
    watchSession(client);
  });
  afterEach(() => resetSessionState());

  it("puts back the newest session after another tab's lost refresh wiped it", async () => {
    listener("TOKEN_REFRESHED", fresh);
    auth.getSession.mockResolvedValue({ data: { session: null } });
    auth.setSession.mockResolvedValue({ data: { session: fresh }, error: null });
    expect(await recoverSession(client)).toBe(fresh);
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: "a2", refresh_token: "r2" });
  });

  it("uses a session another tab already saved, without touching it", async () => {
    auth.getSession.mockResolvedValue({ data: { session: fresh } });
    expect(await recoverSession(client)).toBe(fresh);
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it("gives up when the session it saw has run out", async () => {
    listener("SIGNED_IN", { ...fresh, expires_at: Math.floor(Date.now() / 1000) - 5 });
    auth.getSession.mockResolvedValue({ data: { session: null } });
    expect(await recoverSession(client)).toBeNull();
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it("never undoes the user's own Sign out", async () => {
    listener("SIGNED_IN", fresh);
    await signOutOnPurpose(client);
    auth.getSession.mockResolvedValue({ data: { session: null } });
    expect(await recoverSession(client)).toBeNull();
    expect(await freshToken(client)).toBeNull();
    expect(auth.refreshSession).not.toHaveBeenCalled();
  });

  it("never puts back a session another tab signed out of, even if the server wasn't told", async () => {
    // This tab saw a working session; the other tab pressed Sign out while
    // offline (the server still knows the session) and reloaded.
    listener("SIGNED_IN", fresh);
    localStorage.setItem(SIGNED_OUT_KEY, "1");
    window.dispatchEvent(new StorageEvent("storage", { key: SIGNED_OUT_KEY, newValue: "1" }));
    auth.getSession.mockResolvedValue({ data: { session: null } });
    auth.setSession.mockResolvedValue({ data: { session: fresh }, error: null });
    expect(await recoverSession(client)).toBeNull();
    expect(await freshToken(client)).toBeNull();
    expect(auth.setSession).not.toHaveBeenCalled();
    expect(auth.refreshSession).not.toHaveBeenCalled();
    // A later sign-in clears the mark; the old session was forgotten, so even
    // then it never comes back.
    markSignedIn();
    expect(await recoverSession(client)).toBeNull();
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it("keeps the mark after this tab reloads, and recovers again after a real sign-in", async () => {
    await signOutOnPurpose(client);
    resetSessionState({ keepMark: true }); // this tab reloads
    watchSession(client);
    listener("TOKEN_REFRESHED", fresh); // a stray event: not remembered
    auth.getSession.mockResolvedValue({ data: { session: null } });
    expect(await recoverSession(client)).toBeNull();
    // Signed in again: recovery works (no stuck answer from before).
    markSignedIn(fresh as never);
    auth.setSession.mockResolvedValue({ data: { session: fresh }, error: null });
    expect(await recoverSession(client)).toBe(fresh);
  });

  it("tries Sign out again when the server can't be reached, and says so", async () => {
    auth.signOut.mockResolvedValueOnce({ error: new Error("offline") }).mockResolvedValueOnce({ error: new Error("offline") });
    expect(await signOutOnPurpose(client)).toBe(false);
    expect(auth.signOut).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(SIGNED_OUT_KEY)).not.toBeNull();
    auth.signOut.mockResolvedValue({ error: null });
    expect(await signOutOnPurpose(client)).toBe(true);
  });

  it("refreshes once for every request that hit a 401 at the same time", async () => {
    let done!: (v: unknown) => void;
    auth.refreshSession.mockReturnValue(new Promise((r) => (done = r)));
    const all = Promise.all([freshToken(client), freshToken(client), freshToken(client)]);
    done({ data: { session: fresh }, error: null });
    expect(await all).toEqual(["a2", "a2", "a2"]);
    expect(auth.refreshSession).toHaveBeenCalledTimes(1);
  });

  it("falls back to the saved session when its own refresh lost the race", async () => {
    auth.refreshSession.mockResolvedValue({
      data: { session: null },
      error: new Error("Invalid Refresh Token: Already Used"),
    });
    auth.getSession.mockResolvedValue({ data: { session: fresh } });
    expect(await freshToken(client)).toBe("a2");
  });
});
