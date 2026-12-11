/**
 * Spec 070 B: a posting that looks closed drops out of Today › Next to
 * apply (one line says how many, "show" brings them back), the job's page
 * and pop-up say so with when it was checked, Check again and Open anyway,
 * and Find marks it. Invented companies and jobs.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock("sonner", () => {
  const toast = Object.assign(() => undefined, { success: () => undefined, error: () => undefined });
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

import { NextToApply } from "@/components/today/TodayParts";
import { JobDetailDialog } from "@/components/tracker/JobDetailDialog";
import { SearchResults } from "@/components/jobs/SearchResults";
import { JobDetailPage } from "@/routes/JobDetailPage";

const STAGES = [
  { id: "st0", name: "Interested", sort_order: 0 },
  { id: "st1", name: "Applied", sort_order: 1 },
];
const CHECKED = new Date(2026, 11, 10, 15, 14).toISOString();

function listing(n: number) {
  return {
    id: `l${n}`,
    external_id: `x${n}`,
    source: "manual",
    title: `Example Role ${n}`,
    company: "Northwind Example",
    location: "Springfield, IL",
    is_remote: false,
    description: "Count invented widgets.",
    apply_url: `https://careers-northwind.icims.com/jobs/1000${n}/example-role/job`,
    is_expired: false,
    created_at: "2026-12-02T10:00:00Z",
  };
}

function savedJob(n: number, extra: Record<string, unknown> = {}) {
  return {
    id: `s${n}`,
    user_id: "u1",
    job_listing_id: `l${n}`,
    collection_id: null,
    pipeline_stage_id: "st0",
    track_id: null,
    resume_id: null,
    cover_letter_id: null,
    origin: "manual",
    notes: null,
    applied_at: null,
    last_stage_change: `2026-12-0${n}T10:00:00Z`,
    is_archived: false,
    flagged_for_research: false,
    emailed_at: null,
    created_at: `2026-12-0${n}T10:00:00Z`,
    updated_at: `2026-12-0${n}T10:00:00Z`,
    posting_status: null,
    posting_checked_at: null,
    posting_closed_reason: null,
    job_listing: listing(n),
    ...extra,
  };
}

const CLOSED = {
  posting_status: "closed",
  posting_checked_at: CHECKED,
  posting_closed_reason: "iCIMS says: “The requested job could not be found” (200)",
};

let api: Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  api = {
    "/v1/users/me": { id: "u1", email: "sam@example.test", name: "Sam Rivera", role: "user" },
    "/v1/pipeline-stages/": STAGES,
    "/v1/saved-jobs/": [savedJob(1), savedJob(2, CLOSED), savedJob(3, CLOSED)],
    "/v1/ai/resumes": [],
    "/v1/ai/cover-letters": [],
    "/v1/jobs/l2": listing(2),
    "/v1/apply/runs": [],
  };
  get.mockImplementation((path: string) => {
    if (path.startsWith("/v1/jobs/?") || path.startsWith("/v1/jobs?"))
      return Promise.resolve({
        results: [listing(1), listing(2)],
        meta: { page: 1, page_size: 20, total: 2, total_pages: 1 },
        live: true,
        note: null,
      });
    const hits = Object.keys(api)
      .filter((p) => path.startsWith(p))
      .sort((a, b) => b.length - a.length);
    return Promise.resolve(hits.length ? api[hits[0]] : []);
  });
});

function wrap(ui: React.ReactNode, at = "/today") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="*" element={ui} />
          <Route path="/jobs/:id" element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Next to apply", () => {
  it("closed postings drop out, one line says how many, and show brings them back", async () => {
    const user = userEvent.setup();
    wrap(<NextToApply />);
    expect(await screen.findByText("Example Role 1")).toBeInTheDocument();
    expect(screen.queryByText("Example Role 2")).toBeNull();
    expect(screen.queryByText("Example Role 3")).toBeNull();
    const line = screen.getByTestId("closed-hidden");
    expect(line).toHaveTextContent("2 closed postings hidden · show");
    await user.click(within(line).getByRole("button", { name: "show" }));
    expect(await screen.findByText("Example Role 2")).toBeInTheDocument();
    expect(screen.getByText("Example Role 3")).toBeInTheDocument();
    expect(screen.getAllByText("Closed")).toHaveLength(2);
    expect(screen.getByTestId("closed-hidden")).toHaveTextContent("2 closed postings shown · hide");
  });

  it("no line when nothing is closed", async () => {
    api["/v1/saved-jobs/"] = [savedJob(1), savedJob(2, { posting_status: "unknown", posting_checked_at: CHECKED })];
    wrap(<NextToApply />);
    expect(await screen.findByText("Example Role 2")).toBeInTheDocument();
    expect(screen.queryByTestId("closed-hidden")).toBeNull();
  });

  it("all closed: the section stays, with the line", async () => {
    api["/v1/saved-jobs/"] = [savedJob(2, CLOSED)];
    wrap(<NextToApply />);
    expect(await screen.findByTestId("closed-hidden")).toHaveTextContent("1 closed posting hidden · show");
    expect(screen.queryByText("Example Role 2")).toBeNull();
  });
});

describe("the job's page", () => {
  it("says it looks closed with when, Check again and Open anyway; Open application stays", async () => {
    post.mockResolvedValue({ posting_status: "open", posting_checked_at: CHECKED, posting_closed_reason: "iCIMS still shows the posting (200)" });
    const user = userEvent.setup();
    wrap(<JobDetailPage />, "/jobs/l2");
    const note = await screen.findByTestId("posting-closed");
    expect(note).toHaveTextContent("This posting looks closed (checked Dec 10, 3:14 PM)");
    const anyway = within(note).getByRole("link", { name: /Open anyway/ });
    expect(anyway).toHaveAttribute("href", listing(2).apply_url);
    expect(anyway).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("button", { name: /Open application/ })).toBeEnabled();
    await user.click(within(note).getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/saved-jobs/s2/posting-check", {}));
  });

  it("an open job offers the check, and never runs it on load", async () => {
    api["/v1/jobs/l1"] = listing(1);
    wrap(<JobDetailPage />, "/jobs/l1");
    expect(await screen.findByRole("button", { name: "Check if it's still open" })).toBeInTheDocument();
    expect(screen.queryByTestId("posting-closed")).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });
});

describe("the pop-up", () => {
  it("says it looks closed under Open application", async () => {
    const sj = savedJob(2, CLOSED);
    wrap(<JobDetailDialog savedJob={sj as never} open onOpenChange={() => undefined} />);
    const note = await screen.findByTestId("posting-closed");
    expect(note).toHaveTextContent("This posting looks closed (checked Dec 10, 3:14 PM)");
    expect(within(note).getByRole("button", { name: "Check again" })).toBeInTheDocument();
    expect(within(note).getByRole("link", { name: /Open anyway/ })).toBeInTheDocument();
  });
});

describe("Find", () => {
  it("marks a saved job whose posting looks closed", async () => {
    wrap(<SearchResults searchParams={{ q: "example" }} />, "/find/boards?q=example");
    const closedRow = await screen.findByRole("listitem", { name: "Example Role 2" });
    expect(await within(closedRow).findByTestId("result-closed")).toHaveTextContent("Closed");
    const openRow = screen.getByRole("listitem", { name: "Example Role 1" });
    expect(within(openRow).queryByTestId("result-closed")).toBeNull();
  });
});
