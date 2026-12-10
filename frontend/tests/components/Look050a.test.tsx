/**
 * Spec 050 A: look before you act. Today's finds open in place before Keep
 * or Skip, one count of found jobs, one Apply per job, and Remove with Undo.
 * Invented people, places and companies only.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { get, post, del, exitSend, toasts } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
  exitSend: vi.fn(),
  toasts: [] as { text: string; opts: Record<string, unknown> }[],
}));

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    patch: vi.fn(),
    put: vi.fn(),
    delete: (...a: unknown[]) => del(...a),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  sendOnExit: (...a: unknown[]) => exitSend(...a),
  API_BASE: "http://localhost:8000",
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: {} }) }));
vi.mock("sonner", () => ({
  toast: Object.assign(
    (text: string, opts: Record<string, unknown> = {}) => {
      toasts.push({ text, opts });
      return toasts.length;
    },
    { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
  ),
}));

import { TodayCard } from "@/components/today/TodayCard";
import { JobCard } from "@/components/jobs/JobCard";
import { SavedJobsBody } from "@/components/jobs/SavedJobsBody";
import { SaveButton } from "@/components/jobs/SaveButton";
import { AddPostingLink } from "@/components/jobs/RenameJob";
import { JobDetailPage } from "@/routes/JobDetailPage";
import { resetUndoRemoves } from "@/hooks/useUndoRemove";

const FIND_A = {
  id: "f1",
  title: "Service Desk Analyst for the Northside Clinic Network",
  company: "Blue Harbor Co",
  fit: 8,
  band: "best",
  source: "lever",
  why: ["Title matches Service Desk Analyst"],
  url: "https://jobs.example.com/blue-harbor/1",
  location: "Maplecrest, TX",
  ai_note: "Strong match for your help desk years.",
  reasons: [
    { text: "Title matches Service Desk Analyst", plus: true },
    { text: "Has 4 of 5 key skills", plus: true },
    { text: "Pay is under your minimum", plus: false },
  ],
};
const FIND_B = {
  id: "f2",
  title: "IT Technician",
  company: "Maplewood Schools",
  fit: 7,
  band: "best",
  source: "greenhouse",
  why: [],
  url: "https://jobs.example.com/maplewood/2",
};

let routes: Record<string, unknown>;

function serve(path: string) {
  const clean = path.split("?")[0];
  return Promise.resolve(clean in routes ? routes[clean] : []);
}

beforeEach(() => {
  vi.clearAllMocks();
  resetUndoRemoves();
  toasts.length = 0;
  routes = {
    "/v1/notify/today": {
      headline: "",
      counts: { new: 2, great: 2, filtered: 0, to_review: 7 },
      needs_you: [],
      top: [FIND_A, FIND_B],
    },
    "/v1/actions/needs-you": {
      count: 1,
      items: [{ kind: "results", title: "7 found jobs to look at", detail: "Keep or skip them.", count: 7 }],
    },
    "/v1/actions/pending": [],
    "/v1/onboarding": null,
    "/v1/saved-jobs": [],
  };
  get.mockImplementation(serve);
});

function wrap(ui: React.ReactNode, path = "/jobs") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Today's new finds", () => {
  it("a row opens in place: full title, every reason, the AI's note, the posting", async () => {
    const user = userEvent.setup();
    wrap(<TodayCard />);
    const row = await screen.findByRole("button", { name: /^Service Desk Analyst for the Northside/ });
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("find-detail")).not.toBeInTheDocument();

    await user.click(row);
    expect(row).toHaveAttribute("aria-expanded", "true");
    const detail = screen.getByTestId("find-detail");
    expect(within(detail).getByText("Maplecrest, TX")).toBeInTheDocument();
    expect(within(detail).getByText("+ Has 4 of 5 key skills")).toBeInTheDocument();
    expect(within(detail).getByText("− Pay is under your minimum")).toBeInTheDocument();
    expect(within(detail).getByText("Strong match for your help desk years.")).toBeInTheDocument();
    expect(within(detail).getByRole("link", { name: /Open posting/ })).toHaveAttribute(
      "href",
      "https://jobs.example.com/blue-harbor/1",
    );
  });

  it("Skip passes on it, with Undo", async () => {
    post.mockResolvedValue({});
    const user = userEvent.setup();
    wrap(<TodayCard />);
    await user.click(await screen.findByRole("button", { name: "Skip IT Technician" }));
    expect(post).toHaveBeenCalledWith("/v1/scout/findings/f2/pass", {});
    await waitFor(() => expect(screen.queryByText("IT Technician")).not.toBeInTheDocument());
    const skipped = toasts.find((t) => t.text === "Skipped");
    expect(skipped).toBeDefined();
    await act(async () => {
      (skipped!.opts.action as { onClick: () => void }).onClick();
    });
    expect(post).toHaveBeenLastCalledWith("/v1/scout/findings/f2/restore", {});
    expect(await screen.findByText("IT Technician")).toBeInTheDocument();
  });

  it("only the row being kept waits; the others stay pressable", async () => {
    let finish: (v: unknown) => void = () => {};
    post.mockImplementation(() => new Promise((r) => (finish = r)));
    const user = userEvent.setup();
    wrap(<TodayCard />);
    const keepA = await screen.findByRole("button", { name: /Keep Service Desk Analyst/ });
    await user.click(keepA);
    expect(keepA).toBeDisabled();
    expect(screen.getByRole("button", { name: "Keep IT Technician" })).toBeEnabled();
    await act(async () => finish({ finding_id: "f1", saved_job_id: "s1", already: true, folder: { id: null, name: "IT" } }));
    expect(await screen.findByText("Kept")).toBeInTheDocument();
  });

  it("one count, said once: no second 'found jobs' line from Needs you", async () => {
    wrap(<TodayCard />);
    const today = await screen.findByRole("region", { name: "Today" });
    expect(await within(today).findByText("7 found jobs to look at")).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/actions/needs-you"));
    expect(within(today).getAllByText(/found jobs to look at/)).toHaveLength(1);
    expect(within(today).queryByRole("heading", { name: "Needs you" })).not.toBeInTheDocument();
    expect(within(today).getByRole("link", { name: /See all 7 in Find/ })).toHaveAttribute(
      "href",
      "/find/results?status=new",
    );
  });

  it("a kept job stays in its place; the next find doesn't slide under your finger", async () => {
    post.mockResolvedValue({ finding_id: "f1", saved_job_id: "s1", already: false, folder: { id: null, name: "IT" } });
    const user = userEvent.setup();
    wrap(<TodayCard />);
    await user.click(await screen.findByRole("button", { name: /Keep Service Desk Analyst/ }));
    // The server's next Today no longer has it, and has a new one on top.
    routes["/v1/notify/today"] = {
      headline: "",
      counts: { new: 2, great: 2, filtered: 0, to_review: 6 },
      needs_you: [],
      top: [{ ...FIND_B, id: "f9", title: "Field Technician" }, FIND_B],
    };
    expect(await screen.findByText("Kept")).toBeInTheDocument();
    await waitFor(() =>
      expect(get.mock.calls.filter(([p]) => p === "/v1/notify/today").length).toBeGreaterThan(1),
    );
    const rows = screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(rows[0]).toMatch(/Service Desk Analyst.*Kept/);
    expect(rows[1]).toMatch(/IT Technician/);
    expect(screen.queryByText("Field Technician")).not.toBeInTheDocument();
  });

  it("no link to the list you're already on", async () => {
    wrap(<TodayCard />, "/find/results?status=new");
    await screen.findByRole("region", { name: "Today" });
    expect(screen.queryByRole("link", { name: /in Find/ })).not.toBeInTheDocument();
  });
});

// --------------------------------------------------------------------------
// One Apply
// --------------------------------------------------------------------------
const LISTING = {
  id: "l1",
  title: "Systems Administrator",
  company: "Vellacor",
  location: "Springfield, IL",
  is_remote: false,
  is_expired: false,
  source: "manual",
  salary_min: null,
  salary_max: null,
  salary_period: null,
  currency: null,
  job_type: null,
  posted_at: null,
  description: null,
  apply_url: "https://careers.vellacor.example/jobs/1",
};

function saved(id: string, title: string) {
  return {
    id,
    job_listing_id: `listing-${id}`,
    pipeline_stage_id: null,
    applied_at: null,
    emailed_at: null,
    flagged_for_research: false,
    notes: null,
    created_at: "2026-11-12T09:00:00Z",
    last_stage_change: "2026-11-12T09:00:00Z",
    origin: null,
    scout: null,
    job_listing: { ...LISTING, id: `listing-${id}`, title },
  };
}

describe("one Apply per job", () => {
  it("a job card has the one Apply, not the old Apply Now, and asks nothing per card", () => {
    wrap(<JobCard job={LISTING as never} savedJob={saved("1", "Systems Administrator") as never} isSaved />);
    expect(screen.getByRole("button", { name: "Apply" })).toBeInTheDocument();
    expect(screen.queryByText(/Apply Now/)).not.toBeInTheDocument();
    expect(get.mock.calls.some(([p]) => String(p).startsWith("/v1/apply/runs"))).toBe(false);
  });

  it("no posting link: 'add one' opens the link form, cursor in the link", async () => {
    const user = userEvent.setup();
    const sj = saved("1", "Systems Administrator");
    wrap(<AddPostingLink savedJob={{ ...sj, job_listing: { ...sj.job_listing, apply_url: "" } } as never} />);
    await user.click(screen.getByRole("button", { name: /No posting link — add one/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Add the posting link" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Link")).toHaveFocus();
  });

  it("the job's pop-up: one Apply, the posting a small link beside it", async () => {
    routes["/v1/saved-jobs/"] = [saved("1", "Systems Administrator")];
    get.mockImplementation((path: string) => {
      if (path.startsWith("/v1/jobs/")) return new Promise(() => {});
      if (path.startsWith("/v1/saved-jobs")) return Promise.resolve([saved("1", "Systems Administrator")]);
      return serve(path);
    });
    const user = userEvent.setup();
    wrap(<SavedJobsBody />);
    await user.click(await screen.findByRole("button", { name: "Systems Administrator" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("button", { name: /^Apply$/ })).toHaveLength(1);
    expect(within(dialog).getByRole("link", { name: /Open job posting/ })).toHaveAttribute(
      "href",
      "https://careers.vellacor.example/jobs/1",
    );
  });
});

// --------------------------------------------------------------------------
// Remove with Undo
// --------------------------------------------------------------------------
describe("Remove with Undo", () => {
  beforeEach(() => {
    get.mockImplementation((path: string) => {
      if (path.startsWith("/v1/saved-jobs"))
        return Promise.resolve([saved("1", "Systems Administrator"), saved("2", "Help Desk Lead")]);
      return serve(path);
    });
    del.mockResolvedValue(undefined);
  });

  const removeIt = async () => {
    const user = userEvent.setup();
    wrap(<SavedJobsBody />);
    const card = (await screen.findByText("Help Desk Lead")).closest("[draggable]") as HTMLElement;
    await user.click(within(card).getByRole("button", { name: /Remove/ }));
    await waitFor(() => expect(screen.queryByText("Help Desk Lead")).not.toBeInTheDocument());
    const t = toasts.find((x) => x.text === "Job removed");
    expect(t).toBeDefined();
    return t!;
  };

  it("Undo puts it back and nothing is deleted", async () => {
    const t = await removeIt();
    await act(async () => (t.opts.action as { onClick: () => void }).onClick());
    expect(await screen.findByText("Help Desk Lead")).toBeInTheDocument();
    // The toast closing after Undo deletes nothing.
    await act(async () => (t.opts.onDismiss as () => void)());
    expect(del).not.toHaveBeenCalled();
  });

  it("deletes only when the toast goes away", async () => {
    const t = await removeIt();
    expect(del).not.toHaveBeenCalled();
    await act(async () => (t.opts.onAutoClose as () => void)());
    expect(del).toHaveBeenCalledWith("/v1/saved-jobs/2");
    expect(del).toHaveBeenCalledTimes(1);
  });
});

describe("Remove with Undo, everywhere", () => {
  beforeEach(() => {
    get.mockImplementation((path: string) => {
      if (path.startsWith("/v1/saved-jobs"))
        return Promise.resolve([saved("1", "Systems Administrator"), saved("2", "Help Desk Lead")]);
      if (path.startsWith("/v1/jobs/")) return Promise.resolve({ ...LISTING, id: "listing-2", title: "Help Desk Lead" });
      return serve(path);
    });
    del.mockResolvedValue(undefined);
  });

  it("closing the tab inside the Undo window still deletes (keepalive)", async () => {
    const user = userEvent.setup();
    wrap(<SavedJobsBody />);
    const card = (await screen.findByText("Help Desk Lead")).closest("[draggable]") as HTMLElement;
    await user.click(within(card).getByRole("button", { name: /Remove/ }));
    await waitFor(() => expect(toasts.some((t) => t.text === "Job removed")).toBe(true));
    // The token is read early, while there is still time.
    await act(async () => {});
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(exitSend).toHaveBeenCalledWith("/v1/saved-jobs/2", "DELETE", "token");
    // The toast closing afterwards sends nothing more.
    const t = toasts.find((x) => x.text === "Job removed")!;
    await act(async () => (t.opts.onAutoClose as () => void)());
    expect(del).not.toHaveBeenCalled();
    expect(exitSend).toHaveBeenCalledTimes(1);
  });

  it("Undo pressed: closing the tab deletes nothing", async () => {
    const user = userEvent.setup();
    wrap(<SavedJobsBody />);
    const card = (await screen.findByText("Help Desk Lead")).closest("[draggable]") as HTMLElement;
    await user.click(within(card).getByRole("button", { name: /Remove/ }));
    const t = await waitFor(() => toasts.find((x) => x.text === "Job removed")!);
    await act(async () => (t.opts.action as { onClick: () => void }).onClick());
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(exitSend).not.toHaveBeenCalled();
  });

  it("the job page's Remove goes back to My Jobs, with Undo", async () => {
    function Where() {
      const loc = useLocation();
      return <span data-testid="where">{loc.pathname}</span>;
    }
    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/jobs/listing-2"]}>
          <Routes>
            <Route path="/jobs/:id" element={<JobDetailPage />} />
            <Route path="/jobs" element={<SavedJobsBody />} />
          </Routes>
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    // Remove sits in the page's ⋯ menu (spec 061).
    await user.click(await screen.findByRole("button", { name: "More for this job" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove job" }));
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/jobs$/);
    const t = toasts.find((x) => x.text === "Job removed");
    expect(t).toBeDefined();
    expect(del).not.toHaveBeenCalled();
    // Gone from My Jobs while the toast is up; Undo brings it back.
    expect(await screen.findByText("Systems Administrator")).toBeInTheDocument();
    expect(screen.queryByText("Help Desk Lead")).not.toBeInTheDocument();
    await act(async () => (t!.opts.action as { onClick: () => void }).onClick());
    expect(await screen.findByText("Help Desk Lead")).toBeInTheDocument();
    expect(del).not.toHaveBeenCalled();
  });

  it("a Saved button: unsave waits for Undo; pressing Save again is Undo", async () => {
    const user = userEvent.setup();
    wrap(<SaveButton jobId="listing-2" />);
    await user.click(await screen.findByRole("button", { name: /Saved/ }));
    expect(await screen.findByRole("button", { name: /^Save$/ })).toBeInTheDocument();
    expect(toasts.some((t) => t.text === "Job removed")).toBe(true);
    await user.click(screen.getByRole("button", { name: /^Save$/ }));
    expect(await screen.findByRole("button", { name: /Saved/ })).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(del).not.toHaveBeenCalled();
    expect(exitSend).not.toHaveBeenCalled();
  });
});
