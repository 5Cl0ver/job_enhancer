/**
 * "Check now" (spec 058, 051): one button starts a check the server runs by
 * itself; the page only asks how it's going, and "Look back 30 days" lives in
 * the "⋯" menu. Invented account only.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { CheckNowButton, ScanStatus } from "@/components/settings/EmailConnectCard";
import { useScanRun } from "@/hooks/useEmailAccount";

/** The Inbox header's check controls: Check now (⋯) and its status line. */
function InboxBar() {
  const check = useScanRun();
  return (
    <>
      <CheckNowButton check={check} />
      <ScanStatus check={check} provider="yahoo" />
    </>
  );
}

const ACCOUNT = {
  id: "a1",
  email_address: "casey@example.com",
  provider: "yahoo",
  auth_type: "app_password",
  imap_host: "imap.example.com",
  imap_port: 993,
  status: "connected",
  last_error: null,
  last_scan_at: null,
  auto_move: true,
  created_at: "2026-12-01T00:00:00Z",
};

const RUN = {
  id: "r1",
  kind: "scan",
  state: "running",
  started_at: "2026-12-07T09:00:00Z",
  heartbeat_at: "2026-12-07T09:00:20Z",
  finished_at: null,
  passes: 2,
  read_count: 340,
  found: 4,
  moved: 0,
  stop_reason: null,
  error_text: null,
  window_days: 45,
  paused: false,
  wait_until: null,
};

let latest: unknown = null;

function renderBar() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <InboxBar />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  latest = null;
  get.mockReset();
  post.mockReset();
  get.mockImplementation(async (path: string) => {
    if (path === "/v1/email/account") return ACCOUNT;
    if (path === "/v1/email/scan-runs/latest") return latest;
    return [];
  });
});

describe("Check email", () => {
  it("starts a check on the server and shows its progress", async () => {
    post.mockResolvedValue(RUN);
    renderBar();
    fireEvent.click(await screen.findByRole("button", { name: /check now/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/scan", { kind: "scan" }));
    expect(await screen.findByText(/Checking now… read 340 emails · 4 about your jobs/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /checking/i })).toBeDisabled();
  });

  it("shows a check already running after the page was closed and opened again", async () => {
    latest = { ...RUN, state: "queued", stop_reason: "restarting", paused: true };
    renderBar();
    expect(
      await screen.findByText("Paused: the app is restarting, it will carry on"),
    ).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it("looks further back from the ⋯ menu", async () => {
    post.mockResolvedValue({ ...RUN, kind: "look_back", window_days: 30 });
    renderBar();
    await userEvent.click(await screen.findByRole("button", { name: /more ways to check/i }));
    expect(
      await screen.findByText(/Slower. Finds emails an older version missed. Never moves a job./),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByText(/Look back 30 days/));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/email/scan", { kind: "look_back", days: 30 }),
    );
    expect(await screen.findByText(/Looking further back… read 340 emails/)).toBeInTheDocument();
  });

  it("says when the mail server asked us to wait", async () => {
    latest = {
      ...RUN,
      state: "stopped",
      stop_reason: "rate_limited",
      wait_until: "2026-12-07T10:05:00Z",
    };
    renderBar();
    expect(await screen.findByText(/Yahoo asked us to wait until/)).toBeInTheDocument();
  });
});
