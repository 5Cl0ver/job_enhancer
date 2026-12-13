import {
  MutationCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const { said } = vi.hoisted(() => ({ said: [] as { text: string; opts?: { description?: string } }[] }));

vi.mock("sonner", () => ({
  toast: Object.assign((text: string, opts?: { description?: string }) => said.push({ text, opts }), {
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

vi.mock("@/lib/api", () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

const phone = { value: false };
vi.mock("@/hooks/useIsPhone", () => ({ useIsPhone: () => phone.value }));

// jsdom has no PointerEvent: a MouseEvent carries clientX for the swipes.
if (!("PointerEvent" in window)) {
  class PointerEventShim extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
    }
  }
  Object.assign(window, { PointerEvent: PointerEventShim });
}

import { toast } from "sonner";
import { ScoutResults } from "@/components/scout/ScoutResults";
import type { FindingItem, FindingPage } from "@/lib/scout";

function item(id: string, over: Partial<FindingItem>): FindingItem {
  return {
    id,
    run_id: "r1",
    run_name: "LinkedIn · IT Admin · 10 · last 7 days",
    track_id: "t1",
    source: "linkedin",
    search_title: null,
    title: `Job ${id}`,
    company: "Vellacor",
    location: "Springfield, IL",
    level: "mid",
    years_asked: 3,
    posted: "2 days ago",
    url: `https://www.linkedin.com/jobs/view/${id}`,
    fit: 7,
    claude_fit: 7,
    band: "best",
    min_fit: 6,
    why_fit: "Runs Microsoft 365 daily",
    gaps: "No Intune cert",
    app_note: null,
    status: "new",
    outcome: "picked",
    facts_from: "copy",
    can_save: true,
    saved_job_id: null,
    job_listing_id: null,
    found_at: "2026-11-20T10:00:00Z",
    ...over,
  };
}

const PAGE: FindingPage = {
  items: [
    item("a", { title: "Systems Administrator", fit: 8 }),
    item("b", {
      title: "IT Support Specialist",
      company: "Quillstone",
      fit: 7,
      can_save: false,
      can_save_anyway: true,
      outcome: "no_copy",
      facts_from: "claude",
    }),
    item("c", {
      title: "Senior Systems Engineer",
      fit: 5,
      claude_fit: 9,
      band: "possible",
      level: "senior",
      app_note: "Lowered to 5: senior role, you chose Entry–Mid",
    }),
    item("d", { title: "IT Director", fit: 2, band: "long_shot" }),
  ],
  counts: {
    best: 2,
    possible: 1,
    long_shot: 1,
    new: 4,
    saved: 1,
    passed: 0,
    hidden: 3,
  },
  next: null,
};

function show(at = "/?view=results") {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    mutationCache: new MutationCache({ onError: () => {} }),
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[at]}>
        <ScoutResults />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  said.length = 0;
  phone.value = false;
  get.mockReset();
  post.mockReset();
  get.mockImplementation((path: string) => {
    if (path.startsWith("/v1/scout/findings")) return Promise.resolve(PAGE);
    if (path === "/v1/scout/tracks") return Promise.resolve([]);
    return Promise.resolve([]);
  });
});

describe("Scout Results", () => {
  it("best first, long shots folded at the bottom (spec 082)", async () => {
    show();
    expect(await screen.findByText("Systems Administrator")).toBeInTheDocument();
    // Best then Possible, each card with its fit out of 10.
    expect(screen.getAllByTestId("finding-card")).toHaveLength(3);
    expect(screen.getByRole("button", { name: /Long shots \(1\)/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("IT Director")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Long shots/ }));
    expect(screen.getByText("IT Director")).toBeInTheDocument();
    // Opens on every run (spec 049: one list for all bots), new jobs, best first.
    expect(get).toHaveBeenCalledWith(
      "/v1/scout/findings?status=new&sort=fit&limit=100",
    );
  });

  it("shows Claude's facts, the level cap, and how to save a job that wasn't copied", async () => {
    show();
    expect(
      (await screen.findAllByText(
        "Vellacor · Springfield, IL · 2 days ago",
      ))[0],
    ).toBeInTheDocument();
    expect(
      screen.getByText("Lowered to 5: senior role, you chose Entry–Mid"),
    ).toBeInTheDocument();
    expect(screen.getByText("As Claude read it")).toBeInTheDocument();
    const open = screen.getByRole("link", { name: /Open and press Save/ });
    expect(open).toHaveAttribute(
      "href",
      "https://www.linkedin.com/jobs/view/b",
    );
    // Only the copied one can be saved from here.
    expect(
      screen.getAllByRole("button", { name: "Save" }),
    ).toHaveLength(2);
  });

  it("saves and passes on a job", async () => {
    post.mockResolvedValue({
      finding_id: "a",
      saved_job_id: "s1",
      already: false,
      folder: { id: "c1", name: "IT Admin" },
    });
    show();
    const row = (await screen.findByText("Systems Administrator")).closest(
      "li",
    )!;
    await userEvent.click(
      within(row).getByRole("button", { name: "Save" }),
    );
    expect(post).toHaveBeenCalledWith("/v1/scout/findings/a/save", {});
    // The kept one has left the list (spec 060): pass on another.
    const other = screen.getByText("Senior Systems Engineer").closest("li")!;
    await userEvent.click(within(other).getByRole("button", { name: "Skip" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/scout/findings/c/pass", {}),
    );
  });

  it("phone: Save / Skip are big, and a swipe saves or skips", async () => {
    phone.value = true;
    post.mockResolvedValue({
      finding_id: "a",
      saved_job_id: "s1",
      already: false,
      folder: { id: "c1", name: "IT Admin" },
    });
    show();
    expect(
      await screen.findByText(/Swipe a job right to save it to My Jobs/),
    ).toBeInTheDocument();
    const row = screen.getByText("Systems Administrator").closest("li")!;
    for (const name of ["Save", "Skip"]) {
      expect(within(row).getByRole("button", { name })).toHaveClass("max-md:h-11");
    }
    // A short drag is nothing.
    fireEvent.pointerDown(row, { clientX: 100 });
    fireEvent.pointerMove(row, { clientX: 130 });
    fireEvent.pointerUp(row, { clientX: 130 });
    expect(post).not.toHaveBeenCalled();
    // Right: kept.
    fireEvent.pointerDown(row, { clientX: 100 });
    fireEvent.pointerMove(row, { clientX: 260 });
    fireEvent.pointerUp(row, { clientX: 260 });
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/scout/findings/a/save", {}),
    );
    // Left: skipped (another job: the kept one has left the list, spec 060).
    const other = screen.getByText("Senior Systems Engineer").closest("li")!;
    fireEvent.pointerDown(other, { clientX: 300 });
    fireEvent.pointerMove(other, { clientX: 100 });
    fireEvent.pointerUp(other, { clientX: 100 });
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/scout/findings/c/pass", {}),
    );
  });

  it("a computer gets no swipe", async () => {
    show();
    const row = (await screen.findByText("Systems Administrator")).closest(
      "li",
    )!;
    fireEvent.pointerDown(row, { clientX: 100 });
    fireEvent.pointerMove(row, { clientX: 300 });
    fireEvent.pointerUp(row, { clientX: 300 });
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByText(/Swipe a job right/)).toBeNull();
  });

  it("Save takes the job off the list at once, before the server answers (spec 060)", async () => {
    // A slow server: the save hasn't answered yet.
    let answer!: (v: unknown) => void;
    post.mockReturnValue(new Promise((r) => (answer = r)));
    show();
    const row = (await screen.findByText("Systems Administrator")).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "Save" }));
    expect(post).toHaveBeenCalledWith("/v1/scout/findings/a/save", {});
    expect(screen.queryByText("Systems Administrator")).toBeNull();
    // The others stay, and it still says where it went once it's saved.
    expect(screen.getByText("IT Support Specialist")).toBeInTheDocument();
    answer({ finding_id: "a", saved_job_id: "s1", already: false, folder: { id: "c1", name: "IT Admin" } });
    await waitFor(() => expect(said.some((t) => t.text === "Saved to My Jobs › IT Admin")).toBe(true));
  });

  it("a Save that fails puts the job back and says so", async () => {
    post.mockRejectedValue(new Error("Couldn't save that job."));
    const error = vi.spyOn(toast, "error");
    // The list after the failure still has it (nothing was saved).
    show();
    const row = (await screen.findByText("Systems Administrator")).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(await screen.findByText("Systems Administrator")).toBeInTheDocument();
  });

  it("saves a job whose page wasn't copied with Save anyway", async () => {
    post.mockResolvedValue({
      finding_id: "b",
      saved_job_id: "s2",
      already: false,
      folder: { id: "c1", name: "IT Admin" },
    });
    show();
    const row = (await screen.findByText("IT Support Specialist")).closest(
      "li",
    )!;
    expect(
      within(row).queryByRole("button", { name: "Save" }),
    ).toBeNull();
    await userEvent.click(
      within(row).getByRole("button", { name: "Save anyway" }),
    );
    expect(post).toHaveBeenCalledWith("/v1/scout/findings/b/save", {
      anyway: true,
    });
    await waitFor(() =>
      expect(
        said.some(
          (t) =>
            t.text === "Saved to My Jobs › IT Admin" &&
            t.opts?.description === "The full posting is added when you open it.",
        ),
      ).toBe(true),
    );
    // Copied jobs don't offer it.
    const copied = screen.getByText("Systems Administrator").closest("li")!;
    expect(
      within(copied).queryByRole("button", { name: "Save anyway" }),
    ).toBeNull();
  });

  it("filters by status, with counts", async () => {
    show();
    await userEvent.click(await screen.findByRole("button", { name: /^Filter/ }));
    const hidden = await screen.findByRole("button", { name: "Hidden 3" });
    await userEvent.click(hidden);
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        "/v1/scout/findings?status=hidden&sort=fit&limit=100",
      ),
    );
    expect(screen.getByRole("button", { name: "Hidden 3" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("Hidden lists every job its count says, long shots too, each with why (spec 054)", async () => {
    const hidden = [
      item("h1", { title: "Desk Clerk", fit: 1, band: "long_shot", status: "hidden", outcome: "duplicate" }),
      item("h2", { title: "Night Auditor", fit: 2, band: "long_shot", status: "hidden", outcome: "too_far" }),
      item("h3", {
        title: "Field Tech",
        fit: 3,
        band: "long_shot",
        status: "hidden",
        outcome: "filtered",
        app_note: "It's remote; you want on-site or hybrid",
      }),
    ];
    get.mockImplementation((path: string) =>
      Promise.resolve(
        path.startsWith("/v1/scout/findings")
          ? { items: hidden, counts: { ...PAGE.counts, hidden: 3, long_shot: 3, best: 0, possible: 0 }, next: null }
          : [],
      ),
    );
    show("/?view=results&status=hidden");
    await userEvent.click(await screen.findByRole("button", { name: /^Filter/ }));
    expect(await screen.findByRole("button", { name: "Hidden 3" })).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findAllByTestId("finding-card")).toHaveLength(3);
    expect(screen.getByText("Hidden: Already had it")).toBeInTheDocument();
    expect(screen.getByText("Hidden: Too far")).toBeInTheDocument();
    expect(screen.getByText("It's remote; you want on-site or hybrid")).toBeInTheDocument();
    // Nothing to fold away here.
    expect(screen.queryByRole("button", { name: /Long shots/ })).toBeNull();
  });

  it("opens on one run from See results, or all runs", async () => {
    show("/?view=results&run=all&status=new");
    await screen.findByText("Systems Administrator");
    expect(get).toHaveBeenCalledWith(
      "/v1/scout/findings?status=new&sort=fit&limit=100",
    );
    // Every run: each job says which search found it.
    expect(
      screen.getAllByText("Found by LinkedIn · IT Admin · 10 · last 7 days")
        .length,
    ).toBeGreaterThan(0);
  });

  it("says so when there's nothing new", async () => {
    get.mockImplementation((path: string) =>
      Promise.resolve(
        path.startsWith("/v1/scout/findings")
          ? { items: [], counts: { ...PAGE.counts, new: 0 }, next: null }
          : [],
      ),
    );
    show("/?run=last");
    expect(
      await screen.findByText(/No new jobs from the last run/),
    ).toBeInTheDocument();
  });
});

describe("Find → Results: one list for every hunter (spec 049)", () => {
  const BOTS = [{ id: "b1", name: "Help desk near home" }];
  const MATCHES = {
    total_new: 1,
    matches: [
      {
        search: { id: "s1", name: "Analyst in Springfield" },
        new_count: 1,
        new_jobs: [
          { id: "l9", title: "Data Analyst", company: "Tidewell Labs", location: "Springfield, IL" },
        ],
      },
    ],
  };

  beforeEach(() => {
    get.mockImplementation((path: string) => {
      if (path.startsWith("/v1/scout/findings")) return Promise.resolve(PAGE);
      if (path === "/v1/bots") return Promise.resolve(BOTS);
      if (path === "/v1/saved-searches/matches") return Promise.resolve(MATCHES);
      return Promise.resolve([]);
    });
  });

  it("goes on with the saved searches' new jobs", async () => {
    show();
    const saved = await screen.findByRole("region", { name: "From your saved searches" });
    expect(within(saved).getByText("Data Analyst")).toBeInTheDocument();
    expect(within(saved).getByText("Found by Analyst in Springfield")).toBeInTheDocument();
    expect(screen.getByText("Systems Administrator")).toBeInTheDocument();
  });

  it("narrows to one bot or to Claude's searches", async () => {
    show("/?from=b1");
    await screen.findByText("Systems Administrator");
    expect(get).toHaveBeenCalledWith("/v1/scout/findings?status=new&sort=fit&limit=100&bot=b1");
    // A single hunter: the saved searches stay out of it.
    expect(screen.queryByRole("region", { name: "From your saved searches" })).toBeNull();
  });

  it("shows only the saved searches' jobs when picked", async () => {
    show("/?from=saved");
    expect(await screen.findByText("Data Analyst")).toBeInTheDocument();
    expect(screen.queryByText("Systems Administrator")).toBeNull();
    expect(screen.getByRole("button", { name: /Mark these seen/ })).toBeInTheDocument();
  });
});

describe("History after Results", () => {
  it("ignores Results' run=all instead of asking for a run called 'all'", async () => {
    const { ScoutHistory } = await import("@/components/scout/ScoutHistory");
    get.mockImplementation(() => Promise.resolve([]));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/?view=history&run=all"]}>
          <ScoutHistory />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText(/No runs yet/);
    expect(get).not.toHaveBeenCalledWith("/v1/scout/runs/all");
  });
});
