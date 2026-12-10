/**
 * 066 D: email updates are never lost, never go backwards, and the same words
 * do the same thing everywhere. Invented people, companies and jobs.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { act } from "react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { get, post, toasts } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  toasts: [] as { text: string; opts?: Record<string, unknown> }[],
}));

vi.mock("sonner", () => {
  const toast = Object.assign(
    (text: string, opts?: Record<string, unknown>) => toasts.push({ text, opts }),
    {
      success: (text: string, opts?: Record<string, unknown>) => toasts.push({ text, opts }),
      error: (text: string, opts?: Record<string, unknown>) => toasts.push({ text, opts }),
    },
  );
  return { toast, Toaster: () => null };
});

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    getBlob: vi.fn(),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  sendOnExit: vi.fn(),
  API_BASE: "http://localhost:8000",
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: {} }) }));

import TodayPage from "@/routes/TodayPage";
import { InboxRow } from "@/components/email/InboxRow";
import { JobEmails } from "@/components/email/JobEmails";
import { HIDDEN_EMAILS_KEY, stillNeedText, type DetectedEvent } from "@/hooks/useEmailAccount";
import { inboxSection } from "@/lib/inboxSections";

let api: Record<string, unknown>;

function answer(path: string) {
  const hits = Object.keys(api)
    .filter((p) => path.startsWith(p))
    .sort((a, b) => b.length - a.length);
  return Promise.resolve(hits.length ? api[hits[0]] : []);
}

beforeEach(() => {
  vi.clearAllMocks();
  toasts.length = 0;
  api = {
    "/v1/users/me": { id: "u1", email: "sam@example.test", name: "Sam Rivera", role: "user", follow_up_days: 7 },
    "/v1/pipeline-stages/": [],
    "/v1/saved-jobs/": [],
    "/v1/notify/today": { headline: "", counts: { new: 0, great: 0, filtered: 0, to_review: 0 }, needs_you: [], top: [] },
    "/v1/actions/needs-you": { count: 0, items: [] },
    "/v1/actions/pending": [],
    "/v1/email/events": [],
    "/v1/onboarding": { welcome: { step: 3, done: true }, checklist_hidden: true, items: [], required_done: 0, required_total: 0 },
    "/v1/apply/runs": [],
  };
  get.mockImplementation(answer);
});

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/today"]}>
        <Routes>
          <Route path="/today" element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const WAITING: DetectedEvent = {
  id: "e1",
  saved_job_id: "s1",
  job_listing_id: "l1",
  event_type: "interview",
  target_stage: "Interview",
  status: "pending",
  company: "Northwind Labs",
  title: "Frontend Developer",
  from_addr: "jobs@northwind.example",
  subject: "Interview",
  mail_link: null,
  created_at: "2026-12-09T08:00:00Z",
} as DetectedEvent;

describe("one rule for what needs you", () => {
  it("the Inbox's Needs you is the server's count: questions, waiting, unsure and new on a job", () => {
    const all = ["needs_review", "unsaved", "pending", "noted", "auto_applied", "applied", "dismissed", "contact", "hidden", "skipped"];
    expect(all.filter((status) => inboxSection({ status }) === "needs")).toEqual([
      "needs_review",
      "unsaved",
      "pending",
      "noted",
    ]);
  });

  it("Clear says what it left", () => {
    expect(stillNeedText(0)).toBe("");
    expect(stillNeedText(1)).toBe("1 still needs you, so it stays here.");
    expect(stillNeedText(2)).toBe("2 still need you, so they stay here.");
  });

  it("Today: once Wrong? › Ignore is done, the rest still counts (no update hidden twice)", async () => {
    api["/v1/email/events"] = [WAITING];
    api["/v1/actions/needs-you"] = {
      count: 2,
      items: [{ kind: "email", title: "2 email updates", detail: "Look them over.", count: 2 }],
    };
    post.mockImplementation(async (path: string) => {
      if (path === "/v1/email/events/e1/dismiss") {
        api["/v1/email/events"] = [];
        api["/v1/actions/needs-you"] = {
          count: 1,
          items: [{ kind: "email", title: "1 email update", detail: "Look them over.", count: 1 }],
        };
      }
      return {};
    });
    const user = userEvent.setup();
    wrap(<TodayPage />);
    expect(await screen.findByText("1 more email update")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /^Ignore it/ }));
    const opts = toasts.find((t) => t.text.startsWith("Ignored."))?.opts as { onAutoClose: () => void };
    act(() => opts.onAutoClose());
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/e1/dismiss", {}));
    // The other update still needs you, and still shows.
    expect(await screen.findByText("1 email update")).toBeInTheDocument();
  });

  it("Today: Ignore on a job the app picked unlinks it, then sets it aside, the same as in Inbox", async () => {
    api["/v1/email/events"] = [{ ...WAITING, match_evidence: "likely_job" }];
    post.mockResolvedValue({});
    const user = userEvent.setup();
    wrap(<TodayPage />);
    await user.click(await screen.findByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /^Ignore it/ }));
    const t = toasts.find((x) => x.text.startsWith("Ignored."));
    expect(t).toBeTruthy();
    act(() => (t!.opts as { onAutoClose: () => void }).onAutoClose());
    // Unlinked first, so later emails from this sender don't land there.
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/e1/dismiss", {}));
    expect(post.mock.calls.map((c) => c[0])).toEqual(["/v1/email/events/e1/unlink", "/v1/email/events/e1/dismiss"]);
  });
});

const STAGES = [
  { id: "st1", name: "Applied", sort_order: 1 },
  { id: "st2", name: "Interview", sort_order: 2 },
];
const DATA_ANALYST = {
  id: "s9",
  job_listing_id: "l9",
  pipeline_stage_id: "st1",
  is_archived: false,
  job_listing: { title: "Data Analyst", company: "Corvane" },
};

describe("Today's count while Wrong? hides an email (068)", () => {
  it("only takes off hidden emails the server counts as needing you", async () => {
    // Hidden from a job's emails: already moved, so not in the server's count.
    const moved = { ...WAITING, id: "m9", status: "applied" } as DetectedEvent;
    api["/v1/email/events"] = [WAITING, moved];
    api["/v1/actions/needs-you"] = {
      count: 2,
      items: [{ kind: "email", title: "2 email updates", detail: "Look them over.", count: 2 }],
    };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(HIDDEN_EMAILS_KEY, ["m9"]);
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/today"]}>
          <Routes>
            <Route path="/today" element={<TodayPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    // 2 in all, 1 shown as its own row: 1 more, not 0.
    expect(await screen.findByText("1 more email update")).toBeInTheDocument();
  });
});

describe("Inbox rows", () => {
  it("Wrong? › a different job, on a job the app picked: unlink, then link, once the toast closes", async () => {
    api["/v1/pipeline-stages/"] = STAGES;
    api["/v1/saved-jobs/"] = [DATA_ANALYST];
    post.mockResolvedValue({});
    const user = userEvent.setup();
    wrap(<InboxRow ev={{ ...WAITING, match_evidence: "likely_job" }} onResult={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /different job/ }));
    await user.click(await screen.findByRole("button", { name: /Data Analyst/ }));
    // What happens, said before it is pressed.
    expect(screen.getByText("It goes on Data Analyst at Corvane. That job moves to Interview.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Put it there" }));
    const t = toasts.find((x) => x.text === "Put on Data Analyst at Corvane, now in Interview.");
    expect(t).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    act(() => (t!.opts as { onAutoClose: () => void }).onAutoClose());
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/e1/link", { saved_job_id: "s9" }));
    expect(post.mock.calls.map((c) => c[0])).toEqual(["/v1/email/events/e1/unlink", "/v1/email/events/e1/link"]);
  });

  it("a question can go on another job through Wrong?, the way the suggested ones do", async () => {
    api["/v1/pipeline-stages/"] = STAGES;
    api["/v1/saved-jobs/"] = [DATA_ANALYST];
    post.mockResolvedValue({});
    const user = userEvent.setup();
    const q = {
      ...WAITING,
      id: "q1",
      status: "needs_review",
      saved_job_id: null,
      candidates: [{ company: "Vellacor", title: "Platform Engineer", job_listing_id: "l2", saved_job_id: "s2" }],
    } as DetectedEvent;
    wrap(<InboxRow ev={q} onResult={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Another job…" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /different job/ }));
    await user.click(await screen.findByRole("button", { name: /Data Analyst/ }));
    await user.click(screen.getByRole("button", { name: "Put it there" }));
    const t = toasts.find((x) => x.text === "Put on Data Analyst at Corvane, now in Interview.");
    act(() => (t!.opts as { onDismiss: () => void }).onDismiss());
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/q1/apply", {}));
    expect(post.mock.calls.map((c) => c[0])).toEqual(["/v1/email/events/q1/resolve", "/v1/email/events/q1/apply"]);
    expect(post).toHaveBeenCalledWith("/v1/email/events/q1/resolve", { saved_job_id: "s9" });
  });

  it("an update still waiting for you has no Clear in its menu", async () => {
    const user = userEvent.setup();
    wrap(<InboxRow ev={WAITING} onResult={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /More for/ }));
    expect(screen.queryByRole("menuitem", { name: "Clear from Inbox" })).toBeNull();
  });
});

describe("the job's own emails", () => {
  it("say the day and time, and Wrong? › Ignore takes it off the job once Undo has gone", async () => {
    const noted = {
      ...WAITING,
      id: "n1",
      status: "noted",
      match_evidence: "likely_job",
      current_stage: "Applied",
      email_date: new Date(Date.now() - 60_000).toISOString(),
    };
    api["/v1/email/job-emails"] = [noted];
    post.mockResolvedValue({});
    const user = userEvent.setup();
    wrap(<JobEmails jobListingId="l1" />);
    expect(await screen.findByText(/^Today, \d{1,2}:\d{2}/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /^Ignore it/ }));
    const said = "Ignored. Frontend Developer stays in Applied. It's in Inbox › All updates › Done.";
    const t = toasts.find((x) => x.text === said);
    expect(t).toBeTruthy();
    // Hidden at once; nothing sent yet.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Wrong?" })).toBeNull());
    expect(post).not.toHaveBeenCalledWith("/v1/email/events/n1/put-on", expect.anything());
    act(() => (t!.opts as { onAutoClose: () => void }).onAutoClose());
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/n1/put-on", { saved_job_id: null }));
  });
});
