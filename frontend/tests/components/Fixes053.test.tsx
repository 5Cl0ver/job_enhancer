/**
 * Spec 053 (E) screens. Invented data.
 * - The stage never says "No stage yet" while the stages load.
 * - Moving a job says "since" today at once, not the day it last moved.
 * - A card has one state and one action: Apply (with "I applied" beside it)
 *   before you apply; after, only "Undo applied".
 * - A job's own résumé sits in a box of its own with View, Replace, Remove.
 * - A job's place and workplace from the posting's own words.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();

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

import { JobCard } from "@/components/jobs/JobCard";
import { JobDetail } from "@/components/jobs/JobDetail";
import { JobResumePicker } from "@/components/jobs/JobResumePicker";
import { StagePicker } from "@/components/jobs/StagePicker";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import { localDay } from "@/lib/dates";
import type { JobListing, SavedJob } from "@/types/api";

const STAGES = [
  { id: "st1", name: "Interested", color: null, sort_order: 0, is_default: true },
  { id: "st2", name: "Applied", color: null, sort_order: 1, is_default: true },
];
const listing = {
  id: "l1",
  external_id: "x",
  source: "manual",
  title: "Field Technician",
  company: "Quillon",
  location: "Fernwick, QX",
  is_remote: true,
  workplace: "onsite",
  salary_min: 70000,
  salary_max: 85000,
  salary_period: "yearly",
  salary_source: "posting",
  currency: "USD",
  job_type: null,
  apply_url: "https://jobs.example.com/1",
  posted_at: null,
  is_expired: false,
  created_at: "2026-11-01T10:00:00Z",
  description: "Install equipment.",
} as JobListing;
const LAST_WEEK = "2026-11-20T18:00:00Z";
const saved = {
  id: "s1",
  job_listing_id: "l1",
  pipeline_stage_id: "st1",
  last_stage_change: LAST_WEEK,
  applied_at: null,
  resume_id: null,
  cover_letter_id: null,
  collection_id: null,
  job_listing: listing,
} as unknown as SavedJob;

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
});

describe("the stage pill", () => {
  it("never says No stage yet while the stages load", async () => {
    let answer!: (v: unknown) => void;
    get.mockImplementation(() => new Promise((r) => (answer = r)));
    renderIt(<StagePicker savedJob={saved} />);
    expect(screen.getByRole("status", { name: "Loading the stage" })).toBeInTheDocument();
    expect(screen.queryByText("No stage yet")).not.toBeInTheDocument();
    answer(STAGES);
    expect(await screen.findByText("Interested")).toBeInTheDocument();
  });

  it("a move says since today at once", async () => {
    get.mockImplementation((path: string) =>
      Promise.resolve(path.startsWith("/v1/pipeline-stages") ? STAGES : [saved]),
    );
    post.mockReturnValue(new Promise(() => {})); // the server is slow
    function Since() {
      const { data } = useSavedJobs();
      const sj = data?.[0];
      return sj ? (
        <>
          <StagePicker savedJob={sj} />
          <p>since {localDay(sj.last_stage_change)}</p>
        </>
      ) : null;
    }
    renderIt(<Since />);
    expect(await screen.findByText(`since ${localDay(LAST_WEEK)}`)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("combobox", { name: "Stage" }));
    await userEvent.click(await screen.findByRole("option", { name: "Applied" }));
    const today = localDay(new Date().toISOString());
    expect(await screen.findByText(`since ${today}`)).toBeInTheDocument();
  });
});

describe("a card: one state, one action", () => {
  beforeEach(() => get.mockResolvedValue(STAGES));

  it("before you apply: Apply, and Mark as applied beside it", async () => {
    renderIt(<JobCard job={listing} savedJobId="s1" savedJob={saved} applied={false} />);
    expect(await screen.findByRole("button", { name: /^Apply/ })).toBeInTheDocument();
    // Shown once the stage names are in (spec 066: never at Interview).
    expect(await screen.findByRole("button", { name: "Mark as applied" })).toHaveTextContent("Mark as applied");
    expect(screen.queryByText("✓ Applied")).not.toBeInTheDocument();
  });

  it("after: the Applied state, and only Undo applied", async () => {
    renderIt(<JobCard job={listing} savedJobId="s1" savedJob={saved} applied />);
    expect(screen.getByText("✓ Applied")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark as applied" })).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Undo: I haven't applied" })).toHaveTextContent("Undo applied");
    expect(screen.queryByRole("button", { name: /^Apply/ })).not.toBeInTheDocument();
  });

  it("the Applied state says the day (069 A)", () => {
    const on = { ...saved, applied_at: "2026-12-10T16:09:00Z" };
    renderIt(<JobCard job={listing} savedJobId="s1" savedJob={on} applied />);
    expect(screen.getByText(/^✓ Applied Dec (10|11|9)$/)).toBeInTheDocument();
  });

  it("shows the workplace the posting states, and where the pay is from", () => {
    renderIt(<JobCard job={listing} />);
    expect(screen.getByText("On-site")).toBeInTheDocument();
    expect(screen.queryByText("Remote")).not.toBeInTheDocument();
    expect(screen.getByText("· from the posting")).toBeInTheDocument();
  });
});

describe("a job's page", () => {
  it("names every place a multi-city posting lists", () => {
    get.mockResolvedValue([]);
    renderIt(
      <JobDetail
        job={{ ...listing, workplace: "hybrid", places: ["Fernwick, QX", "Dunmore, ZV", "Lowell, PA"] }}
      />,
    );
    expect(screen.getByText("Fernwick, QX · Dunmore, ZV · Lowell, PA")).toBeInTheDocument();
    expect(screen.getByText("Hybrid")).toBeInTheDocument();
  });
});

describe("a job's own résumé", () => {
  it("sits in its own box: View, Replace, Remove act on it", async () => {
    const mine = { ...saved, resume_id: "r2" };
    get.mockImplementation((path: string) => {
      if (path.startsWith("/v1/ai/resumes"))
        return Promise.resolve([
          { id: "r1", filename: "Usual.pdf", is_active: true, document_id: null },
          { id: "r2", filename: "For Quillon.pdf", is_active: false, document_id: null },
        ]);
      if (path.startsWith("/v1/saved-jobs")) return Promise.resolve([mine]);
      return Promise.resolve([]);
    });
    renderIt(<JobResumePicker jobListingId="l1" />);
    const box = await screen.findByRole("group", { name: "This job's résumé" });
    expect(within(box).getByText("For Quillon.pdf")).toBeInTheDocument();
    expect(within(box).getByRole("button", { name: "View For Quillon.pdf" })).toBeInTheDocument();
    // Replace is the file box's own label (spec 054).
    expect(within(box).getByText("Replace")).toBeInTheDocument();
    expect(within(box).getByRole("button", { name: "Remove it from this job" })).toBeInTheDocument();
    // Outside the box: pick another or build one; no second upload button.
    expect(screen.queryByText("Upload a file")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: /Build my résumé/ })).toBeInTheDocument());
  });
});
