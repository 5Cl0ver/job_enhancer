import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    patch: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    getBlob: vi.fn().mockResolvedValue(new Blob(["x"], { type: "image/jpeg" })),
  },
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { ApplyRunPage } from "@/routes/ApplyRunPage";
import type { ApplyRun, RunFiles } from "@/lib/apply";

const MASTER = { id: "res-m", filename: "Quinn Harlow.pdf", from: "master" as const };
const BUILT: RunFiles["built"] = {
  resume: {
    filename: "Quinn Harlow - Support Analyst Résumé.pdf",
    markdown: "# Quinn Harlow\n**Tools:** SQL, Active Directory\n- Moved 300 accounts",
    before: 54,
    after: 78,
  },
  letter: { filename: "Cover letter - Northwind.pdf", text: "Hello Northwind team,\n\nAt Fernbrook…", words: 40 },
};

const RUN: ApplyRun = {
  id: "r1",
  status: "prepare",
  driver: "app",
  job: { job_id: "s1", listing_id: "l1", title: "Support Analyst", company: "Northwind", location: "" },
  apply_url: "https://careers.northwind.example/apply/1",
  created_at: "2026-11-30T10:00:00Z",
  finished_at: null,
  questions_open: 0,
  help: null,
  review: null,
  note: null,
  questions: [],
  answers_done: false,
  pages: [],
  resume_id: null,
  document_id: null,
  events: [],
  started_at: null,
  files: { resume: MASTER, letter: null, no_letter: false, ok_at: null, built: BUILT, note: null },
  needs: [],
  checklist: null,
  final_ok: false,
};

const SAVED = [
  {
    id: "s1",
    job_listing_id: "l1",
    resume_id: null,
    cover_letter_id: null,
    origin: "manual",
    job_listing: { id: "l1", title: "Support Analyst", company: "Northwind", apply_url: "https://x.example" },
  },
];

function serve(run: ApplyRun) {
  get.mockImplementation((path: string) => {
    if (path === `/v1/apply/runs/${run.id}`) return Promise.resolve(run);
    if (path.startsWith("/v1/apply/runs?saved_job_id")) return Promise.resolve([run]);
    if (path.startsWith("/v1/ai/resumes"))
      return Promise.resolve([{ id: "res-m", filename: "Quinn Harlow.pdf", is_active: true, document_id: null }]);
    if (path.startsWith("/v1/ai/cover-letters")) return Promise.resolve([]);
    if (path.startsWith("/v1/saved-jobs")) return Promise.resolve(SAVED);
    return Promise.resolve(null);
  });
  post.mockImplementation(() => Promise.resolve(run));
}

function renderRun() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/apply/r1"]}>
        <Routes>
          <Route path="/apply/:runId" element={<ApplyRunPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

describe("Apply for me: files built for the job (049 C)", () => {
  it("proposes the built résumé and letter with the match; Use these saves them", async () => {
    serve(RUN);
    renderRun();
    expect(await screen.findByText("Quinn Harlow - Support Analyst Résumé.pdf")).toBeInTheDocument();
    expect(screen.getByText("Built for this job: match 54% → 78%")).toBeInTheDocument();
    expect(screen.getByText("Cover letter - Northwind.pdf")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Built for this job" })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: /Use these/ }));
    // No ids: the server saves the built ones as the job's.
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/apply/runs/r1/files-ok", {}));
  });

  it("View shows the built résumé as plain text", async () => {
    serve(RUN);
    renderRun();
    await userEvent.click(
      await screen.findByRole("button", { name: "View Quinn Harlow - Support Analyst Résumé.pdf" }),
    );
    expect(await screen.findByText(/Moved 300 accounts/)).toBeInTheDocument();
    expect(screen.queryByText(/\*\*Tools/)).not.toBeInTheDocument();
  });

  it("Use my master résumé instead sends the master's id, and can be undone", async () => {
    serve(RUN);
    renderRun();
    await userEvent.click(await screen.findByRole("button", { name: "Use my master résumé instead" }));
    expect(screen.getByText("Quinn Harlow.pdf")).toBeInTheDocument();
    expect(screen.queryByText("Built for this job: match 54% → 78%")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "No letter" }));
    await userEvent.click(screen.getByRole("button", { name: /Use these/ }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/apply/runs/r1/files-ok", { resume_id: "res-m", no_letter: true }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Use the one built for this job" }));
    expect(screen.getByText("Built for this job: match 54% → 78%")).toBeInTheDocument();
  });

  it("Change opens the résumé pickers", async () => {
    serve(RUN);
    renderRun();
    await userEvent.click(await screen.findByRole("button", { name: "Change" }));
    expect(screen.queryByText("Built for this job: match 54% → 78%")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use the one built for this job" })).toBeInTheDocument();
  });

  it("nothing built: today's files with the one-line note", async () => {
    serve({
      ...RUN,
      files: {
        resume: MASTER,
        letter: null,
        no_letter: false,
        ok_at: null,
        built: null,
        note: "Couldn't build a résumé for this job, so your usual one is used.",
      },
    });
    renderRun();
    expect(await screen.findByText("Quinn Harlow.pdf")).toBeInTheDocument();
    expect(screen.getByText(/Couldn't build a résumé for this job/)).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Built for this job" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Use these/ })).toBeDisabled(); // a letter to pick
  });
});
