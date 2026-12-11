/**
 * 069 C (the Dec 10 tester): Job Catcher was signed in to another account
 * than the app, and the app said "Connected" anyway. The app now tells the
 * Job Catcher in this browser which account it's on (a tag of its email,
 * never the email), and shows a warning with Switch when Job Catcher says
 * it's on another one. Invented data only.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
vi.mock("@/lib/api", () => ({
  api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), delete: vi.fn(), patch: vi.fn(), put: vi.fn() },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { JobCatcherAccountBanner } from "@/components/layout/JobCatcherAccountBanner";
import { accountTag, signInFirst } from "@/lib/jobCatcher";

type Msg = { type: string; account?: string };
let sent: Msg[] = [];
function jobCatcher(answer: (m: Msg) => unknown) {
  (globalThis as { chrome?: unknown }).chrome = {
    runtime: {
      sendMessage: (_id: string, m: Msg, cb: (r: unknown) => void) => {
        sent.push(m);
        cb(answer(m));
      },
    },
  };
}

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <JobCatcherAccountBanner />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  sent = [];
  get.mockImplementation((p: string) => Promise.resolve(p === "/v1/users/me" ? { id: "u1", email: "Alex+Dec10@Example.com" } : []));
});
afterEach(() => {
  delete (globalThis as { chrome?: unknown }).chrome;
});

describe("Job Catcher on another account", () => {
  it("the app says its account as a tag of its email, never the email", async () => {
    jobCatcher(() => ({ version: "0.67.0", browser: "Chrome", account: "same" }));
    setup();
    const tag = await accountTag("alex+dec10@example.com");
    await waitFor(() => expect(sent.some((m) => m.type === "version" && m.account === tag)).toBe(true));
    expect(tag).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(sent)).not.toContain("example.com");
  });

  it("same account: no warning", async () => {
    jobCatcher(() => ({ version: "0.67.0", browser: "Chrome", account: "same" }));
    setup();
    await waitFor(() => expect(sent.some((m) => m.account)).toBe(true));
    expect(screen.queryByTestId("jc-account-banner")).toBeNull();
  });

  it("another account: says so, and Switch starts Job Catcher's Connect", async () => {
    jobCatcher((m) => (m.type === "switchAccount" ? { ok: true } : { version: "0.67.0", browser: "Chrome", account: "other" }));
    setup();
    const banner = await screen.findByTestId("jc-account-banner");
    expect(banner).toHaveTextContent("Job Catcher is signed in as another account. Switch it to this one");
    await userEvent.click(screen.getByRole("button", { name: "Switch" }));
    expect(sent.filter((m) => m.type === "switchAccount")).toHaveLength(1);
    expect(await screen.findByText(/Press Connect in the tab that just opened/)).toBeInTheDocument();
  });

  it("a Switch that can't start says so", async () => {
    jobCatcher((m) => (m.type === "switchAccount" ? { ok: false } : { version: "0.67.0", browser: "Chrome", account: "other" }));
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "Switch" }));
    expect(await screen.findByText(/Couldn't start switching/)).toBeInTheDocument();
  });

  it("an older Job Catcher that doesn't say its account: no warning", async () => {
    jobCatcher(() => ({ version: "0.66.0", browser: "Chrome" }));
    setup();
    await waitFor(() => expect(sent.length).toBeGreaterThan(0));
    expect(screen.queryByTestId("jc-account-banner")).toBeNull();
  });
});

describe("LinkedIn may ask you to sign in first", () => {
  it("only for LinkedIn's own addresses", () => {
    expect(signInFirst("https://www.linkedin.com/jobs/view/1")).toBe("LinkedIn may ask you to sign in first");
    expect(signInFirst("https://linkedin.com/jobs/view/1")).toBe("LinkedIn may ask you to sign in first");
    expect(signInFirst("https://notlinkedin.com/jobs/1")).toBe("");
    expect(signInFirst("https://boards.greenhouse.io/acme/jobs/1")).toBe("");
    expect(signInFirst("not a link")).toBe("");
  });
});
