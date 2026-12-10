import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const del = vi.fn();
const session = vi.fn();
const resetPasswordForEmail = vi.fn();
const updateUser = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    delete: (...a: unknown[]) => del(...a),
    patch: vi.fn(),
    put: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getSession: () => session(),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
      signOut: vi.fn().mockResolvedValue({}),
      resetPasswordForEmail: (...a: unknown[]) => resetPasswordForEmail(...a),
      updateUser: (...a: unknown[]) => updateUser(...a),
    },
  }),
}));

let phone = false;
vi.mock("@/hooks/useIsPhone", () => ({ useIsPhone: () => phone }));

import ConnectPage, { NOT_HERE } from "@/routes/ConnectPage";
import JobCatcherPage from "@/routes/JobCatcherPage";
import ForgotPasswordPage, { RESET_SENT } from "@/routes/ForgotPasswordPage";
import ResetPasswordPage, { DISCONNECTED, NOT_DISCONNECTED } from "@/routes/ResetPasswordPage";
import { downloadUrlFor, isOlder } from "@/lib/jobCatcher";

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

/** The Job Catcher in "this Chrome": answers with the proof for its own code. */
function jobCatcherHere(answer: (msg: { code: string }) => unknown) {
  (globalThis as { chrome?: unknown }).chrome = {
    runtime: {
      sendMessage: (_id: string, msg: { code: string }, cb: (r: unknown) => void) => cb(answer(msg)),
    },
  };
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  del.mockReset().mockResolvedValue(undefined);
  session.mockReset().mockResolvedValue({ data: { session: { user: { email: "wren@example.com" } } } });
  phone = false;
  window.history.replaceState({}, "", "/connect?code=K7QM-3XPD");
});

afterEach(() => {
  delete (globalThis as { chrome?: unknown }).chrome;
});

describe("Connect Job Catcher page", () => {
  it("names the account and the code, and approves with Job Catcher's proof", async () => {
    jobCatcherHere((m) => (m.code === "K7QM-3XPD" ? { proof: "p".repeat(43) } : {}));
    post.mockImplementation((path: string) =>
      Promise.resolve(path.endsWith("/status") ? { status: "pending", expires_in: 200 } : { status: "approved" }),
    );
    wrap(<ConnectPage />);
    expect(await screen.findByText("wren@example.com")).toBeInTheDocument();
    expect(screen.getByLabelText("Code K7QM-3XPD")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(post).toHaveBeenCalledWith("/v1/extension/connect/approve", {
      code: "K7QM-3XPD",
      proof: "p".repeat(43),
    });
    expect(await screen.findByText("Connected.")).toBeInTheDocument();
  });

  it("never approves when there's no Job Catcher here (a link someone sent)", async () => {
    post.mockResolvedValue({ status: "pending", expires_in: 200 });
    wrap(<ConnectPage />);
    expect(await screen.findByText(NOT_HERE)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();
    expect(post).not.toHaveBeenCalledWith("/v1/extension/connect/approve", expect.anything());
  });

  it("a Job Catcher that didn't start this code gives no proof", async () => {
    jobCatcherHere(() => ({}));
    post.mockResolvedValue({ status: "pending", expires_in: 200 });
    wrap(<ConnectPage />);
    expect(await screen.findByText(NOT_HERE)).toBeInTheDocument();
  });

  it("says when the link expired", async () => {
    jobCatcherHere(() => ({ proof: "p".repeat(43) }));
    post.mockRejectedValue(new Error("expired"));
    wrap(<ConnectPage />);
    expect(await screen.findByText(/This link has expired/)).toBeInTheDocument();
  });

  it("signed out: sign in first, then back here", async () => {
    session.mockResolvedValue({ data: { session: null } });
    wrap(<ConnectPage />);
    const link = await screen.findByRole("link", { name: "Sign in" });
    expect(link).toHaveAttribute("href", `/login?redirect=${encodeURIComponent("/connect?code=K7QM-3XPD")}`);
  });
});

describe("Get Job Catcher page", () => {
  const RELEASE = {
    version: "0.35.0",
    notes: "Connect with one press",
    published_at: null,
    sha256: "ab".repeat(32),
    download_url: "https://github.com/5Cl0ver/job_enhancer/releases/latest/download/job-catcher.zip",
  };

  const now = () => new Date().toISOString();
  function api(connections: unknown[], installs: unknown[] = []) {
    get.mockImplementation((path: string) =>
      Promise.resolve(
        path.endsWith("/latest") ? RELEASE : path.endsWith("/installs") ? installs : connections,
      ),
    );
  }

  it("not installed yet: download and the three steps", async () => {
    api([]);
    wrap(<JobCatcherPage />);
    expect(await screen.findByText("Not installed yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Download Job Catcher/ })).toHaveAttribute(
      "href",
      RELEASE.download_url,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    // Flat zip (0.58.1): pick the unzipped folder; one hint for the one error,
    // in Chrome's own words (spec 061: no file names to know).
    expect(screen.getByText(/pick the unzipped Job Catcher folder/)).toBeInTheDocument();
    expect(screen.getByText(/Manifest file is missing”\? You picked the folder around it/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy address" })).toBeInTheDocument();
    expect(await screen.findByText(/Latest version 0.35.0/)).toBeInTheDocument();
    expect(screen.getByText(RELEASE.sha256)).toBeInTheDocument();
    // No Job Catcher yet: no fill history to show (spec 060).
    expect(screen.queryByTestId("fill-history")).not.toBeInTheDocument();
  });

  it("shows what's new in the latest version, never an old version's note (spec 034)", async () => {
    api([]);
    wrap(<JobCatcherPage />);
    expect(await screen.findByTestId("jc-whats-new")).toHaveTextContent("What's new in 0.35.0: Connect with one press");
    expect(screen.queryByText(/remove the old Job Catcher first/)).not.toBeInTheDocument();
  });

  it("a password sign-in (no pass) still shows as connected, from its hello", async () => {
    api([], [{ version: "0.35.0", browser: "Edge 142", last_seen_at: now() }]);
    wrap(<JobCatcherPage />);
    expect(await screen.findByText(/Connected \(0.35.0\)/)).toBeInTheDocument();
    // In use: its fill history is on this page, phone too (spec 060).
    expect(screen.getByTestId("fill-history")).toHaveTextContent("Fill history");
    expect(get).toHaveBeenCalledWith("/v1/extension/fill-records");
  });

  it("connected and current, then outdated with a way to disconnect", async () => {
    api(
      [{ id: "t1", browser: "Chrome 142", version: "0.35.0", created_at: "2026-11-23", last_used_at: null }],
      [{ version: "0.35.0", browser: "Chrome 142", last_seen_at: now() }],
    );
    const { unmount } = wrap(<JobCatcherPage />);
    expect(await screen.findByText(/Connected \(0.35.0\)/)).toBeInTheDocument();
    unmount();

    api(
      [{ id: "t1", browser: "Chrome 142", version: "0.34.1", created_at: "2026-11-23", last_used_at: null }],
      [{ version: "0.34.1", browser: "Chrome 142", last_seen_at: now() }],
    );
    wrap(<JobCatcherPage />);
    expect(await screen.findByText(/Update available: you have 0.34.1/)).toBeInTheDocument();
    // Spec 052: the steps first on the page, with that version's zip.
    const ready = screen.getByTestId("jc-update-ready");
    expect(ready).toHaveTextContent("Update ready: 0.35.0");
    expect(ready).toHaveTextContent("over your Job Catcher folder");
    expect(within(ready).getByRole("link", { name: "Download 0.35.0" })).toHaveAttribute("href", RELEASE.download_url);
    await userEvent.click(screen.getByRole("button", { name: "Disconnect Chrome 142" }));
    expect(del).toHaveBeenCalledWith("/v1/extension/tokens/t1");
  });

  it("on a phone: share or copy the link instead of the steps", async () => {
    phone = true;
    api([]);
    wrap(<JobCatcherPage />);
    expect(await screen.findByText(/runs in Chrome on a computer/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Download Job Catcher/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Install in 3 steps")).not.toBeInTheDocument();
  });

  it("compares versions as numbers", () => {
    expect(isOlder("0.9.0", "0.10.0")).toBe(true);
    expect(isOlder("0.35.0", "0.35.0")).toBe(false);
    expect(isOlder(null, "0.35.0")).toBe(false);
  });

  it("links a version's own zip, the generic one only when no version is known (spec 052)", () => {
    expect(downloadUrlFor("0.58.0")).toBe(
      "https://github.com/5Cl0ver/job_enhancer/releases/download/job-catcher-v0.58.0/job-catcher.zip",
    );
    expect(downloadUrlFor(null)).toMatch(/\/releases\/latest\/download\/job-catcher\.zip$/);
    expect(downloadUrlFor("1;rm")).toMatch(/\/releases\/latest\//);
  });
});

describe("Forgot and reset password", () => {
  it("always the same neutral message", async () => {
    resetPasswordForEmail.mockRejectedValueOnce(new Error("no such user"));
    wrap(<ForgotPasswordPage />);
    await userEvent.type(screen.getByLabelText("Email"), "nobody@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByText(RESET_SENT)).toBeInTheDocument();
  });

  it("needs 8 characters and the same password twice", async () => {
    updateUser.mockResolvedValue({ error: null });
    wrap(<ResetPasswordPage />);
    const first = await screen.findByLabelText("New password");
    await userEvent.type(first, "short");
    await userEvent.type(screen.getByLabelText("New password again"), "short");
    await userEvent.click(screen.getByRole("button", { name: "Save new password" }));
    expect(await screen.findByText(/at least 8/)).toBeInTheDocument();
    expect(updateUser).not.toHaveBeenCalled();

    await userEvent.clear(first);
    await userEvent.type(first, "a-long-password");
    await userEvent.click(screen.getByRole("button", { name: "Save new password" }));
    expect(await screen.findByText(/don't match/)).toBeInTheDocument();

    await userEvent.clear(screen.getByLabelText("New password again"));
    await userEvent.type(screen.getByLabelText("New password again"), "a-long-password");
    post.mockResolvedValue({ revoked: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Save new password" }));
    await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ password: "a-long-password" }));
    // Every Job Catcher is signed out too, and the page says so.
    expect(await screen.findByText(DISCONNECTED)).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith("/v1/extension/tokens/revoke-all", {});
  });

  it("never claims Job Catcher was disconnected when that failed", async () => {
    updateUser.mockResolvedValue({ error: null });
    post.mockRejectedValue(new Error("waking up"));
    wrap(<ResetPasswordPage retryMs={[0, 0]} />);
    await userEvent.type(await screen.findByLabelText("New password"), "a-long-password");
    await userEvent.type(screen.getByLabelText("New password again"), "a-long-password");
    await userEvent.click(screen.getByRole("button", { name: "Save new password" }));
    expect(await screen.findByText(NOT_DISCONNECTED)).toBeInTheDocument();
    expect(screen.queryByText(DISCONNECTED)).not.toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(3); // tried again while the server woke
  });

  it("a second try that works still counts", async () => {
    updateUser.mockResolvedValue({ error: null });
    post.mockRejectedValueOnce(new Error("waking up")).mockResolvedValue({ revoked: 1 });
    wrap(<ResetPasswordPage retryMs={[0, 0]} />);
    await userEvent.type(await screen.findByLabelText("New password"), "a-long-password");
    await userEvent.type(screen.getByLabelText("New password again"), "a-long-password");
    await userEvent.click(screen.getByRole("button", { name: "Save new password" }));
    expect(await screen.findByText(DISCONNECTED)).toBeInTheDocument();
  });
});

// Report 28e9ada6 (spec 041): after removing an old Job Catcher and loading a
// new one, the page kept saying the old version. The Job Catcher in this very
// browser answers for itself, is asked again on coming back to the tab, and
// an old connection on the same browser is called out as a removed copy.
describe("Get Job Catcher page after a reinstall", () => {
  const RELEASE = { version: "0.51.0", notes: "", published_at: null, sha256: null, download_url: "https://example.test/jc.zip" };
  const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const OLD_INSTALL = { install_id: "old", version: "0.42.0", browser: "Chrome 156 (Windows)", last_seen_at: ago(1) };
  const OLD_TOKEN = { id: "t-old", browser: "Chrome 156 (Windows)", version: "0.42.0", install_id: "old", created_at: "2026-11-20", last_used_at: ago(72) };

  function api(tokens: unknown[] = [OLD_TOKEN], installs: unknown[] = [OLD_INSTALL]) {
    get.mockImplementation((path: string) =>
      Promise.resolve(path.endsWith("/latest") ? RELEASE : path.endsWith("/installs") ? installs : tokens),
    );
  }
  const versionHere = (version: string | null, install_id = "here") => {
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        sendMessage: (_id: string, msg: { type: string }, cb: (r: unknown) => void) =>
          cb(msg.type === "version" && version ? { version, browser: "Chrome 157 (Windows)", install_id } : undefined),
      },
    };
  };

  afterEach(() => {
    vi.restoreAllMocks();
    focusManager.setFocused(undefined);
  });

  it("shows this browser's new version, not the removed one's, and calls the old one a likely removed copy", async () => {
    api();
    versionHere("0.51.0");
    wrap(<JobCatcherPage />);
    expect(await screen.findByText(/Connected \(0.51.0\)/)).toBeInTheDocument();
    expect(screen.queryByText(/you have 0.42.0/)).not.toBeInTheDocument();
    expect(screen.getByText(/an older copy\. If you removed it, disconnect it\./)).toBeInTheDocument();
  });

  it("asks this browser again on coming back to the tab", async () => {
    api();
    versionHere(null); // the old copy was still here: it can't say
    wrap(<JobCatcherPage />);
    expect(await screen.findByText(/Update available: you have 0.42.0/)).toBeInTheDocument();
    // Removed it, loaded the new one, came back to the tab a bit later.
    versionHere("0.51.0");
    const later = Date.now() + 15_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(screen.getByText(/Connected \(0.51.0\)/)).toBeInTheDocument());
  });

  it("another computer that looks the same but is still in use is never called an old copy", async () => {
    const other = { ...OLD_TOKEN, id: "t-other", install_id: "other", last_used_at: ago(2) };
    api([other], [{ ...OLD_INSTALL, install_id: "other", last_seen_at: ago(2) }]);
    versionHere("0.51.0");
    wrap(<JobCatcherPage />);
    expect(await screen.findByText(/Version 0.42.0/)).toBeInTheDocument();
    expect(screen.queryByText(/an older copy/)).not.toBeInTheDocument();
    expect(screen.getByText(/update available/)).toBeInTheDocument();
  });

  it("this browser's own connection is never called an old copy, even before its hello lands", async () => {
    // Updated in place: same install, the server still says 0.50.0.
    const mine = { ...OLD_TOKEN, id: "t-mine", install_id: "here", version: "0.50.0", last_used_at: ago(72) };
    api([mine], [{ ...OLD_INSTALL, install_id: "here", version: "0.50.0" }]);
    versionHere("0.51.0", "here");
    wrap(<JobCatcherPage />);
    expect(await screen.findByText(/this browser/)).toBeInTheDocument();
    expect(screen.getByText(/Version 0.51.0/)).toBeInTheDocument();
    expect(screen.queryByText(/an older copy/)).not.toBeInTheDocument();
    expect(screen.queryByText(/update available/)).not.toBeInTheDocument();
    expect(screen.getByText(/Connected \(0.51.0\)/)).toBeInTheDocument();
  });

  it("right after a newer install, names the version running here, never an old copy's as yours (spec 054)", async () => {
    // An old copy on another computer, seen an hour ago, is behind.
    const elsewhere = { ...OLD_INSTALL, install_id: "mac", browser: "Chrome 150 (Mac)" };
    api([{ ...OLD_TOKEN, install_id: "mac", browser: "Chrome 150 (Mac)", last_used_at: ago(1) }], [elsewhere]);
    versionHere("0.51.0");
    wrap(<JobCatcherPage />);
    expect(await screen.findByText(/Connected \(0.51.0\)/)).toBeInTheDocument();
    expect(screen.queryByText(/you have 0.42.0/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("jc-update-ready")).toHaveTextContent(
      "Job Catcher on Chrome (Mac) has 0.42.0; this browser's is up to date.",
    );
  });

  it("a Job Catcher still starting up is asked again, not replaced by an old copy's version (spec 054)", async () => {
    api();
    let asked = 0;
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        sendMessage: (_id: string, _m: unknown, cb: (r: unknown) => void) => {
          asked += 1;
          // The first question gets no answer in time (the worker was waking).
          if (asked > 1) cb({ version: "0.51.0", browser: "Chrome 157 (Windows)", install_id: "here" });
        },
      },
    };
    wrap(<JobCatcherPage />);
    expect(await screen.findByText(/Connected \(0.51.0\)/, undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(asked).toBe(2);
    expect(screen.queryByText(/you have 0.42.0/)).not.toBeInTheDocument();
  });

  it("a connection not tied to a copy yet, or a Job Catcher too old to say its id: no old-copy hint", async () => {
    api([{ ...OLD_TOKEN, install_id: null }]);
    versionHere("0.51.0");
    const { unmount } = wrap(<JobCatcherPage />);
    expect(await screen.findByText(/Version 0.42.0/)).toBeInTheDocument();
    expect(screen.queryByText(/an older copy/)).not.toBeInTheDocument();
    unmount();
    api();
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        sendMessage: (_id: string, _m: unknown, cb: (r: unknown) => void) => cb({ version: "0.51.0", browser: "Chrome 157 (Windows)" }),
      },
    };
    wrap(<JobCatcherPage />);
    expect(await screen.findByText(/Version 0.42.0/)).toBeInTheDocument();
    expect(screen.queryByText(/an older copy/)).not.toBeInTheDocument();
  });
});
