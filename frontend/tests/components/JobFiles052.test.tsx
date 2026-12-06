/**
 * A job's files on its page (spec 052). Invented data.
 * - The visible "Upload a file" button opens the file picker; a picked file uploads.
 * - Each box says Uploading… / Uploaded … / why it failed.
 * - The new file is picked in that job's dropdown at once, even when the
 *   lists come back late (or still without it).
 * - A résumé and a cover letter uploading at the same time both land.
 * - The cover-letter dropdown: labelled, this job first, Show all.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const put = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    put: (...a: unknown[]) => put(...a),
    patch: vi.fn(),
    delete: vi.fn(),
    getBlob: vi.fn(),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { JobCoverLetterPicker } from "@/components/jobs/JobCoverLetterPicker";
import { JobResumePicker } from "@/components/jobs/JobResumePicker";

const listing = { id: "l1", title: "Store Analyst", company: "Bramblewood Outfitters", location: "Riverton, CO", description: "" };
const STALE = [{ id: "s1", job_listing_id: "l1", resume_id: null, cover_letter_id: null, job_listing: listing }];
const USUAL = [{ id: "r1", filename: "Avery Quill.pdf", is_active: true, document_id: null }];

function renderIt(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const pdf = (name: string) => new File(["%PDF-1.4"], name, { type: "application/pdf" });
const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

let letters: Record<string, unknown>[];

beforeEach(() => {
  vi.clearAllMocks();
  letters = [];
  // Once anything is uploaded, reloading the lists is slow (a big list on a
  // waking server) and doesn't come back in these tests: what's shown must
  // come from the upload's own answer, at once.
  get.mockImplementation((path: string) => {
    if (post.mock.calls.length) return new Promise(() => {});
    if (path === "/v1/ai/cover-letters") return Promise.resolve(letters);
    if (path.startsWith("/v1/ai/resumes")) return Promise.resolve(USUAL);
    if (path.startsWith("/v1/saved-jobs")) return Promise.resolve(STALE);
    return Promise.resolve([]);
  });
  put.mockResolvedValue(null);
});

describe("Upload a file", () => {
  it("the visible button opens the file picker, and the picked file uploads", async () => {
    post.mockResolvedValue({ resume_id: "r2", filename: "Riverton CV.pdf" });
    renderIt(<JobResumePicker jobListingId="l1" />);
    const input = (await screen.findByLabelText("Upload a résumé for this job")) as HTMLInputElement;
    const opened = vi.fn((e: Event) => e.preventDefault()); // jsdom has no picker
    input.addEventListener("click", opened);
    await userEvent.click(screen.getByText("Upload a file"));
    expect(opened).toHaveBeenCalledTimes(1);
    // The person picks a file in the picker the button opened.
    input.removeEventListener("click", opened);
    await userEvent.upload(input, pdf("Riverton CV.pdf"));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/saved-jobs/s1/resume/upload", expect.any(FormData)));
  });
});

describe("Résumé for this job", () => {
  it("says it's uploading, then picks the new file for this job", async () => {
    const answer = deferred<{ resume_id: string; filename: string }>();
    post.mockReturnValue(answer.promise);
    renderIt(<JobResumePicker jobListingId="l1" />);
    await userEvent.upload(await screen.findByLabelText("Upload a résumé for this job"), pdf("Riverton CV.pdf"));
    expect(await screen.findByText("Uploading Riverton CV.pdf…")).toBeInTheDocument();
    expect(screen.getByText("Uploading…")).toBeInTheDocument();
    expect(screen.getByLabelText("Upload a résumé for this job")).toBeDisabled();
    answer.resolve({ resume_id: "r2", filename: "Riverton CV.pdf" });
    expect(await screen.findByText(/Uploaded Riverton CV.pdf\. It's this job's résumé now\./)).toBeInTheDocument();
    const select = screen.getByLabelText("Résumé for this job") as HTMLSelectElement;
    expect(select.value).toBe("r2");
    expect(select.selectedOptions[0].textContent).toBe("Riverton CV.pdf");
    expect(screen.getByRole("button", { name: "View Riverton CV.pdf" })).toBeInTheDocument();
  });

  it("shows why it failed", async () => {
    post.mockRejectedValue(Object.assign(new Error("That file is empty."), { status: 400 }));
    renderIt(<JobResumePicker jobListingId="l1" />);
    await userEvent.upload(await screen.findByLabelText("Upload a résumé for this job"), pdf("empty.pdf"));
    expect(await screen.findByText("That file is empty.")).toBeInTheDocument();
  });
});

describe("Both at once", () => {
  it("a cover letter started while the résumé is uploading lands too", async () => {
    const cv = deferred<{ resume_id: string; filename: string }>();
    const letter = deferred<{ id: string; filename: string }>();
    post.mockImplementation((path: string) => (path.includes("/resume/") ? cv.promise : letter.promise));
    renderIt(
      <>
        <JobResumePicker jobListingId="l1" />
        <JobCoverLetterPicker jobListingId="l1" company="Bramblewood Outfitters" />
      </>,
    );
    await userEvent.upload(await screen.findByLabelText("Upload a résumé for this job"), pdf("Riverton CV.pdf"));
    await userEvent.upload(screen.getByLabelText("Upload a cover letter for this job"), pdf("Riverton letter.pdf"));
    expect(post).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("Uploading Riverton letter.pdf…")).toBeInTheDocument();
    letter.resolve({ id: "cl1", filename: "Riverton letter.pdf" });
    cv.resolve({ resume_id: "r2", filename: "Riverton CV.pdf" });
    expect(await screen.findByText(/Uploaded Riverton CV.pdf/)).toBeInTheDocument();
    expect(await screen.findByText(/Uploaded Riverton letter.pdf/)).toBeInTheDocument();
    expect((screen.getByLabelText("Résumé for this job") as HTMLSelectElement).value).toBe("r2");
    expect((screen.getByLabelText("Cover letter for this job") as HTMLSelectElement).value).toBe("cl1");
    expect(screen.getByText("Riverton letter.pdf")).toBeInTheDocument();
  });
});

describe("Cover-letter dropdown", () => {
  it("is labelled, lists this job's first and the rest behind Show all", async () => {
    letters = [
      { id: "mine", job_listing_id: "l1", job_title: "Store Analyst", company: "Bramblewood Outfitters", created_at: "2026-11-02T10:00:00Z" },
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `o${i}`,
        job_listing_id: `x${i}`,
        job_title: "Clerk",
        company: `Company ${i}`,
        created_at: `2026-11-${String(i + 3).padStart(2, "0")}T10:00:00Z`,
      })),
    ];
    renderIt(<JobCoverLetterPicker jobListingId="l1" company="Bramblewood Outfitters" />);
    const select = await screen.findByLabelText("Cover letter for this job");
    // A real <label> on screen, tied to the dropdown.
    expect(screen.getByText("Cover letter for this job", { selector: "label" })).toBeInTheDocument();
    const groups = within(select).getAllByRole("group");
    expect(groups[0]).toHaveAttribute("label", "For this job");
    expect(within(groups[0]).getAllByRole("option")).toHaveLength(1);
    expect(within(groups[1]).getAllByRole("option")).toHaveLength(8);
    await userEvent.click(screen.getByRole("button", { name: "Show all 21 letters" }));
    expect(within(within(select).getAllByRole("group")[1]).getAllByRole("option")).toHaveLength(20);
    expect(screen.getByRole("button", { name: "Show fewer letters" })).toBeInTheDocument();
  });
});
