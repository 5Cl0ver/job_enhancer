/**
 * 066 A, in the email screens: an Undo that left a job the user moved on
 * since says so (never "put back"), and approving a job that's already
 * further on shows the server's own words. Invented people and jobs.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { act } from "react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { get, post, toasts } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  toasts: [] as { text: string; opts?: Record<string, unknown> }[],
}));

vi.mock("sonner", () => {
  const toast = Object.assign(
    (text: string, opts?: Record<string, unknown>) => toasts.push({ text, opts }),
    {
      success: (text: string, opts?: Record<string, unknown>) => toasts.push({ text, opts }),
      error: (text: string, opts?: Record<string, unknown>) => toasts.push({ text, opts }),
    },
  );
  return { toast, Toaster: () => null };
});

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    getBlob: vi.fn(),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  sendOnExit: vi.fn(),
  API_BASE: "http://localhost:8000",
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: {} }) }));

import TodayPage from "@/routes/TodayPage";
import { InboxRow } from "@/components/email/InboxRow";
import { MOVED_SINCE, type DetectedEvent } from "@/hooks/useEmailAccount";
import { ApiError } from "@/lib/api";

let api: Record<string, unknown>;

function answer(path: string) {
  const hits = Object.keys(api)
    .filter((p) => path.startsWith(p))
    .sort((a, b) => b.length - a.length);
  return Promise.resolve(hits.length ? api[hits[0]] : []);
}

beforeEach(() => {
  vi.clearAllMocks();
  toasts.length = 0;
  api = {
    "/v1/users/me": { id: "u1", email: "sam@example.test", name: "Sam Rivera", role: "user", follow_up_days: 7 },
    "/v1/pipeline-stages/": [],
    "/v1/saved-jobs/": [],
    "/v1/notify/today": { headline: "", counts: { new: 0, great: 0, filtered: 0, to_review: 0 }, needs_you: [], top: [] },
    "/v1/actions/needs-you": { count: 0, items: [] },
    "/v1/actions/pending": [],
    "/v1/email/events": [],
    "/v1/onboarding": { welcome: { step: 3, done: true }, checklist_hidden: true, items: [], required_done: 0, required_total: 0 },
    "/v1/apply/runs": [],
  };
  get.mockImplementation(answer);
});

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/today"]}>
        <Routes>
          <Route path="/today" element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const WAITING: DetectedEvent = {
  id: "e1",
  saved_job_id: "s1",
  job_listing_id: "l1",
  event_type: "interview",
  target_stage: "Interview",
  status: "pending",
  company: "Northwind Labs",
  title: "Frontend Developer",
  from_addr: "jobs@northwind.example",
  subject: "Interview",
  mail_link: null,
  created_at: "2026-12-09T08:00:00Z",
} as DetectedEvent;

describe("Undo when the job has moved on since", () => {
  it("an update the app moved: Undo says the job stays where it is", async () => {
    post.mockResolvedValue({ ...WAITING, status: "dismissed", moved_since: true });
    const onResult = vi.fn();
    const user = userEvent.setup();
    wrap(<InboxRow ev={{ ...WAITING, status: "auto_applied" }} onResult={onResult} />);
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(onResult).toHaveBeenCalled());
    expect(onResult.mock.calls[0][0].text).toBe(MOVED_SINCE);
  });

  it("an update you approved: its Undo says so too", async () => {
    post.mockImplementation(async (path: string) =>
      path.endsWith("/undo") ? { ...WAITING, moved_since: true } : { ...WAITING, status: "applied" },
    );
    const onResult = vi.fn();
    const user = userEvent.setup();
    wrap(<InboxRow ev={WAITING} onResult={onResult} />);
    await user.click(screen.getByRole("button", { name: /Move to Interview/ }));
    await waitFor(() => expect(onResult).toHaveBeenCalled());
    act(() => onResult.mock.calls[0][0].undo());
    await waitFor(() => expect(toasts.map((t) => t.text)).toContain(MOVED_SINCE));
  });
});

describe("Approving on Today", () => {
  it("says the server's words when the job is already further on", async () => {
    api["/v1/email/events"] = [WAITING];
    post.mockRejectedValue(new (ApiError as unknown as new (m: string) => Error)("already at or past that stage"));
    const user = userEvent.setup();
    wrap(<TodayPage />);
    await user.click(await screen.findByRole("button", { name: "Move to Interview" }));
    await waitFor(() => expect(toasts.map((t) => t.text)).toContain("already at or past that stage"));
  });
});
