/**
 * Spec 066 A: moving a job between stages. Invented data.
 * - A job at Interview never shows "I applied" or "Undo applied" (either
 *   would pull it back), and Apply treats it as applied.
 * - "I applied" says "Moved to Applied · <when>" with Undo, and Undo puts
 *   the job back in the stage it came from, not the first one.
 * - Changing the stage says "Moved to X" with Undo back where it was, its
 *   applied date included.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
const toastSuccess = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    put: vi.fn(),
    patch: (...a: unknown[]) => patch(...a),
    delete: vi.fn(),
    getBlob: vi.fn(),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

import { ApplyChooser } from "@/components/apply/ApplyChooser";
import { JobCard } from "@/components/jobs/JobCard";
import { StagePicker } from "@/components/jobs/StagePicker";
import type { JobListing, SavedJob } from "@/types/api";

const STAGES = [
  { id: "st1", name: "Interested", color: null, sort_order: 1, is_default: true },
  { id: "st0", name: "Referral Sent", color: null, sort_order: 2, is_default: true },
  { id: "st2", name: "Applied", color: null, sort_order: 3, is_default: true },
  { id: "st3", name: "Interview", color: null, sort_order: 4, is_default: true },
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

function savedJob(extra: Partial<SavedJob> = {}): SavedJob {
  return {
    id: "s1",
    job_listing_id: "l1",
    pipeline_stage_id: "st0",
    applied_at: null,
    last_stage_change: "2026-11-20T18:00:00Z",
    created_at: "2026-11-01T10:00:00Z",
    resume_id: null,
    cover_letter_id: null,
    collection_id: null,
    job_listing: LISTING,
    ...extra,
  } as unknown as SavedJob;
}

let saved: SavedJob[];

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
  saved = [savedJob()];
  get.mockImplementation((path: string) => {
    if (path.startsWith("/v1/pipeline-stages")) return Promise.resolve(STAGES);
    if (path.startsWith("/v1/saved-jobs")) return Promise.resolve(saved);
    return Promise.resolve([]);
  });
  patch.mockImplementation((_path: string, body: Record<string, unknown>) =>
    Promise.resolve({ ...savedJob(), ...body }),
  );
  post.mockImplementation((_path: string, body: { stage_id: string | null }) =>
    Promise.resolve({ ...savedJob(), pipeline_stage_id: body.stage_id }),
  );
});

describe("a job past Applied", () => {
  it("never shows I applied or Undo applied", async () => {
    const sj = savedJob({ pipeline_stage_id: "st3", applied_at: "2026-11-21T10:00:00Z" });
    renderIt(<JobCard job={LISTING} savedJobId="s1" savedJob={sj} applied />);
    await screen.findByText("Field Technician");
    // The stage names arrive, then it's sure: neither toggle.
    await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringMatching(/pipeline-stages/)));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("button", { name: /I haven't applied/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark as applied" })).toBeNull();
  });

  it("an Interview job with no applied date counts as applied for Apply", async () => {
    const sj = savedJob({ pipeline_stage_id: "st3" });
    saved = [sj];
    renderIt(<ApplyChooser job={LISTING} savedJob={sj} />);
    expect(await screen.findByRole("button", { name: "Apply again" })).toBeInTheDocument();
  });
});

describe("I applied", () => {
  it("says Moved to Applied with a time, and Undo goes back to the stage it came from", async () => {
    renderIt(<JobCard job={LISTING} savedJobId="s1" savedJob={savedJob()} applied={false} />);
    await userEvent.click(await screen.findByRole("button", { name: "Mark as applied" }));
    expect(patch).toHaveBeenCalledWith("/v1/saved-jobs/s1", expect.objectContaining({ pipeline_stage_id: "st2" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const [text, opts] = toastSuccess.mock.calls[0];
    expect(text).toMatch(/^Moved to Applied · /);
    opts.action.onClick();
    await waitFor(() =>
      expect(patch).toHaveBeenLastCalledWith("/v1/saved-jobs/s1", {
        applied_at: null,
        pipeline_stage_id: "st0",
        stage_source: "undo",
      }),
    );
  });
});

describe("changing the stage", () => {
  it("says Moved to X, with Undo back where it was", async () => {
    renderIt(<StagePicker savedJob={savedJob()} />);
    await userEvent.click(await screen.findByRole("combobox", { name: "Stage" }));
    await userEvent.click(await screen.findByRole("option", { name: "Interview" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const [text, opts] = toastSuccess.mock.calls[0];
    expect(text).toBe("Moved to Interview");
    opts.action.onClick();
    await waitFor(() =>
      expect(patch).toHaveBeenLastCalledWith("/v1/saved-jobs/s1", {
        pipeline_stage_id: "st0",
        applied_at: null,
      }),
    );
  });

  it("Undo puts the applied date back too (Interview to Interested and back)", async () => {
    const sj = savedJob({ pipeline_stage_id: "st3", applied_at: "2026-12-03T15:00:00Z" });
    renderIt(<StagePicker savedJob={sj} />);
    await userEvent.click(await screen.findByRole("combobox", { name: "Stage" }));
    await userEvent.click(await screen.findByRole("option", { name: "Interested" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    toastSuccess.mock.calls[0][1].action.onClick();
    await waitFor(() =>
      expect(patch).toHaveBeenLastCalledWith("/v1/saved-jobs/s1", {
        pipeline_stage_id: "st3",
        applied_at: "2026-12-03T15:00:00Z",
      }),
    );
  });
});
