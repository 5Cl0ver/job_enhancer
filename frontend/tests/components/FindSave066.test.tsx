/**
 * Spec 066 B: find → save. One Save everywhere, with "Saved to My Jobs ›
 * folder", Open and Undo in the toast; Skip has Undo; Saved links to the
 * job; Save this search; Mark these seen waits for Undo. Invented data only.
 */
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Btn = { label: string; onClick: () => void };
type Opts = { action?: Btn; cancel?: Btn; description?: string; onAutoClose?: () => void; onDismiss?: () => void };

const { get, post, del, toasts, phone, ApiErr } = vi.hoisted(() => ({
  ApiErr: class ApiErr extends Error {},
  get: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
  toasts: [] as { text: string; opts: Opts }[],
  phone: { value: false },
}));

vi.mock("sonner", () => {
  const push = (text: string, opts: Opts = {}) => {
    toasts.push({ text, opts });
    return toasts.length;
  };
  return { toast: Object.assign(push, { success: push, error: push, dismiss: vi.fn() }), Toaster: () => null };
});

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    put: vi.fn(),
    patch: vi.fn(),
    delete: (...a: unknown[]) => del(...a),
    getBlob: vi.fn(),
  },
  ApiError: ApiErr,
  getAccessToken: vi.fn().mockResolvedValue("token"),
  sendOnExit: vi.fn(),
  API_BASE: "http://localhost:8000",
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: {} }) }));
vi.mock("@/hooks/useIsPhone", () => ({ useIsPhone: () => phone.value }));

import { ScoutResults } from "@/components/scout/ScoutResults";
import { SearchResults } from "@/components/jobs/SearchResults";
import { SaveButton } from "@/components/jobs/SaveButton";
import { SaveSearchButton } from "@/components/jobs/SaveSearchButton";
import { SavedSearchResults } from "@/components/find/SavedSearchResults";
import type { FindingItem } from "@/lib/scout";

function Where() {
  const loc = useLocation();
  return <span data-testid="where">{loc.pathname}</span>;
}

function show(ui: React.ReactNode, at = "/find/results") {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    mutationCache: new MutationCache({ onError: () => {} }),
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="*" element={ui} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const last = (text: string | RegExp) =>
  [...toasts].reverse().find((t) => (typeof text === "string" ? t.text === text : text.test(t.text)));

function finding(id: string, over: Partial<FindingItem> = {}): FindingItem {
  return {
    id,
    run_id: "r1",
    run_name: "Board bot",
    track_id: null,
    source: "lever",
    search_title: null,
    title: `Job ${id}`,
    company: "Larkspur Tools",
    location: "Fairview, OR",
    level: "mid",
    years_asked: 2,
    posted: "1 day ago",
    url: `https://jobs.example.test/${id}`,
    fit: 8,
    claude_fit: 8,
    band: "best",
    min_fit: 6,
    why_fit: "",
    gaps: "",
    app_note: null,
    status: "new",
    outcome: "picked",
    facts_from: "copy",
    can_save: true,
    saved_job_id: null,
    job_listing_id: null,
    found_at: "2026-12-01T10:00:00Z",
    ...over,
  };
}

const PAGE = {
  items: [finding("a", { title: "Help Desk Analyst" }), finding("b", { title: "Field Technician" })],
  counts: { best: 2, possible: 0, long_shot: 0, new: 2, saved: 0, passed: 0, hidden: 0 },
  next: null,
};

const LISTING = {
  id: "L1",
  external_id: "x1",
  source: "adzuna",
  title: "Network Technician",
  company: "Oakridge Supply",
  location: "Fairview, OR",
  is_remote: false,
  description: "Keep the network up.",
  apply_url: "https://jobs.example.test/oak/1",
  is_expired: false,
  created_at: "2026-12-01T10:00:00Z",
};

const SAVED_L1 = { id: "S1", job_listing_id: "L1", collection_id: "c1", job_listing: LISTING };

beforeEach(() => {
  vi.clearAllMocks();
  toasts.length = 0;
  phone.value = false;
  get.mockImplementation((path: string) => {
    if (path.startsWith("/v1/scout/findings")) return Promise.resolve(PAGE);
    if (path.startsWith("/v1/jobs/")) return Promise.resolve({ results: [LISTING], meta: { page: 1, page_size: 20, total: 1, total_pages: 1 }, live: true, note: null });
    if (path.startsWith("/v1/collections")) return Promise.resolve([{ id: "c1", name: "Network jobs" }]);
    if (path.startsWith("/v1/usage")) return Promise.resolve({ kinds: {} });
    return Promise.resolve([]);
  });
});

describe("bot results", () => {
  it("Skip says Skipped, with Undo", async () => {
    post.mockResolvedValue(finding("a", { status: "passed" }));
    show(<ScoutResults />);
    const row = (await screen.findByText("Help Desk Analyst")).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "Skip" }));
    await waitFor(() => expect(last("Skipped")).toBeDefined());
    await act(async () => last("Skipped")!.opts.action!.onClick());
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/scout/findings/a/restore", {}));
  });

  it("Save (not Keep): Saved to My Jobs › folder, Open goes to the job, Undo unsaves", async () => {
    post.mockImplementation((path: string) =>
      path.endsWith("/save")
        ? Promise.resolve({
            finding_id: "a",
            saved_job_id: "S9",
            already: false,
            folder: { id: "c1", name: "Network jobs" },
            job_listing_id: "L9",
          })
        : Promise.resolve(finding("a")),
    );
    show(<ScoutResults />);
    const row = (await screen.findByText("Help Desk Analyst")).closest("li")!;
    expect(within(row).queryByRole("button", { name: "Keep" })).toBeNull();
    await userEvent.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(last("Saved to My Jobs › Network jobs")).toBeDefined());
    const t = last("Saved to My Jobs › Network jobs")!;
    expect(t.opts.action?.label).toBe("Undo");
    expect(t.opts.cancel?.label).toBe("Open");
    await act(async () => t.opts.action!.onClick());
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/scout/findings/a/unsave", {}));
    await act(async () => t.opts.cancel!.onClick());
    expect(screen.getByTestId("where")).toHaveTextContent("/jobs/L9");
  });

  it("Undo on a job that's in use now says so, and leaves it", async () => {
    const IN_USE = "It's in use now. Remove it from My Jobs if you want.";
    post.mockImplementation((path: string) =>
      path.endsWith("/save")
        ? Promise.resolve({
            finding_id: "a",
            saved_job_id: "S9",
            already: false,
            folder: { id: "c1", name: "Network jobs" },
            job_listing_id: "L9",
          })
        : Promise.reject(new ApiErr(JSON.stringify({ detail: IN_USE }))),
    );
    show(<ScoutResults />);
    const row = (await screen.findByText("Help Desk Analyst")).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(last("Saved to My Jobs › Network jobs")).toBeDefined());
    await act(async () => last("Saved to My Jobs › Network jobs")!.opts.action!.onClick());
    await waitFor(() => expect(last(IN_USE)).toBeDefined());
  });

  it("phone: the filters fold behind one Filters button", async () => {
    phone.value = true;
    show(<ScoutResults />);
    await screen.findByText("Help Desk Analyst");
    expect(screen.queryByRole("combobox", { name: "Sort" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Filters/ }));
    expect(screen.getByRole("combobox", { name: "Sort" })).toBeInTheDocument();
  });
});

describe("board search", () => {
  it("Save: toast with Open and Undo; Saved links to the job", async () => {
    post.mockResolvedValue(SAVED_L1);
    show(<SearchResults searchParams={{ q: "network" }} />, "/find/boards?q=network");
    await userEvent.click(await screen.findByRole("button", { name: "Save Network Technician" }));
    await waitFor(() => expect(last("Saved to My Jobs › Network jobs")).toBeDefined());
    const t = last("Saved to My Jobs › Network jobs")!;
    expect(t.opts.cancel?.label).toBe("Open");
    expect(t.opts.action?.label).toBe("Undo");
    const pill = await screen.findByRole("link", { name: /Saved/ });
    expect(pill).toHaveAttribute("href", "/jobs/L1");
    await act(async () => t.opts.action!.onClick());
    await waitFor(() => expect(del).toHaveBeenCalledWith("/v1/saved-jobs/S1"));
  });
});

describe("saved-search results", () => {
  it("Save has Undo, and Saved opens the job instead of removing it", async () => {
    post.mockResolvedValue(SAVED_L1);
    show(<SaveButton jobId="L1" title="Network Technician" />);
    await userEvent.click(await screen.findByRole("button", { name: /Save/ }));
    await waitFor(() => expect(last(/^Saved to My Jobs/)).toBeDefined());
    expect(last(/^Saved to My Jobs/)!.opts.action?.label).toBe("Undo");
    const saved = await screen.findByRole("link", { name: /Saved/ });
    expect(saved).toHaveAttribute("href", "/jobs/L1");
    await userEvent.click(saved);
    expect(del).not.toHaveBeenCalled();
  });

  it("Mark these seen waits for Undo before it sends", async () => {
    get.mockImplementation((path: string) =>
      path === "/v1/saved-searches/matches"
        ? Promise.resolve({
            total_new: 2,
            matches: [
              {
                search: { id: "ss1", name: "Network in Fairview" },
                new_count: 2,
                new_jobs: [LISTING, { ...LISTING, id: "L2", title: "Cabling Tech" }],
              },
            ],
          })
        : Promise.resolve([]),
    );
    show(<SavedSearchResults />);
    await userEvent.click(await screen.findByRole("button", { name: /Mark these seen/ }));
    const t = last("2 marked seen")!;
    expect(t).toBeDefined();
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByText("Cabling Tech")).toBeNull();
    // Undo: nothing sent, the jobs come back.
    await act(async () => t.opts.action!.onClick());
    expect(await screen.findByText("Cabling Tech")).toBeInTheDocument();
    await act(async () => t.opts.onAutoClose?.());
    expect(post).not.toHaveBeenCalled();
    // Again, and this time the toast closes on its own: sent once.
    await userEvent.click(screen.getByRole("button", { name: /Mark these seen/ }));
    const t2 = last("2 marked seen")!;
    await act(async () => t2.opts.onAutoClose?.());
    await act(async () => t2.opts.onDismiss?.());
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/saved-searches/mark-seen", {}));
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe("save this search", () => {
  it("is called Save this search, and says where it went", async () => {
    post.mockResolvedValue({ id: "ss2", q: "network" });
    show(<SaveSearchButton />, "/find/boards?q=network");
    await userEvent.click(await screen.findByRole("button", { name: "Save this search" }));
    await waitFor(() => expect(last("Search saved · see it in My bots")).toBeDefined());
    const t = last("Search saved · see it in My bots")!;
    await act(async () => (t.opts.action ?? t.opts.cancel)!.onClick());
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/find$/);
  });
});
