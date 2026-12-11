/**
 * Spec 066 B: the job page. Save job with a pending state, Undo and
 * "Already in My Jobs"; a ⋯ menu that isn't named like the fold-out; one
 * line on whether Job Catcher is ready; Back that goes back; the résumé's
 * date; the Sent card's time and job. Invented data only.
 */
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Btn = { label: string; onClick: () => void };
type Opts = { action?: Btn; cancel?: Btn; description?: string };

const { get, post, del, toasts, phone } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
  toasts: [] as { text: string; opts: Opts }[],
  phone: { value: false },
}));

vi.mock("sonner", () => {
  const push = (text: string, opts: Opts = {}) => {
    toasts.push({ text, opts });
    return toasts.length;
  };
  return { toast: Object.assign(push, { success: push, error: push, dismiss: vi.fn() }), Toaster: () => null };
});

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    put: vi.fn(),
    patch: vi.fn(),
    delete: (...a: unknown[]) => del(...a),
    getBlob: vi.fn(),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  sendOnExit: vi.fn(),
  API_BASE: "http://localhost:8000",
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: {} }) }));
vi.mock("@/hooks/useIsPhone", () => ({ useIsPhone: () => phone.value }));

import { JobDetailPage } from "@/routes/JobDetailPage";
import { SentCard } from "@/components/apply/Remote";
import type { ApplyRun } from "@/lib/apply";

const LISTING = {
  id: "l1",
  external_id: "x1",
  source: "adzuna",
  title: "Desktop Support Tech",
  company: "Willowbrook Dental",
  location: "Fairview, OR",
  is_remote: false,
  description: "Keep the front desk computers running.",
  apply_url: "https://jobs.example.test/willow/1",
  is_expired: false,
  created_at: "2026-12-01T10:00:00Z",
};

const SAVED = {
  id: "s1",
  user_id: "u1",
  job_listing_id: "l1",
  collection_id: null,
  pipeline_stage_id: "st0",
  track_id: null,
  resume_id: null,
  cover_letter_id: null,
  origin: "manual",
  notes: null,
  applied_at: null,
  last_stage_change: "2026-12-02T10:00:00Z",
  is_archived: false,
  flagged_for_research: false,
  emailed_at: null,
  created_at: "2026-12-02T10:00:00Z",
  updated_at: "2026-12-02T10:00:00Z",
  job_listing: LISTING,
};

let api: Record<string, unknown>;
function answer(path: string) {
  const hits = Object.keys(api).filter((p) => path.startsWith(p)).sort((a, b) => b.length - a.length);
  return Promise.resolve(hits.length ? api[hits[0]] : []);
}

beforeEach(() => {
  vi.clearAllMocks();
  toasts.length = 0;
  phone.value = false;
  api = {
    "/v1/pipeline-stages/": [{ id: "st0", name: "Interested", sort_order: 0 }],
    "/v1/saved-jobs/": [],
    "/v1/jobs/l1": LISTING,
    "/v1/ai/resumes": [
      { id: "r1", filename: "Main resume.pdf", is_active: true, document_id: null, created_at: "2026-11-02T10:00:00Z" },
    ],
    "/v1/ai/cover-letters": [],
    "/v1/apply/runs": [],
    "/v1/collections/": [],
  };
  get.mockImplementation(answer);
});

afterEach(() => {
  delete (globalThis as { chrome?: unknown }).chrome;
});

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}

function page(entries = ["/jobs/l1"]) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    mutationCache: new MutationCache({ onError: () => {} }),
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <Routes>
          <Route path="/jobs/:id" element={<JobDetailPage />} />
          <Route path="*" element={<p>Elsewhere</p>} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Save job on the job page", () => {
  it("shows it's saving, then Saved to My Jobs with Undo", async () => {
    let answerSave!: (v: unknown) => void;
    post.mockReturnValue(new Promise((r) => (answerSave = r)));
    page();
    await userEvent.click(await screen.findByRole("button", { name: "Save job" }));
    expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled();
    await act(async () => answerSave(SAVED));
    await waitFor(() => expect(toasts.find((t) => t.text === "Saved to My Jobs")).toBeDefined());
    const t = toasts.find((t) => t.text === "Saved to My Jobs")!;
    await act(async () => t.opts.action!.onClick());
    await waitFor(() => expect(del).toHaveBeenCalledWith("/v1/saved-jobs/s1"));
  });

  it("already saved (409) says Already in My Jobs", async () => {
    post.mockRejectedValue(Object.assign(new Error("exists"), { status: 409 }));
    page();
    await userEvent.click(await screen.findByRole("button", { name: "Save job" }));
    await waitFor(() => expect(toasts.find((t) => t.text === "Already in My Jobs")).toBeDefined());
  });
});

describe("a saved job's page", () => {
  beforeEach(() => {
    api["/v1/saved-jobs/"] = [SAVED];
  });

  it("the ⋯ menu isn't called More for this job", async () => {
    page();
    expect(await screen.findByRole("button", { name: "Other ways to apply, or remove" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More for this job" })).toBeNull();
  });

  it("without Job Catcher: one line to install it", async () => {
    page();
    const link = await screen.findByRole("link", { name: "Install Job Catcher to fill forms for you" });
    expect(link).toHaveAttribute("href", "/me/job-catcher");
  });

  it("with Job Catcher here: it's ready to fill", async () => {
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        sendMessage: (_id: string, _m: unknown, cb: (r: unknown) => void) => cb({ version: "0.66.0", browser: "Chrome" }),
      },
    };
    page();
    expect(await screen.findByText("Job Catcher is ready to fill it when you press Fill")).toBeInTheDocument();
  });

  it("a LinkedIn application: says LinkedIn may ask you to sign in first (069 C)", async () => {
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        sendMessage: (_id: string, _m: unknown, cb: (r: unknown) => void) => cb({ version: "0.67.0", browser: "Chrome" }),
      },
    };
    const linkedin = { ...LISTING, apply_url: "https://www.linkedin.com/jobs/view/4100000001" };
    api["/v1/jobs/l1"] = linkedin;
    api["/v1/saved-jobs/"] = [{ ...SAVED, job_listing: linkedin }];
    page();
    expect(
      await screen.findByText("Job Catcher is ready to fill it when you press Fill. LinkedIn may ask you to sign in first"),
    ).toBeInTheDocument();
  });

  it("on a phone: fill it yourself or use Apply for me", async () => {
    phone.value = true;
    page();
    expect(await screen.findByText("On a phone, fill it yourself or use Apply for me")).toBeInTheDocument();
  });

  it("the résumé tile says when it was added, like the letter's", async () => {
    page();
    expect(await screen.findByText(/Added Nov 2/)).toBeInTheDocument();
  });
});

describe("the way back", () => {
  afterEach(() => window.history.replaceState(null, ""));

  it("came from somewhere: Back goes back", async () => {
    // React Router keeps how far into the app's history this is in `idx`.
    window.history.replaceState({ idx: 1 }, "");
    page(["/find/results", "/jobs/l1"]);
    const back = await screen.findByRole("button", { name: "Back" });
    await userEvent.click(back);
    expect(screen.getByTestId("where")).toHaveTextContent("/find/results");
  });

  it("landed here by a redirect (sign-in, an old link): My Jobs, never out of the app", async () => {
    window.history.replaceState({ idx: 0 }, "");
    page(["/login", "/jobs/l1"]);
    expect(await screen.findByRole("link", { name: "My Jobs" })).toHaveAttribute("href", "/jobs");
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  it("opened straight from a link: My Jobs", async () => {
    page();
    expect(await screen.findByRole("link", { name: "My Jobs" })).toHaveAttribute("href", "/jobs");
  });
});

describe("Apply for me: Sent", () => {
  it("says when it was sent and links to the job", () => {
    const run = {
      id: "r1",
      status: "sent",
      job: { job_id: "s1", listing_id: "l1", title: "Desktop Support Tech", company: "Willowbrook Dental", location: "" },
      finished_at: "2026-12-09T15:40:00Z",
      review: null,
    } as unknown as ApplyRun;
    render(
      <MemoryRouter>
        <SentCard run={run} />
      </MemoryRouter>,
    );
    const when = new Date("2026-12-09T15:40:00Z");
    expect(screen.getByText(new RegExp(`Sent ${when.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Desktop Support Tech/ })).toHaveAttribute("href", "/jobs/l1");
  });
});
