/**
 * Your own files on each job (spec 042). Invented data.
 * "Résumé for this job" and "Cover letter for this job" each take a PDF or
 * Word file: it becomes THIS job's, shown under its own name, viewed right
 * there; Replace and Remove; an uploaded letter has no "Edit text".
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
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
    getBlob: vi.fn().mockResolvedValue(new Blob(["%PDF-1.4"], { type: "application/pdf" })),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { JobDocuments } from "@/components/ai/JobDocuments";
import { JobCoverLetterPicker } from "@/components/jobs/JobCoverLetterPicker";
import { JobResumePicker } from "@/components/jobs/JobResumePicker";

const listing = { id: "l1", title: "Field Technician", company: "Northwind Labs", location: "Remote", description: "" };
let savedJobs: Record<string, unknown>[];
let letters: Record<string, unknown>[];
let resumes: Record<string, unknown>[];
let documents: Record<string, unknown>[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  savedJobs = [{ id: "s1", job_listing_id: "l1", resume_id: null, cover_letter_id: null, job_listing: listing }];
  letters = [];
  resumes = [{ id: "r1", filename: "Sam Rivera.pdf", is_active: true, document_id: null }];
  get.mockImplementation((path: string) => {
    if (path === "/v1/ai/cover-letters") return Promise.resolve(letters);
    if (path.startsWith("/v1/ai/resumes")) return Promise.resolve(resumes);
    if (path.startsWith("/v1/saved-jobs")) return Promise.resolve(savedJobs);
    if (path.startsWith("/v1/ai/documents?")) return Promise.resolve(documents);
    return Promise.resolve([]);
  });
  put.mockResolvedValue(null);
});

function renderIt(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const pdf = (name: string) => new File(["%PDF-1.4"], name, { type: "application/pdf" });

describe("Résumé for this job (spec 042)", () => {
  it("shows Upload a file even with one résumé, and uploads it for this job", async () => {
    post.mockImplementation(() => {
      savedJobs = [{ ...savedJobs[0], resume_id: "r2" }];
      resumes = [...resumes, { id: "r2", filename: "Northwind CV.pdf", is_active: false, document_id: null }];
      return Promise.resolve({ resume_id: "r2", filename: "Northwind CV.pdf" });
    });
    renderIt(<JobResumePicker jobListingId="l1" />);
    const input = await screen.findByLabelText("Upload a résumé for this job");
    await userEvent.upload(input, pdf("Northwind CV.pdf"));
    await waitFor(() => expect(post).toHaveBeenCalled());
    const [path, body] = post.mock.calls[0];
    expect(path).toBe("/v1/saved-jobs/s1/resume/upload");
    expect((body as FormData).get("file")).toBeInstanceOf(File);
    // Now it's the job's: shown, viewable, replaceable, removable.
    expect(await screen.findByRole("button", { name: "View Northwind CV.pdf" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replace" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Remove it from this job" }));
    expect(put).toHaveBeenCalledWith("/v1/saved-jobs/s1/resume", { resume_id: null, usual: true });
  });

  it("says why a file was refused", async () => {
    post.mockRejectedValue(Object.assign(new Error("Upload a PDF or a Word (.docx) file."), { status: 400 }));
    renderIt(<JobResumePicker jobListingId="l1" />);
    await userEvent.upload(await screen.findByLabelText("Upload a résumé for this job"), pdf("x.pdf"));
    expect(await screen.findByText("Upload a PDF or a Word (.docx) file.")).toBeInTheDocument();
  });
});

describe("Cover letter for this job (spec 042)", () => {
  it("uploads a file next to Write your own, and shows it under its own name", async () => {
    post.mockImplementation(() => {
      savedJobs = [{ ...savedJobs[0], cover_letter_id: "cl9" }];
      letters = [
        {
          id: "cl9",
          job_listing_id: "l1",
          job_title: "Field Technician",
          company: "Northwind Labs",
          created_at: "2026-11-28T10:00:00Z",
          file_name: "My letter.docx",
        },
      ];
      return Promise.resolve({ id: "cl9", filename: "My letter.docx" });
    });
    renderIt(<JobCoverLetterPicker jobListingId="l1" company="Northwind Labs" />);
    expect(await screen.findByRole("button", { name: /Write your own/ })).toBeInTheDocument();
    await userEvent.upload(
      screen.getByLabelText("Upload a cover letter for this job"),
      new File(["PK"], "My letter.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    );
    await waitFor(() => expect(post.mock.calls[0][0]).toBe("/v1/saved-jobs/s1/cover-letter/upload"));
    expect(await screen.findByText("My letter.docx")).toBeInTheDocument();
    expect(screen.getByText(/^Uploaded [A-Z][a-z]{2} \d+$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View My letter.docx" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download My letter.docx" })).toBeInTheDocument();
    // Its own file goes out as it is: no text to edit.
    expect(screen.queryByRole("button", { name: /Edit text/ })).toBeNull();
  });
});

describe("Documents (spec 042)", () => {
  it("an uploaded letter has no Edit, and is viewed under its own name", async () => {
    documents = [
      {
        id: "cl9",
        document_type: "cover_letter",
        content: "Hi Jordan,",
        edited_content: null,
        model_used: "upload",
        generation_ms: null,
        created_at: "2026-11-28T10:00:00Z",
        file_name: "My letter.docx",
        file_mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      },
    ];
    renderIt(<JobDocuments jobListingId="l1" company="Northwind Labs" />);
    await userEvent.click(await screen.findByRole("button", { name: /Cover letter/ }));
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument();
    documents = [];
  });
});
