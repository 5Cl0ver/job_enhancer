import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.fn();
const get = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    patch: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

// PDF.js doesn't run in jsdom: the viewer is checked by its file name.
vi.mock("@/components/common/PdfViewer", () => ({
  PdfViewer: ({ filename }: { filename: string }) => <div data-testid="pdf">{filename}</div>,
}));

import { MemoryRouter } from "react-router-dom";
import { JobResumePicker } from "@/components/jobs/JobResumePicker";
import { ResumeBuilderSheet } from "@/components/jobs/ResumeBuilderSheet";
import { type BuildPick, type BuildPreview, moved } from "@/hooks/useResumeBuilder";

function pick(p: Partial<BuildPick> & Pick<BuildPick, "hash" | "text">): BuildPick {
  return { kind: "bullet", group: "g1", on: true, choosable: true, reason: "", skills: [], user_set: false, ...p };
}

function preview(over: Partial<BuildPreview> = {}): BuildPreview {
  return {
    markdown: "# Jordan Vale",
    pdf_base64: btoa("%PDF-1.4"),
    pages: 1,
    before: { score: 50, matched: ["sql"], missing: ["kubernetes"] },
    after: { score: 75, matched: ["sql", "kubernetes"], missing: [] },
    groups: [
      { key: "g0", title: "Summary" },
      { key: "g1", title: "Platform Engineer · Northwind Labs" },
    ],
    picks: [
      pick({ hash: "h0", kind: "header", text: "# Jordan Vale", group: "", choosable: false }),
      pick({ hash: "o1", kind: "opener", group: "g0", text: "Engineer who ships.", reason: "Fits the page." }),
      pick({ hash: "b1", text: "Moved 40 services to **Kubernetes**.", reason: "Picked: shows Kubernetes." }),
      pick({ hash: "b2", text: "Wrote SQL reports.", reason: "Picked: shows SQL." }),
      pick({ hash: "b3", text: "Planned the office move.", on: false, reason: "Left out to keep it to 2 pages." }),
    ],
    file_name: "Jordan Vale - Platform Engineer Résumé.pdf",
    layout_problem: "",
    notes: [],
    ...over,
  };
}

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      <ResumeBuilderSheet savedJobId="sj1" jobTitle="Platform Engineer" open onClose={onClose} />
    </QueryClientProvider>,
  );
  return { onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  post.mockImplementation((path: string) =>
    Promise.resolve(
      path.endsWith("/approve")
        ? { resume_id: "r1", document_id: "d1", filename: "Jordan Vale - Platform Engineer Résumé.pdf", score: 75 }
        : preview(),
    ),
  );
});

describe("moved", () => {
  const picks = preview().picks;
  it("swaps a piece with its neighbour in the same group", () => {
    expect(moved(picks, "b2", "up")).toEqual(["o1", "b2", "b1", "b3"]);
    expect(moved(picks, "b1", "down")).toEqual(["o1", "b2", "b1", "b3"]);
  });
  it("never moves past its group's ends", () => {
    expect(moved(picks, "b1", "up")).toBeNull();
    expect(moved(picks, "o1", "down")).toBeNull();
    expect(moved(picks, "b3", "down")).toBeNull();
  });
});

describe("ResumeBuilderSheet", () => {
  it("shows the pieces by job with why, the match meter and the preview", async () => {
    renderIt();
    expect(await screen.findByText("Moved 40 services to Kubernetes.")).toBeInTheDocument();
    expect(screen.getByText("Picked: shows Kubernetes.")).toBeInTheDocument();
    expect(screen.getByText("Platform Engineer · Northwind Labs")).toBeInTheDocument();
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
    expect(screen.getByLabelText("Match 50% before, 75% now")).toBeInTheDocument();
    expect(screen.getByTestId("pdf")).toHaveTextContent("Jordan Vale - Platform Engineer Résumé.pdf");
    // The header is a fact: never a switch.
    expect(screen.queryByLabelText(/# Jordan Vale/)).not.toBeInTheDocument();
    expect(post).toHaveBeenCalledWith("/v1/saved-jobs/sj1/resume/build", { on: {}, order: [] });
  });

  it("a switch and a move go to the next build", async () => {
    const user = userEvent.setup();
    renderIt();
    await user.click(await screen.findByRole("switch", { name: "Use: Planned the office move." }));
    await user.click(screen.getByRole("button", { name: "Move up: Wrote SQL reports." }));
    await waitFor(() =>
      expect(post).toHaveBeenLastCalledWith("/v1/saved-jobs/sj1/resume/build", {
        on: { b3: true },
        order: ["o1", "b2", "b1", "b3"],
      }),
    );
  });

  it("a quick second tap flips it back, before the new preview arrives", async () => {
    const user = userEvent.setup();
    renderIt();
    const sw = await screen.findByRole("switch", { name: "Use: Planned the office move." });
    await user.click(sw);
    expect(sw).toBeChecked();
    await user.click(sw);
    expect(sw).not.toBeChecked();
    await waitFor(() =>
      expect(post).toHaveBeenLastCalledWith("/v1/saved-jobs/sj1/resume/build", { on: { b3: false }, order: [] }),
    );
  });

  it("Approve makes it the job's résumé", async () => {
    const user = userEvent.setup();
    renderIt();
    await user.click(await screen.findByRole("button", { name: /Approve/ }));
    expect(await screen.findByText("It's this job's résumé now.")).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith("/v1/saved-jobs/sj1/resume/build/approve", { on: {}, order: [] });
  });

  it("a résumé that can't be saved yet says why and can't be approved", async () => {
    post.mockResolvedValue(preview({ layout_problem: "That résumé is too short." }));
    renderIt();
    expect(await screen.findByText("That résumé is too short.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Approve/ })).toBeDisabled();
  });

  it("says why it couldn't build", async () => {
    post.mockRejectedValue(new Error("Add your master résumé first (Settings › Résumés)."));
    renderIt();
    expect(await screen.findByText(/Add your master résumé first/)).toBeInTheDocument();
  });
});

describe("Build my résumé on the job", () => {
  beforeEach(() => {
    get.mockImplementation((url: string) =>
      Promise.resolve(
        url.startsWith("/v1/ai/resumes")
          ? []
          : [{ id: "sj1", job_listing_id: "l1", resume_id: null, job_listing: { title: "Platform Engineer" } }],
      ),
    );
  });

  function renderPicker(path: string) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <MemoryRouter initialEntries={[path]}>
        <QueryClientProvider client={qc}>
          <JobResumePicker jobListingId="l1" />
        </QueryClientProvider>
      </MemoryRouter>,
    );
  }

  it("the button opens the sheet for the job", async () => {
    const user = userEvent.setup();
    renderPicker("/jobs/l1");
    await user.click(await screen.findByRole("button", { name: /Build my résumé/ }));
    expect(await screen.findByText(/For Platform Engineer, from your own résumé pieces/)).toBeInTheDocument();
  });

  it("Job Catcher's link (?build=resume) opens it straight away", async () => {
    renderPicker("/jobs/l1?build=resume");
    expect(await screen.findByText(/For Platform Engineer, from your own résumé pieces/)).toBeInTheDocument();
  });
});
