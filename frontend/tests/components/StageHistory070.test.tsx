/**
 * Spec 070 A: Where it's been. Invented data.
 * - The timeline says each step's move, its time (dateTimeText) and what
 *   moved it; the newest 5, then "Show all". It is on the job's full page
 *   (What happened) and in its pop-up.
 * - "Undo applied" after a reload (nothing remembered in the page) reads the
 *   job's history: back to the stage the newest move into Applied came
 *   from; the first stage only when the history doesn't say.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const patch = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: vi.fn(),
    put: vi.fn(),
    patch: (...a: unknown[]) => patch(...a),
    delete: vi.fn(),
    getBlob: vi.fn(),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  sendOnExit: vi.fn(),
  API_BASE: "http://localhost:8000",
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: {} }),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

import { JobCard } from "@/components/jobs/JobCard";
import { WhatHappened } from "@/components/jobs/JobSide";
import { StageHistory } from "@/components/jobs/StageHistory";
import { JobDetailDialog } from "@/components/tracker/JobDetailDialog";
import { dateTimeText } from "@/lib/inboxChecks";
import type { JobListing, SavedJob, StageChange } from "@/types/api";

const STAGES = [
  {
    id: "st1",
    name: "Interested",
    color: null,
    sort_order: 1,
    is_default: true,
  },
  {
    id: "st0",
    name: "Referral Sent",
    color: null,
    sort_order: 2,
    is_default: true,
  },
  { id: "st2", name: "Applied", color: null, sort_order: 3, is_default: true },
  {
    id: "st3",
    name: "Interview",
    color: null,
    sort_order: 4,
    is_default: true,
  },
];
const LISTING = {
  id: "l1",
  external_id: "x",
  source: "manual",
  title: "Field Technician",
  company: "Quillon",
  location: "Fernwick, QX",
  is_remote: false,
  apply_url: "https://jobs.example.com/1",
  is_expired: false,
  created_at: "2026-11-01T10:00:00Z",
} as unknown as JobListing;

let n = 0;
function step(extra: Partial<StageChange>): StageChange {
  n += 1;
  return {
    id: `c${n}`,
    at: "2026-12-08T21:14:00Z",
    from_stage_id: "st1",
    to_stage_id: "st2",
    from_name: "Interested",
    to_name: "Applied",
    source: "you",
    detail: null,
    sentence: "",
    ...extra,
  };
}

function savedJob(id: string, extra: Partial<SavedJob> = {}): SavedJob {
  return {
    id,
    job_listing_id: "l1",
    pipeline_stage_id: "st2",
    applied_at: "2026-12-08T21:14:00Z",
    last_stage_change: "2026-12-08T21:14:00Z",
    created_at: "2026-11-01T10:00:00Z",
    resume_id: null,
    cover_letter_id: null,
    collection_id: null,
    notes: null,
    job_listing: LISTING,
    ...extra,
  } as unknown as SavedJob;
}

let history: Record<string, StageChange[] | Error>;

function renderIt(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  history = {};
  get.mockImplementation((path: string) => {
    if (path.startsWith("/v1/pipeline-stages")) return Promise.resolve(STAGES);
    const m = path.match(/^\/v1\/saved-jobs\/([^/]+)\/history/);
    if (m) {
      const rows = history[m[1]] ?? [];
      return rows instanceof Error
        ? Promise.reject(rows)
        : Promise.resolve(rows);
    }
    return Promise.resolve([]);
  });
  patch.mockImplementation((_path: string, body: Record<string, unknown>) =>
    Promise.resolve({ ...savedJob("x"), ...body }),
  );
});

describe("Where it's been", () => {
  it("shows each step's move, time and cause, newest first", async () => {
    const emailAt = "2026-12-08T21:14:00Z";
    const catcherAt = "2026-12-05T17:30:00Z";
    const savedAt = "2026-12-01T15:00:00Z";
    history.h1 = [
      step({
        at: emailAt,
        from_stage_id: "st2",
        to_stage_id: "st3",
        from_name: "Applied",
        to_name: "Interview",
        source: "email",
        detail: "Next steps",
      }),
      step({ at: catcherAt, source: "job_catcher" }),
      step({
        at: savedAt,
        from_stage_id: null,
        to_stage_id: null,
        from_name: null,
        to_name: "Interested",
        source: "you",
      }),
    ];
    renderIt(<StageHistory savedJobId="h1" />);
    const region = await screen.findByRole("region", {
      name: "Where it's been",
    });
    expect(
      within(region).getByRole("heading", { name: "Where it's been" }),
    ).toBeInTheDocument();
    const items = await within(region).findAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      `Applied → Interview${dateTimeText(emailAt)} · An email: “Next steps”`,
      `Interested → Applied${dateTimeText(catcherAt)} · Job Catcher`,
      `Saved in Interested${dateTimeText(savedAt)} · You`,
    ]);
    // The reader's own time zone goes with the ask, for the sentences.
    expect(get).toHaveBeenCalledWith(
      expect.stringMatching(/^\/v1\/saved-jobs\/h1\/history(\?tz=.+)?$/),
    );
  });

  it("names Apply for me, the assistant, a job site's list and Undo", async () => {
    history.h2 = [
      step({ source: "apply_for_me", detail: "run-1" }),
      step({ source: "assistant" }),
      step({ source: "sync" }),
      step({ source: "undo", from_name: "Applied", to_name: "Interested" }),
    ];
    renderIt(<StageHistory savedJobId="h2" />);
    const items = await screen.findAllByRole("listitem");
    const text = items.map((li) => li.textContent ?? "");
    expect(text[0]).toMatch(/ · Apply for me$/); // a run's id isn't for reading
    expect(text[1]).toMatch(/ · The assistant$/);
    expect(text[2]).toMatch(/ · A job site's list$/);
    expect(text[3]).toMatch(/^Applied → Interested.* · Undo$/);
  });

  it("shows the newest 5, then all with Show all", async () => {
    history.h3 = Array.from({ length: 7 }, (_, i) =>
      step({ at: `2026-12-0${8 - i}T12:00:00Z`, to_name: `Step ${7 - i}` }),
    );
    renderIt(<StageHistory savedJobId="h3" />);
    await screen.findByText("Interested → Step 7");
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.queryByText("Interested → Step 2")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show all 7" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(7);
    expect(screen.getByText("Interested → Step 1")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
  });

  it("says so when there are no moves yet", async () => {
    renderIt(<StageHistory savedJobId="h4" />);
    expect(await screen.findByText(/No moves yet/)).toBeInTheDocument();
  });
});

describe("on the job's page and in its pop-up", () => {
  it("the full page's What happened shows Where it's been", async () => {
    history.p1 = [step({ source: "email", detail: "Thanks for applying" })];
    renderIt(<WhatHappened savedJob={savedJob("p1")} />);
    const region = await screen.findByRole("region", {
      name: "Where it's been",
    });
    expect(
      await within(region).findByText(/An email: “Thanks for applying”/),
    ).toBeInTheDocument();
  });

  it("the pop-up shows Where it's been", async () => {
    history.p2 = [step({ source: "apply_for_me" })];
    renderIt(
      <JobDetailDialog
        savedJob={savedJob("p2")}
        open
        onOpenChange={() => {}}
      />,
    );
    const region = await screen.findByRole("region", {
      name: "Where it's been",
    });
    expect(
      await within(region).findByText(/ · Apply for me$/),
    ).toBeInTheDocument();
    expect(
      within(region).getByText("Interested → Applied"),
    ).toBeInTheDocument();
  });
});

describe("Undo applied after a reload", () => {
  async function undo(id: string) {
    renderIt(
      <JobCard job={LISTING} savedJobId={id} savedJob={savedJob(id)} applied />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Undo: I haven't applied" }),
    );
  }

  it("goes back to the stage the newest move into Applied came from", async () => {
    history.r1 = [
      step({
        from_stage_id: "st2",
        to_stage_id: "st3",
        from_name: "Applied",
        to_name: "Interview",
      }),
      step({
        from_stage_id: "st0",
        to_stage_id: "st2",
        from_name: "Referral Sent",
      }),
      step({
        from_stage_id: "st1",
        to_stage_id: "st2",
        at: "2026-12-01T12:00:00Z",
      }),
    ];
    await undo("r1");
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/v1/saved-jobs/r1", {
        applied_at: null,
        pipeline_stage_id: "st0",
        stage_source: "undo",
      }),
    );
  });

  it("skips a move into Applied from a later stage, to the one before Applied", async () => {
    // Interested → Applied, an email to Interview, then its Undo back to Applied.
    history.r6 = [
      step({
        from_stage_id: "st3",
        to_stage_id: "st2",
        from_name: "Interview",
        source: "undo",
      }),
      step({
        from_stage_id: "st2",
        to_stage_id: "st3",
        from_name: "Applied",
        to_name: "Interview",
      }),
      step({
        from_stage_id: "st1",
        to_stage_id: "st2",
        at: "2026-12-01T12:00:00Z",
      }),
    ];
    await undo("r6");
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        "/v1/saved-jobs/r6",
        expect.objectContaining({ pipeline_stage_id: "st1" }),
      ),
    );
  });

  it("only later-stage moves into Applied: the first stage", async () => {
    history.r7 = [
      step({
        from_stage_id: "st3",
        to_stage_id: "st2",
        from_name: "Interview",
      }),
    ];
    await undo("r7");
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        "/v1/saved-jobs/r7",
        expect.objectContaining({ pipeline_stage_id: "st1" }),
      ),
    );
  });

  it("a job applied from no stage goes back to no stage", async () => {
    history.r2 = [step({ from_stage_id: null, from_name: "Interested" })];
    await undo("r2");
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        "/v1/saved-jobs/r2",
        expect.objectContaining({ pipeline_stage_id: null }),
      ),
    );
  });

  it("falls back to the first stage with no history", async () => {
    history.r3 = [];
    await undo("r3");
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        "/v1/saved-jobs/r3",
        expect.objectContaining({ pipeline_stage_id: "st1" }),
      ),
    );
  });

  it("falls back to the first stage when the stage it came from is gone", async () => {
    history.r4 = [step({ from_stage_id: "gone", from_name: "Coffee chat" })];
    await undo("r4");
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        "/v1/saved-jobs/r4",
        expect.objectContaining({ pipeline_stage_id: "st1" }),
      ),
    );
  });

  it("falls back to the first stage when the history can't be read", async () => {
    history.r5 = new Error("offline");
    await undo("r5");
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        "/v1/saved-jobs/r5",
        expect.objectContaining({ pipeline_stage_id: "st1" }),
      ),
    );
  });
});
