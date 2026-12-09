/**
 * Three tester reports on the app (spec 059). Invented data.
 * - #20 A job's résumé list offers only this job's file and your general
 *   ones, never a file put on another job.
 * - #18 Results takes in new finds without a reload: a run started while the
 *   page is open is noticed, and a run that ends brings its last finds.
 * - #21 Rename is a visible button by an uploaded résumé, in Me › Résumés
 *   and in a job's own file box; the ending stays.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const put = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: vi.fn(),
    put: (...a: unknown[]) => put(...a),
    patch: vi.fn(),
    delete: vi.fn(),
    getBlob: vi.fn(),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { JobResumePicker } from "@/components/jobs/JobResumePicker";
import { ResumesCard } from "@/components/settings/ResumesCard";
import { useFindings } from "@/hooks/useScout";
import type { FindingFilters } from "@/lib/scout";

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

beforeEach(() => vi.clearAllMocks());

describe("#20 Résumé for this job", () => {
  const listing = { id: "l1", title: "Store Analyst", company: "Bramblewood Outfitters", description: "" };
  const resume = (id: string, filename: string, over: Record<string, unknown> = {}) => ({
    id,
    filename,
    is_active: false,
    document_id: null,
    uploaded_for_job: false,
    created_at: "2026-11-01T00:00:00Z",
    ...over,
  });

  function renderPicker(resumeId: string | null) {
    const jobs = [{ id: "s1", job_listing_id: "l1", resume_id: resumeId, cover_letter_id: null, job_listing: listing }];
    const resumes = [
      resume("usual", "Usual CV.pdf", { is_active: true }),
      resume("general", "General CV.pdf"),
      resume("mine", "Bramblewood CV.pdf", { uploaded_for_job: true }),
      resume("other-up", "Quillstone CV.pdf", { uploaded_for_job: true }),
      resume("other-made", "Vellacor tailored.pdf", { document_id: "d9" }),
    ];
    get.mockImplementation((path: string) => {
      if (path.startsWith("/v1/ai/resumes")) return Promise.resolve([...resumes]);
      if (path.startsWith("/v1/saved-jobs")) return Promise.resolve(jobs);
      return Promise.resolve([]);
    });
    render(
      <QueryClientProvider client={client()}>
        <MemoryRouter>
          <JobResumePicker jobListingId="l1" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return resumes;
  }

  const offered = async () =>
    within(await screen.findByLabelText("Résumé for this job"))
      .getAllByRole("option")
      .map((o) => (o as HTMLOptionElement).value);

  it("never offers a file put on another job", async () => {
    renderPicker("mine");
    expect(await offered()).toEqual(["", "usual", "general", "mine"]);
  });

  it("with none picked, only your general files", async () => {
    renderPicker(null);
    expect(await offered()).toEqual(["", "usual", "general"]);
  });

  it("#21 this job's file has a visible Rename; the ending stays", async () => {
    const stored = renderPicker("mine");
    // The server keeps the new name: a later reload of the list has it too.
    put.mockImplementation((_path: string, body: { filename: string }) => {
      const at = stored.findIndex((r) => r.id === "mine");
      stored[at] = { ...stored[at], filename: body.filename };
      return Promise.resolve(stored[at]);
    });
    const box = await screen.findByRole("group", { name: "This job's résumé" });
    await userEvent.click(within(box).getByRole("button", { name: "Rename Bramblewood CV.pdf" }));
    const name = screen.getByLabelText("Name");
    expect(name).toHaveValue("Bramblewood CV");
    await userEvent.clear(name);
    await userEvent.type(name, "Riverton CV{Enter}");
    expect(put).toHaveBeenCalledWith("/v1/ai/resumes/mine/name", { filename: "Riverton CV.pdf" });
    expect(await within(box).findByText("Riverton CV.pdf")).toBeInTheDocument();
  });
});

describe("#21 Me › Résumés", () => {
  it("every one of your files has a visible Rename, a made one doesn't", async () => {
    const rows = [
      { id: "a", filename: "Usual CV.pdf", is_active: true, document_id: null, created_at: "2026-11-02T00:00:00Z" },
      { id: "b", filename: "Old CV.docx", is_active: false, document_id: null, created_at: "2026-11-01T00:00:00Z" },
      { id: "c", filename: "Made.pdf", is_active: false, document_id: "d1", created_at: "2026-11-03T00:00:00Z" },
    ];
    get.mockImplementation((path: string) =>
      Promise.resolve(path.startsWith("/v1/ai/resumes") ? rows : []),
    );
    render(
      <QueryClientProvider client={client()}>
        <MemoryRouter>
          <ResumesCard />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("button", { name: "Rename Usual CV.pdf" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Rename Old CV.docx" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Rename Made.pdf" })).not.toBeInTheDocument();
  });
});

describe("#18 Results without a reload", () => {
  const filters: FindingFilters = { run: null, track: null, bot: null, status: "new", sort: "fit" };
  let runs: { id: string; status: string }[];
  let findsAsked: number;

  beforeEach(() => {
    vi.useFakeTimers();
    runs = [];
    findsAsked = 0;
    get.mockImplementation((path: string) => {
      if (path === "/v1/scout/runs") return Promise.resolve(runs);
      if (path.startsWith("/v1/scout/findings")) {
        findsAsked += 1;
        return Promise.resolve({ items: [], counts: {}, next: null });
      }
      return Promise.resolve([]);
    });
  });
  afterEach(() => vi.useRealTimers());

  function renderFindings() {
    const qc = client();
    renderHook(() => useFindings(filters), {
      wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
    });
    return qc;
  }

  it("notices a run started while the page is open, then keeps the list live", async () => {
    renderFindings();
    await vi.advanceTimersByTimeAsync(0);
    expect(findsAsked).toBe(1);
    // A bot starts on its schedule (or on another device).
    runs = [{ id: "r1", status: "running" }];
    await vi.advanceTimersByTimeAsync(60_000);
    expect(findsAsked).toBeGreaterThan(1);
  });

  it("a run that ends brings its last finds", async () => {
    runs = [{ id: "r1", status: "running" }];
    const qc = renderFindings();
    await vi.advanceTimersByTimeAsync(0);
    const before = findsAsked;
    // The run is seen finished (here, by another view of the same runs).
    runs = [{ id: "r1", status: "done" }];
    qc.setQueryData(["scout-runs"], runs);
    await vi.advanceTimersByTimeAsync(0);
    expect(findsAsked).toBe(before + 1);
  });
});
