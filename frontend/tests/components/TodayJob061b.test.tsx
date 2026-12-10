/**
 * Spec 061 PR B: Today opens on what needs you; a job's page shows what
 * you're sending. Invented people, companies and jobs.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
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
import { JobDetailPage } from "@/routes/JobDetailPage";

const STAGES = [
  { id: "st0", name: "Interested", sort_order: 0 },
  { id: "st1", name: "Applied", sort_order: 1 },
  { id: "st2", name: "Interview", sort_order: 2 },
  { id: "st3", name: "Offer", sort_order: 3 },
];

const LISTING = {
  id: "l1",
  external_id: "x1",
  source: "manual",
  title: "IT Support Specialist",
  company: "Brightline Health",
  location: "Portland, OR",
  is_remote: false,
  description: "Set up laptops and keep accounts tidy.",
  apply_url: "https://jobs.example.test/brightline/1",
  is_expired: false,
  created_at: "2026-12-02T10:00:00Z",
};

function savedJob(extra: Record<string, unknown> = {}) {
  return {
    id: "s1",
    user_id: "u1",
    job_listing_id: "l1",
    collection_id: null,
    pipeline_stage_id: "st0",
    track_id: null,
    resume_id: "r2",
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
    ...extra,
  };
}

let api: Record<string, unknown>;

function answer(path: string) {
  // The longest matching path wins ("/v1/saved-jobs/s1/skills" over "/v1/saved-jobs/").
  const hits = Object.keys(api).filter((p) => path.startsWith(p)).sort((a, b) => b.length - a.length);
  if (hits.length) return Promise.resolve(api[hits[0]]);
  return Promise.resolve([]);
}

beforeEach(() => {
  vi.clearAllMocks();
  toasts.length = 0;
  api = {
    "/v1/users/me": { id: "u1", email: "sam@example.test", name: "Sam Rivera", role: "user", follow_up_days: 7 },
    "/v1/pipeline-stages/": STAGES,
    "/v1/saved-jobs/": [savedJob()],
    "/v1/notify/today": { headline: "", counts: { new: 3, great: 1, filtered: 0, to_review: 0 }, needs_you: [], top: [] },
    "/v1/actions/needs-you": { count: 0, items: [] },
    "/v1/actions/pending": [],
    "/v1/email/events": [],
    "/v1/onboarding": {
      welcome: { step: 3, done: true },
      checklist_hidden: false,
      items: [
        { key: "resume", done: true, required: true },
        { key: "profile", done: true, required: true },
        { key: "job_catcher", done: false, required: true },
      ],
      required_done: 2,
      required_total: 3,
    },
    "/v1/ai/resumes": [
      { id: "r1", filename: "Main resume.pdf", is_active: true, document_id: null, created_at: "2026-11-01T10:00:00Z" },
      { id: "r2", filename: "Support resume.pdf", is_active: false, document_id: null, created_at: "2026-11-02T10:00:00Z" },
    ],
    "/v1/ai/cover-letters": [],
    "/v1/jobs/l1/match": { has_resume: true, has_description: true, score: 91, matched: ["Active Directory"], missing: ["ServiceNow"] },
    "/v1/jobs/l1": LISTING,
    "/v1/saved-jobs/s1/skills": { ask: [{ skill: "servicenow", label: "ServiceNow" }], no_master: false },
    "/v1/apply/runs": [],
  };
  get.mockImplementation(answer);
});

function wrap(ui: React.ReactNode, at = "/today") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="/today" element={ui} />
          <Route path="/jobs/:id" element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Today", () => {
  it("greets by first name with what needs you and what's new, and no second Today heading", async () => {
    api["/v1/actions/needs-you"] = {
      count: 1,
      items: [{ kind: "apply", title: "Your application: IT Support Specialist at Brightline Health", detail: "2 questions need you.", run_id: "run7" }],
    };
    wrap(<TodayPage />);
    expect(await screen.findByRole("heading", { level: 1, name: /, Sam\.$/ })).toBeInTheDocument();
    expect(await screen.findByText("1 thing needs you. 3 new jobs since yesterday.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Today" })).toBeNull();
  });

  it("an email update is one sentence with its move, done in one tap", async () => {
    api["/v1/email/events"] = [
      {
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
      },
    ];
    api["/v1/actions/needs-you"] = {
      count: 1,
      items: [{ kind: "email", title: "1 email update", detail: "Look them over.", count: 1 }],
    };
    post.mockResolvedValue({});
    const user = userEvent.setup();
    wrap(<TodayPage />);
    expect(await screen.findByText("Northwind Labs invited you to interview")).toBeInTheDocument();
    // The update's own row stands for the Inbox count: no second row for it.
    expect(screen.queryByText("1 email update")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Move to Interview" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/e1/apply", {}));
  });

  it("Move to … can be undone; Wrong? › Ignore waits for Undo and moves nothing (065, 068)", async () => {
    api["/v1/email/events"] = [
      {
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
      },
    ];
    post.mockResolvedValue({});
    const user = userEvent.setup();
    const view = wrap(<TodayPage />);
    // Each card says when the email came, and can show it before you decide.
    expect(await screen.findByText(/· found .*Move it to Interview\?/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show email" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /^Ignore it/ }));
    await waitFor(() => expect(toasts.some((t) => t.text.startsWith("Ignored."))).toBe(true));
    // Nothing is sent while Undo is offered; Undo brings the card back.
    expect(post).not.toHaveBeenCalledWith("/v1/email/events/e1/dismiss", {});
    expect(screen.queryByRole("button", { name: "Move to Interview" })).toBeNull();
    const undo = toasts.find((t) => t.text.startsWith("Ignored."))?.opts?.action as { onClick: () => void };
    const opts = toasts.find((t) => t.text.startsWith("Ignored."))?.opts as {
      onDismiss: () => void;
      onAutoClose: () => void;
    };
    act(() => undo.onClick());
    expect(await screen.findByRole("button", { name: "Move to Interview" })).toBeInTheDocument();
    // Closing the toast after Undo sends nothing.
    act(() => opts.onDismiss());
    expect(post).not.toHaveBeenCalledWith("/v1/email/events/e1/dismiss", {});
    // Ignore again, and the toast closes by itself: now it's set aside, once.
    toasts.length = 0;
    await user.click(screen.getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /^Ignore it/ }));
    const again = toasts.find((t) => t.text.startsWith("Ignored."))?.opts as { onAutoClose: () => void; onDismiss: () => void };
    act(() => {
      again.onAutoClose();
      again.onDismiss();
    });
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/e1/dismiss", {}));
    expect(post.mock.calls.filter((c) => c[0] === "/v1/email/events/e1/dismiss")).toHaveLength(1);
    view.unmount();
    toasts.length = 0;
    wrap(<TodayPage />);
    await user.click(await screen.findByRole("button", { name: "Move to Interview" }));
    const moved = "Moved Frontend Developer to Interview.";
    await waitFor(() => expect(toasts.some((t) => t.text === moved)).toBe(true));
    const said = toasts.find((t) => t.text === moved)?.opts as { action: { label: string }; cancel: { label: string } };
    expect(said.action.label).toBe("Undo");
    // What happened, and a link to it.
    expect(said.cancel.label).toBe("Show me →");
  });

  it("an application waiting on you goes straight to it", async () => {
    api["/v1/actions/needs-you"] = {
      count: 1,
      items: [{ kind: "apply", title: "Your application: IT Support Specialist", detail: "2 questions need you.", run_id: "run7" }],
    };
    wrap(<TodayPage />);
    const go = await screen.findByRole("link", { name: "Continue" });
    expect(go).toHaveAttribute("href", "/apply/run7");
  });

  it("counts jobs by stage, the furthest one marked", async () => {
    api["/v1/saved-jobs/"] = [
      savedJob(),
      savedJob({ id: "s2", pipeline_stage_id: "st1" }),
      savedJob({ id: "s3", pipeline_stage_id: "st2" }),
    ];
    wrap(<TodayPage />);
    const counts = await screen.findByRole("region", { name: "Jobs by stage" });
    expect(within(counts).getByText("Interviewing").closest("a")?.className).toContain("bg-foreground");
    expect(within(counts).getByText("Saved").closest("a")?.className).not.toContain("bg-foreground");
  });

  it("new finds say how well they fit, and Save puts one in My Jobs", async () => {
    api["/v1/notify/today"] = {
      headline: "",
      counts: { new: 1, great: 1, filtered: 0, to_review: 1 },
      needs_you: [],
      top: [
        {
          id: "f1",
          title: "Desktop Support Technician",
          company: "Cascade Medical",
          fit: 92,
          band: "great",
          source: "indeed",
          why: ["Asks for Windows and ticketing"],
        },
      ],
    };
    post.mockResolvedValue({ finding_id: "f1", saved_job_id: "s9", already: false, folder: { id: null, name: "Saved" } });
    const user = userEvent.setup();
    wrap(<TodayPage />);
    expect(await screen.findByText("92% fit")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save Desktop Support Technician" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/scout/findings/f1/save", {}));
    expect(await screen.findByText("Saved to My Jobs")).toBeInTheDocument();
  });

  it("Getting started is one strip until you open it", async () => {
    const user = userEvent.setup();
    wrap(<TodayPage />);
    const strip = await screen.findByTestId("start-strip");
    expect(within(strip).getByText("2 of 3 done")).toBeInTheDocument();
    expect(screen.queryByText("Get Job Catcher")).toBeNull();
    await user.click(within(strip).getByRole("button", { expanded: false }));
    expect(await screen.findByText("Get Job Catcher")).toBeInTheDocument();
  });

  it("nothing waiting: one calm line", async () => {
    wrap(<TodayPage />);
    expect(await screen.findAllByText("Nothing needs you right now.")).not.toHaveLength(0);
  });
});

describe("a job's page", () => {
  it("Open application opens the posting and starts nothing else", async () => {
    const tab = { opener: {}, closed: false, document: null, location: { href: "" }, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const user = userEvent.setup();
    wrap(<JobDetailPage />, "/jobs/l1");
    await user.click(await screen.findByRole("button", { name: /Open application/ }));
    expect(open).toHaveBeenCalledWith("", "_blank");
    expect(tab.location.href).toBe(LISTING.apply_url);
    // No Apply for me run, no fill, no chooser.
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    open.mockRestore();
  });

  it("Apply for me is still one tap away, in the ⋯ menu", async () => {
    post.mockResolvedValue({ id: "run1" });
    const user = userEvent.setup();
    wrap(<JobDetailPage />, "/jobs/l1");
    await user.click(await screen.findByRole("button", { name: "Other ways to apply, or remove" }));
    await user.click(await screen.findByRole("menuitem", { name: "Apply for me" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/apply/runs/app", { saved_job_id: "s1" }));
  });

  it("shows the résumé it sends with its fit, and the letter it doesn't have yet", async () => {
    wrap(<JobDetailPage />, "/jobs/l1");
    expect(await screen.findByText("Support resume.pdf")).toBeInTheDocument();
    expect(await screen.findByText(/91% fit · This job's own/)).toBeInTheDocument();
    expect(screen.getByText("Not added yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Write a draft" })).toBeInTheDocument();
    expect(screen.getByText("Upload one")).toBeInTheDocument();
  });

  it("names the letter that goes with it", async () => {
    api["/v1/saved-jobs/"] = [savedJob({ cover_letter_id: "c1" })];
    api["/v1/ai/cover-letters"] = [
      { id: "c1", job_listing_id: "l1", job_title: "IT Support Specialist", company: "Brightline Health", created_at: "2026-12-08T10:00:00Z", file_name: "Brightline letter.pdf" },
    ];
    wrap(<JobDetailPage />, "/jobs/l1");
    expect(await screen.findByText("Brightline letter.pdf")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View Brightline letter.pdf" })).toBeInTheDocument();
  });

  it("Change opens the full résumé picker", async () => {
    const user = userEvent.setup();
    wrap(<JobDetailPage />, "/jobs/l1");
    await screen.findByText("Support resume.pdf");
    await user.click(screen.getAllByRole("button", { name: "Change" })[0]);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("group", { name: "This job's résumé" })).toBeInTheDocument();
  });

  it("asks the skills it doesn't know as tap chips, and ticks the ones on the résumé", async () => {
    api["/v1/skill-inventory"] = {};
    const user = userEvent.setup();
    wrap(<JobDetailPage />, "/jobs/l1");
    expect(await screen.findByText("Active Directory")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "ServiceNow: do you have it?" }));
    const put = (await import("@/lib/api")).api.put as ReturnType<typeof vi.fn>;
    put.mockResolvedValue({});
    await user.click(await screen.findByRole("menuitem", { name: "Have it" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/v1/skill-inventory", { skill: "servicenow", level: "have" }));
  });

  it("shows where the job stands and what happened", async () => {
    wrap(<JobDetailPage />, "/jobs/l1");
    const stage = await screen.findByRole("region", { name: "Stage" });
    expect(within(stage).getByText(/^Saved · /)).toBeInTheDocument();
    const happened = screen.getByRole("region", { name: "What happened" });
    expect(within(happened).getByText("Saved")).toBeInTheDocument();
  });
});
