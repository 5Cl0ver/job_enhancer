/** The Email updates page as New / Done, grouped by check (spec 058 E2).
 * Every company, job and email here is invented. */
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Toaster, toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import EmailUpdatesPage from "@/routes/EmailUpdatesPage";
import type { DetectedEvent, EmailUpdates, UpdatesGroup } from "@/hooks/useEmailAccount";

const ev = (id: string, extra: Partial<DetectedEvent>): DetectedEvent =>
  ({
    id,
    saved_job_id: "sj1",
    job_listing_id: "l1",
    event_type: "interview",
    target_stage: "Interview",
    from_addr: "Vellacor <jobs@vellacor.example>",
    subject: `Subject ${id}`,
    status: "pending",
    company: "Vellacor",
    title: "Platform Engineer",
    current_stage: "Applied",
    email_date: "2026-12-06T10:00:00Z",
    created_at: "2026-12-07T09:15:00Z",
    mail_link: null,
    ...extra,
  }) as DetectedEvent;

const scan = (id: string, started: string, events: DetectedEvent[]): UpdatesGroup => ({
  key: id,
  kind: "scan",
  scan: { id, kind: "scan", started_at: started },
  job: null,
  count: events.filter((e) => !["contact", "hidden", "skipped"].includes(e.status)).length,
  events,
});

const NEWEST = scan("run3", "2026-12-07T09:14:00Z", [
  ev("w1", { event_type: "rejected", target_stage: "Rejected" }),
  ev("m1", { status: "auto_applied", match_evidence: "job_url" }),
  ev("o1", { status: "contact", event_type: "recruiter", saved_job_id: null, job_listing_id: null }),
  ev("s1", { status: "skipped", event_type: "applied", saved_job_id: null, job_listing_id: null, skip_reason: "digest" }),
]);
const OLDER = scan("run2", "2026-12-06T18:30:00Z", [
  ev("q1", {
    status: "needs_review",
    saved_job_id: null,
    company: null,
    candidates: [
      { saved_job_id: "a", title: "Frontend Developer", company: "Northfield Labs", job_listing_id: "la" },
      { saved_job_id: "b", title: "Backend Developer", company: "Northfield Labs", job_listing_id: "lb" },
    ],
  }),
]);

function page(groups: UpdatesGroup[], done: UpdatesGroup[] = []) {
  get.mockImplementation((path: string) => {
    if (path.startsWith("/v1/email/updates")) {
      const isDone = path.includes("state=done");
      const body: EmailUpdates = {
        state: isDone ? "done" : "new",
        group: path.includes("group=job") ? "job" : "scan",
        new_count: groups.reduce((n, g) => n + g.count, 0),
        groups: isDone ? done : groups,
      };
      return Promise.resolve(body);
    }
    if (path === "/v1/saved-jobs" || path.startsWith("/v1/saved-jobs"))
      return Promise.resolve([
        { id: "sj1", is_archived: false, job_listing: { id: "l1", title: "Platform Engineer", company: "Vellacor" } },
      ]);
    return Promise.resolve(null);
  });
  post.mockResolvedValue({ changed: 4, new_count: 1 });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    mutationCache: new MutationCache({ onError: () => {} }),
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <EmailUpdatesPage />
        <Toaster />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  toast.dismiss();
});

describe("New, grouped by scan", () => {
  it("shows each scan with its count, the newest open and the rest folded", async () => {
    page([NEWEST, OLDER]);
    const newest = await screen.findByRole("region", { name: /^Scan · Dec 7/ });
    expect(within(newest).getByText(/^2 updates · 2 other$/)).toBeInTheDocument();
    expect(within(newest).getByText(/Rejection · Platform Engineer at Vellacor/)).toBeInTheDocument();
    // The recruiter and the job alert fold into one line.
    expect(within(newest).getByRole("button", { name: /Other emails \(2\)/ })).toBeInTheDocument();
    expect(within(newest).queryByText(/Recruiter ·/)).not.toBeInTheDocument();
    const older = screen.getByRole("region", { name: /^Scan · Dec 6/ });
    expect(within(older).queryByText(/Which job is it/)).not.toBeInTheDocument();
    // The tab count is the badge count: the groups' counts added up.
    expect(screen.getByRole("tab", { name: "New 3" })).toBeInTheDocument();
  });

  it("clears a whole scan, and Undo puts back exactly those", async () => {
    const user = userEvent.setup();
    page([NEWEST, OLDER]);
    const newest = await screen.findByRole("region", { name: /^Scan · Dec 7/ });
    await user.click(within(newest).getByRole("button", { name: "Clear all" }));
    expect(post).toHaveBeenCalledWith("/v1/email/updates/clear", { ids: ["w1", "m1", "o1", "s1"] });
    const note = (await screen.findByText(/Cleared 4 updates/)).closest("li")!;
    await user.click(within(note).getByRole("button", { name: "Undo" }));
    expect(post).toHaveBeenLastCalledWith("/v1/email/updates/unclear", { ids: ["w1", "m1", "o1", "s1"] });
  });

  it("every row opens (the email, the job) before it's cleared", async () => {
    const user = userEvent.setup();
    page([NEWEST]);
    await user.click(await screen.findByRole("button", { name: /Rejection · Platform Engineer/ }));
    expect(screen.getByText("Subject w1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /View email/ })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Open job" })[0]).toHaveAttribute("href", "/jobs/l1");
  });

  it("keeps the actions: move the card, wrong job, undo, clear one", async () => {
    const user = userEvent.setup();
    page([NEWEST]);
    const row = (await screen.findByText(/Rejection · Platform Engineer/)).closest("li")!;
    expect(within(row).getAllByRole("button").filter((b) => b.getAttribute("aria-expanded") === null)).toHaveLength(3);
    await user.click(within(row).getByRole("button", { name: "Move to Rejected" }));
    expect(post).toHaveBeenCalledWith("/v1/email/events/w1/apply", {});
    await user.click(within(row).getByRole("button", { name: "Wrong job" }));
    expect(post).toHaveBeenCalledWith("/v1/email/events/w1/dismiss", {});
    const moved = (screen.getByText(/Moved to Interview/)).closest("li")!;
    await user.click(within(moved).getByRole("button", { name: "Undo" }));
    expect(post).toHaveBeenCalledWith("/v1/email/events/m1/undo", {});
    await user.click(within(moved).getByRole("button", { name: "Clear" }));
    expect(post).toHaveBeenCalledWith("/v1/email/updates/clear", { ids: ["m1"] });
  });

  it("a question picks its job; a looked-at email goes on a job", async () => {
    const user = userEvent.setup();
    page([OLDER, NEWEST]);
    const q = (await screen.findByText(/Which job is it/)).closest("li")!;
    await user.click(within(q).getByRole("button", { name: /Pick job/ }));
    post.mockResolvedValue(ev("q1", { status: "applied" }));
    await user.click(within(q).getByRole("button", { name: /Backend Developer/ }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/email/events/q1/resolve", expect.objectContaining({ saved_job_id: "b" })),
    );

    const newest = screen.getByRole("region", { name: /^Scan · Dec 7/ });
    await user.click(within(newest).getByRole("button", { name: /Scan · Dec 7/ }));
    await user.click(within(newest).getByRole("button", { name: /Other emails/ }));
    const looked = within(newest).getByText(/Looked at, not put on a job/).closest("li")!;
    await user.click(within(looked).getByRole("button", { name: "It's about my job" }));
    await user.selectOptions(await within(looked).findByRole("combobox"), "sj1");
    await user.click(within(looked).getByRole("button", { name: "Put it there" }));
    expect(post).toHaveBeenCalledWith("/v1/email/events/s1/keep", { saved_job_id: "sj1" });
  });
});

describe("Done and By job", () => {
  it("Done lists what was cleared, each with Move back to New", async () => {
    const user = userEvent.setup();
    page([], [scan("run1", "2026-12-05T09:02:00Z", [ev("d1", { status: "applied", target_stage: "Offer" })])]);
    expect(await screen.findByText(/all caught up/)).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Done" }));
    const row = (await screen.findByText(/You moved it to Offer/)).closest("li")!;
    await user.click(within(row).getByRole("button", { name: "Move back to New" }));
    expect(post).toHaveBeenCalledWith("/v1/email/updates/unclear", { ids: ["d1"] });
    expect(within(row).getByRole("button", { name: "Undo move" })).toBeInTheDocument();
  });

  it("Undo move on a hand-linked one in Done is Wrong job (unlink), not dismiss", async () => {
    const user = userEvent.setup();
    page([], [scan("run1", "2026-12-05T09:02:00Z", [ev("d2", { status: "applied", match_evidence: "user_link" })])]);
    await user.click(await screen.findByRole("tab", { name: "Done" }));
    const row = (await screen.findByText(/You moved it to Interview/)).closest("li")!;
    await user.click(within(row).getByRole("button", { name: "Undo move" }));
    expect(post).toHaveBeenCalledWith("/v1/email/events/d2/unlink", {});
    expect(post).not.toHaveBeenCalledWith("/v1/email/events/d2/undo", {});
  });

  it("loads 200 at a time: Show more adds the next page into the same groups", async () => {
    const user = userEvent.setup();
    get.mockImplementation((path: string) => {
      if (!path.startsWith("/v1/email/updates")) return Promise.resolve(null);
      const second = path.includes("offset=200");
      const g = scan("run3", "2026-12-07T09:14:00Z", [ev(second ? "b1" : "a1", {})]);
      return Promise.resolve({
        state: "new",
        group: "scan",
        new_count: 2,
        groups: [g],
        has_more: !second,
        next_offset: second ? null : 200,
      });
    });
    post.mockResolvedValue({ changed: 2, new_count: 0 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <EmailUpdatesPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole("button", { name: "Show more" }));
    const group = await screen.findByRole("region", { name: /^Scan · Dec 7/ });
    await waitFor(() => expect(within(group).getByText(/^2 updates$/)).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    await user.click(within(group).getByRole("button", { name: "Clear all" }));
    expect(post).toHaveBeenCalledWith("/v1/email/updates/clear", { ids: ["a1", "b1"] });
  });

  it("By job asks for the job grouping and clears by job", async () => {
    const user = userEvent.setup();
    const byJob: UpdatesGroup = {
      key: "sj1",
      kind: "job",
      scan: null,
      job: { saved_job_id: "sj1", job_listing_id: "l1", company: "Vellacor", title: "Platform Engineer" },
      count: 1,
      events: [ev("w1", {})],
    };
    get.mockImplementation(() => Promise.resolve(null));
    page([byJob]);
    await user.click(await screen.findByRole("button", { name: "By job" }));
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/email/updates?state=new&group=job"));
    const g = await screen.findByRole("region", { name: "Platform Engineer at Vellacor" });
    await user.click(within(g).getByRole("button", { name: "Clear all" }));
    expect(post).toHaveBeenCalledWith("/v1/email/updates/clear", { ids: ["w1"] });
  });
});
