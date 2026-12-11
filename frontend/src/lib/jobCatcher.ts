/**
 * Job Catcher, from the app's side (spec 019): where to download it, and how
 * the /connect page asks the Job Catcher in this same Chrome for its proof.
 *
 * Job Catcher's id is pinned by the "key" in its manifest, so it's the same on
 * every computer. The page can only reach it because Job Catcher lists this
 * app's address as allowed to (`externally_connectable`), and it only answers
 * with the proof for a Connect it started itself with exactly this code.
 */

export const JOB_CATCHER_ID: string =
  import.meta.env.VITE_JOB_CATCHER_ID || "jihebibpgbfpmponcpphjbgnppodffed";

/**
 * The Chrome Web Store copy's id (spec 057): the store gives its item its own
 * key, so its id differs from the zip's. Unset until the owner uploads it
 * (the id is on the item's page in the Developer Dashboard).
 */
export const STORE_JOB_CATCHER_ID: string = import.meta.env.VITE_JOB_CATCHER_STORE_ID || "";

/** The store listing's address (unlisted: only people with the link find it), when there is one. */
export const STORE_URL: string = import.meta.env.VITE_JOB_CATCHER_STORE_URL || "";

/** Every id a Job Catcher in this browser may have: the store copy's first. */
export function jobCatcherIds(): string[] {
  return [...new Set([STORE_JOB_CATCHER_ID, JOB_CATCHER_ID].filter((id) => /^[a-p]{32}$/.test(id)))];
}

/** Only while no version is known: "latest" can be a release that isn't Job Catcher's. */
export const DOWNLOAD_URL =
  "https://github.com/5Cl0ver/job_enhancer/releases/latest/download/job-catcher.zip";

/** That version's own zip (spec 052); the generic link when the version isn't known. */
export function downloadUrlFor(version?: string | null): string {
  return version && /^\d+(\.\d+){1,3}$/.test(version)
    ? `https://github.com/5Cl0ver/job_enhancer/releases/download/job-catcher-v${version}/job-catcher.zip`
    : DOWNLOAD_URL;
}

type ChromeRuntime = {
  sendMessage: (
    id: string,
    message: unknown,
    callback: (reply: unknown) => void,
  ) => void;
  lastError?: { message?: string };
};

function runtime(): ChromeRuntime | null {
  const chrome = (globalThis as { chrome?: { runtime?: ChromeRuntime } }).chrome;
  return chrome?.runtime?.sendMessage ? chrome.runtime : null;
}

/**
 * The proof from the Job Catcher in this browser for the Connect showing
 * `code`, or null when there's no such Job Catcher here (another browser, not
 * installed, or a link someone else sent).
 */
export async function askProof(code: string, timeoutMs = 3000): Promise<string | null> {
  // The store copy or the zip copy: whichever is here answers (spec 057).
  for (const id of jobCatcherIds()) {
    const proof = await askProofFrom(id, code, timeoutMs);
    if (proof) return proof;
  }
  return null;
}

function askProofFrom(id: string, code: string, timeoutMs: number): Promise<string | null> {
  const rt = runtime();
  if (!rt) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    try {
      rt.sendMessage(id, { type: "connectProof", code }, (reply) => {
        clearTimeout(timer);
        if (rt.lastError) return resolve(null);
        const proof = (reply as { proof?: unknown } | undefined)?.proof;
        resolve(typeof proof === "string" && proof.length >= 20 ? proof : null);
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

/** The Job Catcher in this very browser: its version and browser name, as
 * it reports them to the app ("Chrome 142 (Windows)"). */
export interface HereJobCatcher {
  version: string;
  browser: string;
  /** Which Job Catcher it is (not a secret; from 0.52.0, spec 041). */
  install_id?: string;
  /** Installed from the Chrome Web Store (spec 057): Chrome updates it by itself. */
  store?: boolean;
  /**
   * Is it signed in to the account this app is on (069 C)? "other": another
   * account (Fill would use that account's résumé and jobs); "none": not
   * signed in. Unsaid by a Job Catcher before 0.67.0, or when the app didn't
   * say its account.
   */
  account?: "same" | "other" | "none";
}

/**
 * This app's account as Job Catcher compares it (069 C): SHA-256 of the
 * email, lowercased and trimmed, in hex. Never the email itself. "" without
 * an email (or where the browser can't hash).
 */
export async function accountTag(email?: string | null): Promise<string> {
  const e = (email || "").trim().toLowerCase();
  const subtle = globalThis.crypto?.subtle;
  if (!e || !subtle) return "";
  try {
    const bytes = await subtle.digest("SHA-256", new TextEncoder().encode(e));
    return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return "";
  }
}

/**
 * "Switch it to this one" (069 C): the Job Catcher in this browser signs out
 * and starts the usual Connect, which opens a Connect tab in this app. True
 * when it started. Waits up to a minute: a sleeping server takes ~50 s to
 * wake and answer Connect.
 */
export async function askSwitch(timeoutMs = 60_000): Promise<boolean> {
  const rt = runtime();
  if (!rt) return false;
  for (const id of jobCatcherIds()) {
    const ok = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      try {
        rt.sendMessage(id, { type: "switchAccount" }, (reply) => {
          clearTimeout(timer);
          if (rt.lastError) return resolve(false);
          resolve((reply as { ok?: unknown } | undefined)?.ok === true);
        });
      } catch {
        clearTimeout(timer);
        resolve(false);
      }
    });
    if (ok) return true;
  }
  return false;
}

/**
 * Ask the Job Catcher in this very browser which version it is (spec 040).
 * Null when there's none here, or it's too old to say (before 0.50.0). A
 * Job Catcher loaded a moment ago may still be starting: no answer in time
 * is asked once more (spec 054), so the page never falls back to an old
 * copy's version from the server just because this one was slow.
 */
export async function askHere(timeoutMs = 1500, tries = 2, account = ""): Promise<HereJobCatcher | null> {
  // The store copy first, then the zip copy (spec 057). One that isn't
  // installed answers at once (Chrome says there's no such extension).
  for (const id of jobCatcherIds()) {
    for (let i = 1; i <= tries; i++) {
      const reply = await askHereOnce(id, timeoutMs, account);
      if (reply === TIMED_OUT) continue;
      if (reply) return id === STORE_JOB_CATCHER_ID ? { ...reply, store: true } : reply;
      break;
    }
  }
  return null;
}

const TIMED_OUT = Symbol("timed out");

function askHereOnce(id: string, timeoutMs: number, account = ""): Promise<HereJobCatcher | null | typeof TIMED_OUT> {
  const rt = runtime();
  if (!rt) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
    try {
      // This app's account, as a tag (069 C): Job Catcher answers whether it's on the same one.
      rt.sendMessage(id, { type: "version", ...(account ? { account } : {}) }, (reply) => {
        clearTimeout(timer);
        if (rt.lastError) return resolve(null);
        const r = (reply ?? {}) as { version?: unknown; browser?: unknown; install_id?: unknown; store?: unknown; account?: unknown };
        const acct = r.account === "same" || r.account === "other" || r.account === "none" ? r.account : undefined;
        const ok = typeof r.version === "string" && /^\d+(\.\d+){1,3}$/.test(r.version);
        const installId = typeof r.install_id === "string" && /^[\w-]{1,64}$/.test(r.install_id) ? r.install_id : undefined;
        resolve(
          ok
            ? {
                version: r.version as string,
                browser: typeof r.browser === "string" ? r.browser.slice(0, 64) : "",
                ...(installId ? { install_id: installId } : {}),
                ...(r.store === true ? { store: true } : {}),
                ...(acct ? { account: acct } : {}),
              }
            : null,
        );
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

/** LinkedIn's application may first ask the user to sign in (069 C): said beside "ready to fill". */
export function signInFirst(href: string): string {
  try {
    const host = new URL(href).hostname.toLowerCase();
    return host === "linkedin.com" || host.endsWith(".linkedin.com") ? "LinkedIn may ask you to sign in first" : "";
  } catch {
    return "";
  }
}

/** Seen recently: an old copy someone removed long ago doesn't count. */
export const RECENT_MS = 30 * 24 * 3600 * 1000;

/** "Chrome 131 (Windows)" → "Chrome (Windows)": the browser and system, without the version. */
export function browserLabel(browser?: string | null): string {
  return (browser || "")
    .replace(/\s+[\d.]+(?=\s*\(|\s*$)/, "")
    .replace(/\s+/g, " ")
    .trim();
}

export interface OutdatedJobCatcher {
  version: string;
  latest: string;
  /** Where it is ("Chrome (Windows)"), when the user has Job Catcher on more than one computer or browser. */
  where: string;
}

/** "Chrome 131 (Windows)" → "Windows"; "" when it doesn't say. */
const platformOf = (browser?: string | null) => /\(([^)]*)\)\s*$/.exec(browser || "")?.[1].trim() ?? "";
/** "Chrome 131 (Windows)" → "Chrome". */
const brandOf = (browser?: string | null) => browserLabel(browser).replace(/\s*\([^)]*\)\s*$/, "");

type Install = { install_id?: string; version: string; browser: string | null; last_seen_at: string };

/** A copy still in use signs in at least daily (a pass is marked used every 15 minutes). */
const IN_USE_MS = 24 * 3600 * 1000;

/**
 * A connection that looks like an older copy of Job Catcher than the one in
 * this browser (spec 041): another install (its id differs from this
 * browser's), on a browser and computer that look the same, older, and not
 * used in the last day. Never this browser's own connection (same id), never
 * one not tied to a copy yet, never one still in use (another computer or
 * Chrome profile can look the same). Only a hint: the app says "if you
 * removed it".
 */
export function olderCopy(
  row: { install_id?: string | null; version: string | null; browser: string | null; last_used_at?: string | null },
  here: HereJobCatcher | null | undefined,
  now = Date.now(),
): boolean {
  if (!here?.install_id || !row.install_id || row.install_id === here.install_id) return false;
  if (row.last_used_at && now - new Date(row.last_used_at).getTime() < IN_USE_MS) return false;
  return isOlder(row.version, here.version) && sameComputer(row, here);
}

/**
 * The same browser on the same computer ("Chrome 156 (Windows)" and "Chrome
 * 157 (Windows)"): a reinstall there replaces the old copy. A copy that
 * didn't name its system (before 0.38) goes by the browser's name alone.
 */
export function sameComputer(a: { browser: string | null }, b: { browser: string | null }): boolean {
  const pa = platformOf(a.browser);
  const pb = platformOf(b.browser);
  if (pa && pb) return pa === pb && !!browserLabel(a.browser) && browserLabel(a.browser) === browserLabel(b.browser);
  return !!brandOf(a.browser) && brandOf(a.browser) === brandOf(b.browser);
}

/**
 * The Job Catcher that's behind (spec 034): one install (one browser on one
 * computer) seen in the last 30 days on this account, older than the newest
 * release. Each install is its own: an up-to-date copy on another computer
 * never hides an old one — but a current copy on the SAME browser and system
 * seen after it does (Job Catcher was removed and added again: a new install).
 * An old copy that didn't name its system (before 0.38) is replaced by a
 * current copy of the same browser seen after it (spec 040). `here` is the
 * Job Catcher in this very browser, when it said its version: it counts as
 * seen now. The newest-seen behind one is named. Null when every recent one
 * is current, or nothing is known.
 */
export function outdatedJobCatcher(
  installs: Install[] | undefined,
  latest: string | null | undefined,
  now = Date.now(),
  here?: HereJobCatcher | null,
): OutdatedJobCatcher | null {
  if (!latest) return null;
  const all: Install[] = [
    // This browser's own row is what it says now, not what it said last.
    ...(installs ?? []).filter((i) => !here?.install_id || i.install_id !== here.install_id),
    ...(here
      ? [{ install_id: here.install_id, version: here.version, browser: here.browser || null, last_seen_at: new Date(now).toISOString() }]
      : []),
  ];
  if (!all.length) return null;
  const seen = (i: { last_seen_at: string }) => new Date(i.last_seen_at).getTime();
  const recent = all.filter((i) => now - seen(i) < RECENT_MS);
  const replaced = (i: Install) =>
    recent.some((o) => o !== i && !isOlder(o.version, latest) && sameComputer(o, i) && seen(o) >= seen(i));
  const one = recent
    .filter((i) => isOlder(i.version, latest) && !replaced(i))
    .sort((a, b) => seen(b) - seen(a))[0];
  if (!one) return null;
  // Named only when the user has more than one computer or browser: each
  // computer counted once, by its newest copy.
  const computers = recent.filter((i) => !recent.some((o) => o !== i && sameComputer(o, i) && seen(o) > seen(i)));
  return { version: one.version, latest, where: computers.length > 1 ? browserLabel(one.browser) : "" };
}

/** What the Job Catcher page says about versions (spec 054). */
export interface JobCatcherStatus {
  /** The version to show as yours: this browser's own when it said, else the newest seen. */
  version: string | null;
  /** Yours is behind the latest release. */
  behind: boolean;
  /** Another copy (another computer or browser) that's behind, while yours is current. */
  elsewhere: OutdatedJobCatcher | null;
}

/**
 * The version the page names is the one actually running in this browser
 * whenever it said (spec 054: never an old copy's, right after a newer
 * install). Only when this browser can't say (another browser, a copy too
 * old to answer) does the server's newest-seen copy stand in. An older copy
 * somewhere else is named as that, never as "you have".
 */
export function jobCatcherStatus(
  installs: Install[] | undefined,
  latest: string | null | undefined,
  here: HereJobCatcher | null | undefined,
  now = Date.now(),
): JobCatcherStatus {
  const outdated = outdatedJobCatcher(installs, latest, now, here);
  if (here) {
    const behind = isOlder(here.version, latest);
    return { version: here.version, behind, elsewhere: behind ? null : outdated };
  }
  const seen = [...(installs ?? [])]
    .filter((i) => now - new Date(i.last_seen_at).getTime() < RECENT_MS)
    .sort((a, b) => b.last_seen_at.localeCompare(a.last_seen_at));
  return {
    version: outdated?.version ?? seen[0]?.version ?? null,
    behind: !!outdated,
    elsewhere: null,
  };
}

/** "0.34.1" is older than "0.35.0". */
export function isOlder(have?: string | null, latest?: string | null): boolean {
  const parse = (v?: string | null) =>
    v && /^\d+(\.\d+){1,3}$/.test(v) ? v.split(".").map(Number) : null;
  const a = parse(have);
  const b = parse(latest);
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d < 0;
  }
  return false;
}
