/**
 * Spec 060: small app fixes, each seen failing first. Invented data.
 * - A job you applied to: no big Apply as the main action; it says Applied,
 *   with a quiet "Apply again".
 * - The cover-letter dropdown names an uploaded letter by its file name.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    getBlob: vi.fn(),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { ApplyChooser } from "@/components/apply/ApplyChooser";
import { JobCoverLetterPicker } from "@/components/jobs/JobCoverLetterPicker";
import type { JobListing, SavedJob } from "@/types/api";

const LISTING = {
  id: "l1",
  external_id: "x1",
  source: "manual",
  title: "Store Analyst",
  company: "Bramblewood Outfitters",
  location: "Riverton, CO",
  is_remote: false,
  description: "",
  apply_url: "https://jobs.example.test/bramblewood/1",
  is_expired: false,
  created_at: "2026-11-20T10:00:00Z",
} as unknown as JobListing;

const STAGES = [
  { id: "st1", name: "Saved", position: 0 },
  { id: "st2", name: "Applied", position: 1 },
];

function savedJob(extra: Partial<SavedJob> = {}): SavedJob {
  return {
    id: "s1",
    job_listing_id: "l1",
    collection_id: null,
    pipeline_stage_id: null,
    applied_at: null,
    origin: "manual",
    resume_id: null,
    cover_letter_id: null,
    job_listing: LISTING,
    ...extra,
  } as unknown as SavedJob;
}

let saved: SavedJob[];
let letters: Record<string, unknown>[];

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
  saved = [];
  letters = [];
  get.mockImplementation((path: string) => {
    if (path === "/v1/ai/cover-letters") return Promise.resolve(letters);
    if (path.startsWith("/v1/saved-jobs")) return Promise.resolve(saved);
    if (path.startsWith("/v1/tracker/stages") || path.includes("stages")) return Promise.resolve(STAGES);
    return Promise.resolve([]);
  });
});

describe("Apply on a job you applied to", () => {
  it("says Applied, and Apply is no longer the main button (applied_at)", async () => {
    const job = savedJob({ applied_at: "2026-12-07T10:00:00Z" });
    saved = [job];
    renderIt(<ApplyChooser job={LISTING} savedJob={job} />);
    expect(await screen.findByText("Applied")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    const again = screen.getByRole("button", { name: "Apply again" });
    // A quiet outline button, not the filled main one.
    expect(again.className).toContain("border");
    expect(again.className).not.toContain("bg-primary");
    // It still opens the same chooser.
    await userEvent.click(again);
    expect(within(await screen.findByRole("dialog")).getByText("Open the posting myself")).toBeInTheDocument();
  });

  it("also when only its stage says Applied", async () => {
    const job = savedJob({ pipeline_stage_id: "st2" });
    saved = [job];
    renderIt(<ApplyChooser job={LISTING} savedJob={job} />);
    expect(await screen.findByRole("button", { name: "Apply again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
  });

  it("a job not applied to keeps the main Apply", async () => {
    const job = savedJob();
    saved = [job];
    renderIt(<ApplyChooser job={LISTING} savedJob={job} />);
    const apply = await screen.findByRole("button", { name: "Apply" });
    expect(apply.className).toContain("bg-primary");
    expect(screen.queryByText("Applied")).toBeNull();
  });
});

describe("Cover-letter dropdown", () => {
  it("names an uploaded letter by its file name", async () => {
    saved = [savedJob({ cover_letter_id: "up1" })];
    letters = [
      {
        id: "up1",
        job_listing_id: "l1",
        job_title: "Store Analyst",
        company: "Bramblewood Outfitters",
        created_at: "2026-12-07T10:00:00Z",
        file_name: "Avery_Quill_Cover_Letter_Store_Analyst.pdf",
      },
      {
        id: "w1",
        job_listing_id: "l1",
        job_title: "Store Analyst",
        company: "Bramblewood Outfitters",
        created_at: "2026-12-06T10:00:00Z",
        file_name: null,
      },
      {
        id: "up2",
        job_listing_id: "other",
        job_title: "Clerk",
        company: "Maplewood Supply",
        created_at: "2026-12-05T10:00:00Z",
        file_name: "Avery_Quill_Cover_Letter_Clerk.pdf",
      },
    ];
    renderIt(<JobCoverLetterPicker jobListingId="l1" company="Bramblewood Outfitters" />);
    const select = (await screen.findByLabelText("Cover letter for this job")) as HTMLSelectElement;
    const labels = within(select)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(labels).toEqual([
      "None",
      "Avery_Quill_Cover_Letter_Store_Analyst.pdf · Dec 7",
      "For this job · Dec 6",
      "Avery_Quill_Cover_Letter_Clerk.pdf · Dec 5",
    ]);
    // The one picked reads as its file name.
    expect(select.selectedOptions[0].textContent).toBe("Avery_Quill_Cover_Letter_Store_Analyst.pdf · Dec 7");
  });
});
