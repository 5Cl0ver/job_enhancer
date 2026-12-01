import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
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
import { ApplyForMeButton } from "@/components/apply/ApplyForMeButton";
import { ApplyLog } from "@/components/apply/ApplyLog";
import { AppFinalCheck } from "@/components/apply/AppFinalCheck";
import { AppStepReview } from "@/components/apply/AppBoxes";
import { ApiError } from "@/lib/api";
import type { ApplyRun } from "@/lib/apply";

const RESUME = { id: "res-1", filename: "Support Analyst.pdf", from: "job" as const };
const LETTER = { id: "cl-1", filename: "Cover letter - Northwind.pdf", from: "job" as const };

const BASE: ApplyRun = {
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
  files: { resume: RESUME, letter: LETTER, no_letter: false, ok_at: null },
  needs: [],
  checklist: null,
  final_ok: false,
};

const SAVED = [
  {
    id: "s1",
    job_listing_id: "l1",
    resume_id: "res-1",
    cover_letter_id: "cl-1",
    origin: "manual",
    job_listing: { id: "l1", title: "Support Analyst", company: "Northwind", apply_url: "https://x.example" },
  },
];

const STEP = {
  key: "s-info",
  title: "My Information",
  n: 1,
  done: true,
  rows: [
    { q: "First name", a: "Alex", from: "profile" as const },
    { q: "Phone type", a: "Home", from: "saved" as const, options: ["Mobile", "Home"] },
    { q: "Why Northwind?", a: "", required: false },
  ],
};

function serve(run: ApplyRun, saved = SAVED) {
  get.mockImplementation((path: string) => {
    if (path === `/v1/apply/runs/${run.id}`) return Promise.resolve(run);
    if (path.startsWith("/v1/apply/runs?saved_job_id")) return Promise.resolve([run]);
    if (path.startsWith("/v1/ai/resumes"))
      return Promise.resolve([{ id: "res-1", filename: "Support Analyst.pdf", is_active: true, document_id: null }]);
    if (path.startsWith("/v1/ai/cover-letters"))
      return Promise.resolve([
        { id: "cl-1", job_listing_id: "l1", job_title: "Support Analyst", company: "Northwind", created_at: "2026-11-29T10:00:00Z" },
      ]);
    if (path.startsWith("/v1/saved-jobs")) return Promise.resolve(saved);
    return Promise.resolve(null);
  });
  post.mockImplementation(() => Promise.resolve(run));
}

function renderAt(path: string, el: React.ReactNode = <ApplyRunPage />) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/apply/:runId" element={<ApplyRunPage />} />
          <Route path="/jobs/:id" element={el} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  vi.restoreAllMocks();
});

describe("Apply for me: the run screen (/apply/:runId)", () => {
  it("routes an app run to its own screen, never Claude's", async () => {
    serve(BASE);
    renderAt("/apply/r1");
    expect(await screen.findByRole("heading", { name: "Apply for me" })).toBeInTheDocument();
    expect(screen.queryByText(/Start Claude/)).not.toBeInTheDocument();
    expect(screen.getByText("Support Analyst at Northwind")).toBeInTheDocument();
  });

  it("1. your files: Use these OKs the job's résumé and letter", async () => {
    serve(BASE);
    renderAt("/apply/r1");
    expect(await screen.findByText("Support Analyst.pdf")).toBeInTheDocument();
    expect(await screen.findByText("Cover letter - Northwind.pdf")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Use these/ }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/apply/runs/r1/files-ok", { cover_letter_id: "cl-1" }),
    );
  });

  it("1. no letter yet: Use these waits until one is picked, or No letter", async () => {
    serve(
      { ...BASE, files: { resume: RESUME, letter: null, no_letter: false, ok_at: null } },
      [{ ...SAVED[0], cover_letter_id: null }],
    );
    renderAt("/apply/r1");
    const use = await screen.findByRole("button", { name: /Use these/ });
    expect(use).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Build one/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Write my own/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "No letter" }));
    await userEvent.click(use);
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/apply/runs/r1/files-ok", { no_letter: true }));
  });

  it("2. after the OK: Open the application, in a new tab", async () => {
    serve({ ...BASE, status: "filling", files: { ...BASE.files!, ok_at: "2026-11-30T10:01:00Z" } });
    renderAt("/apply/r1");
    const link = await screen.findByRole("link", { name: /Open the application/ });
    expect(link).toHaveAttribute("href", "https://careers.northwind.example/apply/1");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByText(/Job Catcher fills step 1 by itself/)).toBeInTheDocument();
  });

  it("2. needs you: the site's choices are one tap, saved for next time unless turned off", async () => {
    serve({
      ...BASE,
      status: "needs_you",
      help: { kind: "question", what: "2 boxes on My Information need you.", at: "", done_at: null },
      needs: [
        { step: "s-info", q: "Phone type", k: 1, options: ["Mobile", "Home"] },
        { step: "s-info", q: "Pronouns", k: 1 },
      ],
    });
    renderAt("/apply/r1");
    await userEvent.click(await screen.findByRole("radio", { name: "Mobile" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Pronouns" }), "They/them");
    const keep = screen.getByRole("switch", { name: "Save for next time" });
    expect(keep).toBeChecked();
    await userEvent.click(keep);
    await userEvent.click(screen.getByRole("button", { name: "Put in 2 answers" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/apply/runs/r1/step-fixes", {
        fixes: [
          { step: "s-info", q: "Phone type", k: 1, to: "Mobile", keep: false },
          { step: "s-info", q: "Pronouns", k: 1, to: "They/them", keep: false },
        ],
      }),
    );
  });

  it("2. a step's review: values with their source, Looks good", async () => {
    serve({
      ...BASE,
      status: "review",
      paused_step: "s-info",
      paused_title: "My Information",
      sheet: { steps: [STEP] },
      pages: [{ ...pageOf("s-info"), photo_ids: ["ph1"] }],
    });
    renderAt("/apply/r1");
    expect(await screen.findByRole("heading", { name: "Look over My Information" })).toBeInTheDocument();
    expect(screen.getByText("Alex")).toBeInTheDocument();
    expect(screen.getByText("Profile")).toBeInTheDocument();
    expect(screen.getByText("Saved")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Photo 1 of My Information" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Looks good" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/apply/runs/r1/step-ok", {}));
  });

  it("2. Fix this: the new answer goes back to Job Catcher", async () => {
    serve({
      ...BASE,
      status: "review",
      paused_step: "s-info",
      paused_title: "My Information",
      sheet: { steps: [STEP] },
      pages: [pageOf("s-info")],
    });
    renderAt("/apply/r1");
    await userEvent.click(await screen.findByRole("button", { name: "Fix Phone type" }));
    await userEvent.click(screen.getByRole("radio", { name: "Mobile" }));
    await userEvent.click(screen.getByRole("button", { name: "Send 1 fix" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/apply/runs/r1/step-fixes", {
        fixes: [{ step: "s-info", q: "Phone type", k: 1, to: "Mobile" }],
      }),
    );
  });

  it("3. final check: an open item needs the user's look before the OK", async () => {
    serve({
      ...BASE,
      status: "final_check",
      checklist: [
        { key: "files", label: "Files attached", ok: true },
        {
          key: "required",
          label: "Every required box filled",
          ok: false,
          boxes: [{ step: "s-q", title: "Questions", q: "Start date", a: "" }],
        },
      ],
    });
    renderAt("/apply/r1");
    const ok = await screen.findByRole("button", { name: /OK — I'll press Submit/ });
    expect(screen.getByText("Start date")).toBeInTheDocument();
    expect(screen.getByText(/you press the site's own Submit/)).toBeInTheDocument();
    expect(ok).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(ok);
    await waitFor(() =>
      // Only the items the user looked at.
      expect(post).toHaveBeenCalledWith("/v1/apply/runs/r1/final-ok", { accept_open: ["required"] }),
    );
  });

  it("after the OK: press the site's Submit yourself", async () => {
    serve({ ...BASE, status: "submitting", final_ok: true });
    renderAt("/apply/r1");
    expect(await screen.findByRole("heading", { name: "Press Submit on the site" })).toBeInTheDocument();
  });

  it("4. sent: the receipt and a link to the job", async () => {
    serve({
      ...BASE,
      status: "sent",
      finished_at: "2026-11-30T11:00:00Z",
      review: {
        round: 1,
        decision: "submit",
        note: null,
        by: "app",
        at: null,
        confirmed: { words: "Thank you for applying", at: "" },
      },
    });
    renderAt("/apply/r1");
    expect(await screen.findByRole("heading", { name: "Sent, confirmed" })).toBeInTheDocument();
    expect(screen.getByText("“Thank you for applying”")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to the job" })).toHaveAttribute("href", "/jobs/l1");
  });

  it("Stop asks first", async () => {
    serve({ ...BASE, status: "filling" });
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderAt("/apply/r1");
    const stop = await screen.findByRole("button", { name: "Stop" });
    await userEvent.click(stop);
    expect(post).not.toHaveBeenCalled();
    await userEvent.click(stop);
    expect(confirm).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/apply/runs/r1/stop", {}));
  });

  it("a run that never loads says what to do next", async () => {
    get.mockRejectedValue(new Error("down"));
    renderAt("/apply/r1");
    expect(await screen.findByText(/Reload the page, or open it again from the job/)).toBeInTheDocument();
  });
});

function pageOf(step: string) {
  return {
    n: 1,
    url: "https://careers.northwind.example/apply/1",
    title: "Apply",
    answers: [],
    jc_answers: [],
    photo_ids: [],
    photo: "waiting" as const,
    reason: null,
    at: "2026-11-30T10:00:00Z",
    round: 1,
    last: false,
    step,
  };
}

describe("the Apply for me button", () => {
  it("starts a run and opens it", async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith("/v1/apply/runs?")) return Promise.resolve([]);
      if (path === "/v1/apply/runs/r1") return Promise.resolve(BASE);
      return Promise.resolve([]);
    });
    post.mockResolvedValue(BASE);
    renderAt("/jobs/l1", <ApplyForMeButton savedJobId="s1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Apply for me" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/apply/runs/app", { saved_job_id: "s1" }));
    expect(await screen.findByRole("heading", { name: "Apply for me" })).toBeInTheDocument();
  });

  it("another open run: Finish it or Stop it", async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith("/v1/apply/runs?")) return Promise.resolve([]);
      if (path === "/v1/apply/runs/open")
        return Promise.resolve({ ...BASE, id: "r9", status: "filling", job: { ...BASE.job, job_id: "s9", title: "Help Desk", company: "Contoso" } });
      if (path === "/v1/apply/runs/r9") return Promise.resolve({ ...BASE, id: "r9", status: "filling" });
      return Promise.resolve([]);
    });
    post.mockRejectedValue(new (ApiError as unknown as new (s: number, m: string) => Error)(409, "busy"));
    renderAt("/jobs/l1", <ApplyForMeButton savedJobId="s1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Apply for me" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Help Desk at Contoso/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Stop it and start this one" })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Finish it" }));
    expect(await screen.findByRole("heading", { name: "Apply for me" })).toBeInTheDocument();
  });

  it("this job's run already open: the button opens it", async () => {
    get.mockImplementation((path: string) =>
      Promise.resolve(path.startsWith("/v1/apply/runs?") ? [{ ...BASE, status: "filling" }] : []),
    );
    renderAt("/jobs/l1", <ApplyForMeButton savedJobId="s1" />);
    expect(await screen.findByRole("button", { name: "Open my application" })).toBeInTheDocument();
  });
});

describe("review fixes (045 C)", () => {
  const wrap = (el: React.ReactNode) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return <QueryClientProvider client={qc}>{el}</QueryClientProvider>;
  };

  it("a changed set of open items takes the tick back", async () => {
    const required = {
      key: "required" as const,
      label: "Every required box filled",
      ok: false,
      boxes: [{ step: "s-q", title: "Questions", q: "Start date", a: "" }],
    };
    const first: ApplyRun = { ...BASE, status: "final_check", checklist: [required] };
    const { rerender } = render(wrap(<AppFinalCheck run={first} />));
    await userEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("button", { name: /OK — I'll press Submit/ })).toBeEnabled();
    // The same open items, read again: the tick stays.
    rerender(wrap(<AppFinalCheck run={{ ...first, checklist: [{ ...required }] }} />));
    expect(screen.getByRole("checkbox")).toBeChecked();
    // Another item opened since the look: tick again.
    const names = { key: "names" as const, label: "Your names in the right boxes", ok: false, boxes: [] };
    rerender(wrap(<AppFinalCheck run={{ ...first, checklist: [required, names] }} />));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("button", { name: /OK — I'll press Submit/ })).toBeDisabled();
  });

  it("a fix typed on one step never goes to the next step's box", async () => {
    const other = { ...STEP, key: "s-q", title: "Questions", rows: [{ q: "Start date", a: "", from: undefined }, STEP.rows[1]] };
    const at = (key: string, title: string): ApplyRun => ({
      ...BASE,
      status: "review",
      paused_step: key,
      paused_title: title,
      sheet: { steps: [STEP, other] },
      pages: [],
    });
    const { rerender } = render(wrap(<AppStepReview run={at("s-info", "My Information")} />));
    await userEvent.click(screen.getByRole("button", { name: "Fix Phone type" }));
    await userEvent.click(screen.getByRole("radio", { name: "Mobile" }));
    expect(screen.getByRole("button", { name: "Send 1 fix" })).toBeInTheDocument();
    rerender(wrap(<AppStepReview run={at("s-q", "Questions")} />));
    expect(screen.queryByRole("button", { name: /Send/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Looks good" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/apply/runs/r1/step-ok", {}));
    expect(post).not.toHaveBeenCalledWith("/v1/apply/runs/r1/step-fixes", expect.anything());
  });

  it("this job's own run, found at the start: only Finish it", async () => {
    get.mockImplementation((path: string) => {
      if (path === "/v1/apply/runs/open") return Promise.resolve({ ...BASE, status: "filling" });
      return Promise.resolve([]);
    });
    post.mockRejectedValue(new (ApiError as unknown as new (s: number, m: string) => Error)(409, "busy"));
    renderAt("/jobs/l1", <ApplyForMeButton savedJobId="s1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Apply for me" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("You're already applying to this job. Finish it.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Finish it" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Stop it/ })).not.toBeInTheDocument();
  });

  it("a Claude run's log has no source chips", async () => {
    serve({ ...BASE, driver: "claude", status: "sent", sheet: { steps: [STEP] }, pages: [] });
    renderAt("/jobs/l1", <ApplyLog savedJobId="s1" />);
    await userEvent.click(await screen.findByRole("button", { name: /Application log/ }));
    expect(screen.getByText("Alex")).toBeInTheDocument();
    expect(screen.queryByText("Profile")).not.toBeInTheDocument();
  });
});

describe("the job's application log", () => {
  it("steps, answers with their source, files used and the receipt", async () => {
    serve({
      ...BASE,
      status: "sent",
      finished_at: "2026-11-30T11:00:00Z",
      files: { ...BASE.files!, ok_at: "2026-11-30T10:01:00Z" },
      sheet: { steps: [STEP] },
      pages: [pageOf("s-info")],
      review: {
        round: 1,
        decision: "submit",
        note: null,
        by: "app",
        at: null,
        confirmed: { words: "Application received", at: "" },
      },
    });
    renderAt("/jobs/l1", <ApplyLog savedJobId="s1" />);
    await userEvent.click(await screen.findByRole("button", { name: /Application log/ }));
    expect(screen.getByText("1. My Information")).toBeInTheDocument();
    expect(screen.getByText("Profile")).toBeInTheDocument();
    expect(screen.getByText("Support Analyst.pdf")).toBeInTheDocument();
    expect(screen.getByText("Cover letter - Northwind.pdf")).toBeInTheDocument();
    expect(screen.getByText(/The site said: “Application received”/)).toBeInTheDocument();
  });

  it("nothing while the only run is still open", async () => {
    serve({ ...BASE, status: "filling" });
    const { container } = renderAt("/jobs/l1", <ApplyLog savedJobId="s1" />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
