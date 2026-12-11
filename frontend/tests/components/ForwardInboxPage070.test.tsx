/** The Inbox with forwarding only (spec 070): no inbox connected, emails the
 * user forwarded sit under one "Forwarded" group with when each was received.
 * Invented data only. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();

vi.mock("@/lib/api", () => ({
  api: { get: (...args: unknown[]) => get(...args), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  sendOnExit: vi.fn(),
  API_BASE: "http://localhost:8000",
}));

import EmailUpdatesPage from "@/routes/EmailUpdatesPage";
import type { DetectedEvent } from "@/hooks/useEmailAccount";

const NOW = new Date(2026, 11, 10, 15, 0);
const at = (day: number, h = 9, m = 14) => new Date(2026, 11, day, h, m).toISOString();

const FORWARDED = {
  id: "f1",
  saved_job_id: "sj1",
  job_listing_id: "l1",
  event_type: "rejected",
  target_stage: "Rejected",
  from_addr: "Acme Corp Careers <careers@acmecorp.example>",
  subject: "Update on your application",
  status: "noted",
  company: "Acme Corp",
  title: "Backend Engineer",
  current_stage: "Rejected",
  email_date: at(1, 9, 14),
  created_at: at(10, 11, 5),
  cleared_at: at(10, 12, 0),
  mail_link: null,
  source: "forward",
} as DetectedEvent;

function renderPage() {
  get.mockImplementation((path: string) => {
    if (path === "/v1/email/account") return Promise.resolve(null);
    if (path === "/v1/email/providers")
      return Promise.resolve([
        { provider: "forward", name: "Forward your job emails", connect_method: "forward_address", imap_host: "", imap_port: 0, order: 0, steps: [] },
      ]);
    if (path === "/v1/email/forward")
      return Promise.resolve({
        enabled: true,
        address: "jobs-k3x9q2m7pa@in.example.test",
        last_received_at: at(10, 11, 5),
        last_result: "update",
        received_count: 3,
        auto_move: true,
        inbox_connected: false,
        confirm_code: null,
        confirm_link: null,
        confirm_from: null,
        confirm_at: null,
      });
    if (path.startsWith("/v1/email/scan-runs?")) return Promise.resolve([]);
    if (path === "/v1/pipeline-stages/") return Promise.resolve([]);
    if (path.startsWith("/v1/email/updates"))
      return Promise.resolve({
        state: path.includes("state=done") ? "done" : "new",
        group: "scan",
        new_count: 0,
        groups: path.includes("state=done")
          ? [{ key: "forwarded", kind: "forwarded", scan: null, job: null, count: 0, events: [FORWARDED] }]
          : [],
        months: [],
      });
    return Promise.resolve(null);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/email-updates"]}>
        <EmailUpdatesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  get.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("Inbox with forwarding (070)", () => {
  it("says forwarded, keeps the picker away, and groups forwarded emails with when they came in", async () => {
    renderPage();
    expect(await screen.findByText(/^Forwarded emails · last received Today, 11:05/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Your forwarding address" })).toHaveAttribute("href", "/me/email");
    expect(screen.queryByText("Which email do you use?")).toBeNull();

    const group = await screen.findByRole("region", { name: "Forwarded emails" });
    expect(within(group).getByText("Forwarded")).toBeInTheDocument();
    expect(within(group).getByText(/1 email you forwarded · last received Today, 11:05/)).toBeInTheDocument();
    expect(within(group).getByText(/came .+ · received Today, 11:05/)).toBeInTheDocument();
  });
});
