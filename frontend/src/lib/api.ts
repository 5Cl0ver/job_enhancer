/**
 * Typed fetch wrapper for the Job Enhancer backend API.
 * Attaches the Supabase session access token as a Bearer header —
 * cookies are NOT forwarded cross-origin (Vercel → Render).
 */

import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { freshToken } from "@/lib/session";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** FastAPI's `{"detail": "..."}` body as its sentence; anything else as is. */
export function readableError(text: string): string {
  try {
    const body = JSON.parse(text) as { detail?: unknown; error?: unknown };
    const detail = body.detail;
    if (typeof detail === "string" && detail) return detail;
    // The per-minute limiter answers {"error": "Rate limit exceeded: …"}.
    if (typeof body.error === "string" && body.error) return body.error;
    // Over a daily allowance (spec 019): {"detail": {"code": "ALLOWANCE", "message": …}}
    const message = (detail as { message?: unknown } | null)?.message;
    if (typeof message === "string" && message) return message;
  } catch {
    // not JSON: show the text itself
  }
  return text;
}

let _supabase: ReturnType<typeof createClient> | null = null;

/** Current Supabase access token, or null when signed out. */
export async function getAccessToken(): Promise<string | null> {
  _supabase ??= createClient();
  const { data } = await _supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

/** Sign in again, then come back to this very page (spec 052). */
function toSignIn() {
  if (typeof window === "undefined") return;
  const { pathname, search, hash } = window.location;
  if (pathname === "/login") return;
  window.location.href = `/login?redirect=${encodeURIComponent(`${pathname}${search}${hash}`)}`;
}

/** Attach the Bearer token and perform the fetch. Shared by JSON + blob helpers. */
/** The server's words while an email check runs (backend email.py CHECK_RUNNING). */
const CHECK_RUNNING = "A check is running";
const CHECK_WAIT_MS = 4_000;
const CHECK_WAIT_TRIES = 30;
const CHECK_TOAST = "email-check-wait";

async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAccessToken();

  const headers: Record<string, string> = {
    ...(init.body instanceof FormData
      ? {}
      : { "Content-Type": "application/json" }),
    ...(init.headers as Record<string, string>),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  let res = await fetch(`${API_BASE}${path}`, { ...init, headers });

  if (res.status === 401 && token) {
    // The token went stale (a sleeping laptop, another tab refreshed): get a
    // new one, shared by every request that hit this at once, and try once
    // more before asking the user to sign in again.
    const again = await freshToken();
    if (again && again !== token) {
      res = await fetch(`${API_BASE}${path}`, {
        ...init,
        headers: { ...headers, Authorization: `Bearer ${again}` },
      });
    }
  }
  if (res.status === 401) toSignIn();

  // An email action pressed while an email check runs: the server says wait.
  // Wait for the check (under a minute) and do it then, instead of an error.
  if (res.status === 409 && init.method === "POST" && path.startsWith("/v1/email/")) {
    try {
      for (let i = 0; i < CHECK_WAIT_TRIES; i++) {
        const text = await res.clone().text().catch(() => "");
        if (!text.includes(CHECK_RUNNING)) break;
        toast.loading("Waiting for the email check to finish…", { id: CHECK_TOAST });
        await new Promise((r) => setTimeout(r, CHECK_WAIT_MS));
        // The sign-in may have been renewed meanwhile: send the current one.
        const now = await getAccessToken();
        res = await fetch(`${API_BASE}${path}`, {
          ...init,
          headers: now ? { ...headers, Authorization: `Bearer ${now}` } : headers,
        });
      }
    } finally {
      toast.dismiss(CHECK_TOAST);
    }
    if (res.status === 401) toSignIn();
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "Unknown error");
    throw new ApiError(res.status, readableError(text));
  }

  return res;
}

/**
 * How long a read may take before it counts as failed (spec 053). A request
 * that never answered (a dropped connection, a sign-in check stuck behind
 * another tab) left its page on a loading skeleton until a reload; now it
 * fails, so the page shows its error and "Try again". Long enough for the
 * server waking from sleep.
 */
export const READ_TIMEOUT_MS = 60_000;

/**
 * How long a résumé upload may take (spec 055): one that never answered left
 * the box spinning; now it ends in a plain error. A minute (a sleeping server
 * waking), plus time for the file itself on a slow link (about 50 KB/s), so a
 * big file is never cut off while it's still going up.
 */
export const UPLOAD_TIMEOUT_MS = 60_000;
export function uploadTimeoutMs(bytes: number): number {
  return UPLOAD_TIMEOUT_MS + Math.ceil(bytes / 50);
}

/**
 * How long an AI document may take (spec 069 B): the server gives up at 75
 * seconds and says so; this is the backstop for a request that never
 * answers at all ("Tailor résumé" once waited 9 minutes).
 */
export const AI_WRITING_TIMEOUT_MS = 90_000;

/** `work`, failed with a plain message when it takes longer than `ms`. */
export function withDeadline<T>(
  work: (signal: AbortSignal) => Promise<T>,
  ms: number,
  message = "The server took too long to answer. Try again.",
): Promise<T> {
  const ctl = new AbortController();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      ctl.abort();
      reject(new ApiError(0, message));
    }, ms);
    work(ctl.signal).then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  // Reads get a deadline unless the caller brings its own signal; writes
  // (uploads, a long build) are never cut short.
  const res =
    init.method === "GET" && !init.signal
      ? await withDeadline((signal) => authedFetch(path, { ...init, signal }), READ_TIMEOUT_MS)
      : await authedFetch(path, init);

  // 204 No Content — return null cast to T
  if (res.status === 204) return null as T;

  return res.json() as Promise<T>;
}

/**
 * Fetch a binary response (e.g. a generated PDF) WITH the auth header.
 * `window.open`/`<a download>` can't send a Bearer token, so protected file
 * downloads must go through here and be handed to the browser as a Blob.
 */
async function requestBlob(path: string, init: RequestInit = {}): Promise<Blob> {
  const res = await authedFetch(path, { ...init, method: "GET" });
  return res.blob();
}

export const api = {
  get: <T>(path: string, init?: RequestInit) =>
    request<T>(path, { ...init, method: "GET" }),

  post: <T>(path: string, body: unknown, init?: RequestInit) =>
    request<T>(path, {
      ...init,
      method: "POST",
      body: body instanceof FormData ? body : JSON.stringify(body),
    }),

  patch: <T>(path: string, body: unknown, init?: RequestInit) =>
    request<T>(path, {
      ...init,
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  put: <T>(path: string, body: unknown, init?: RequestInit) =>
    request<T>(path, {
      ...init,
      method: "PUT",
      body: JSON.stringify(body),
    }),

  delete: <T = void>(path: string, init?: RequestInit) =>
    request<T>(path, { ...init, method: "DELETE" }),

  getBlob: (path: string, init?: RequestInit) => requestBlob(path, init),

  /** Send a file as the request body itself (a screenshot), with its type. */
  upload: <T>(path: string, file: Blob, init?: RequestInit) =>
    request<T>(path, {
      ...init,
      method: "POST",
      body: file,
      headers: {
        "Content-Type": file.type || "application/octet-stream",
        ...(init?.headers as Record<string, string>),
      },
    }),
};

/**
 * A request that must outlive the page (the tab is closing): a keepalive
 * fetch with a token read earlier, since there's no time left to await one.
 * Nothing comes back; the next load shows the result.
 */
export function sendOnExit(path: string, method: string, token: string | null, body?: unknown): void {
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  void fetch(`${API_BASE}${path}`, {
    method,
    headers,
    keepalive: true,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }).catch(() => {});
}

export { ApiError, API_BASE };
