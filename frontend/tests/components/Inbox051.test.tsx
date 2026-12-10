/** The Inbox (spec 051 US2, 061 US8, 062): Needs you first, then every email
 * check under its date and time; one sentence per update with one main and one quiet
 * action; a toast with Undo and Show me after acting; "Wrong?" (068); "All caught up" when nothing
 * needs you. Every company, job and email here is invented. */
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const sendOnExit = vi.fn();
const toastError = vi.fn();
type ToastOpts = {
  onAutoClose?: () => void;
  onDismiss?: () => void;
  action?: { label: string; onClick: () => void };
  cancel?: { label: string; onClick: () => void };
};
const toastSuccess = vi.fn<(text: string, opts?: ToastOpts) => void>();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  sendOnExit: (...args: unknown[]) => sendOnExit(...args),
  API_BASE: "http://localhost:8000",
}));
vi.mock("sonner", async (orig) => {
  const real = await orig<typeof import("sonner")>();
  return {
    ...real,
    toast: Object.assign(real.toast, {
      error: (...a: unknown[]) => toastError(...a),
      success: (text: string, opts?: ToastOpts) => toastSuccess(text, opts),
    }),
  };
});

import EmailUpdatesPage from "@/routes/EmailUpdatesPage";
import type { DetectedEvent } from "@/hooks/useEmailAccount";
import { ApiError } from "@/lib/api";

/** The toast said exactly `text`: its options. */
const toastOf = (text: string): ToastOpts => {
  const call = toastSuccess.mock.calls.find((c) => c[0] === text);
  if (!call) throw new Error(`No toast "${text}". Toasts: ${toastSuccess.mock.calls.map((c) => c[0]).join(" | ")}`);
  return call[1] ?? {};
};
const IGNORED = "Ignored. Frontend Developer stays in Applied. It's in Inbox › All updates › Done.";

const at = (day: number, h = 9, m = 14) => new Date(2026, 11, day, h, m).toISOString();
const NOW = new Date(2026, 11, 7, 15, 0);

const ev = (id: string, extra: Partial<DetectedEvent>): DetectedEvent =>
  ({
    id,
    saved_job_id: "sj1",
    job_listing_id: "l1",
    event_type: "interview",
    target_stage: "Interview",
    from_addr: "Northwind Labs <jobs@northwind.example>",
    subject: `Subject ${id}`,
    status: "pending",
    company: "Northwind Labs",
    title: "Frontend Developer",
    current_stage: "Applied",
    email_date: at(7, 8, 2),
    created_at: at(7, 9, 20),
    mail_link: null,
    ...extra,
  }) as DetectedEvent;

const WAITING = ev("w1", {});
const QUESTION = ev("q1", {
  status: "needs_review",
  saved_job_id: null,
  job_listing_id: null,
  company: null,
  title: null,
  from_addr: "Talent team at Orion Group <talent@orion.example>",
  email_date: at(6, 16, 0),
  candidates: [
    { company: "Orion Group", title: "Data Analyst", job_listing_id: "l9", saved_job_id: "sj9" },
  ],
});
const MOVED_1 = ev("m1", { status: "auto_applied", company: "Summit County", title: "Clerk" });
const MOVED_2 = ev("m2", { status: "auto_applied", company: "Bluefin", title: "Support Lead", target_stage: "Applied" });
const RECRUITER = ev("r1", { status: "contact", event_type: "recruiter", saved_job_id: null, job_listing_id: null });

const ACCOUNT = {
  id: "a1",
  email_address: "casey@example.com",
  provider: "yahoo",
  status: "connected",
  last_error: null,
  last_scan_at: at(7, 9, 14),
};

const RUN = {
  id: "run1",
  kind: "scan",
  state: "done",
  started_at: at(7, 9, 12),
  heartbeat_at: null,
  finished_at: at(7, 9, 14),
  passes: 1,
  read_count: 120,
  found: 5,
  moved: 2,
  stop_reason: null,
  error_text: null,
  window_days: null,
  paused: false,
  wait_until: null,
};
const QUIET_RUN = { ...RUN, id: "run0", started_at: at(6, 18, 0), finished_at: at(6, 18, 1), found: 0, moved: 0, read_count: 40 };

function renderInbox(events: DetectedEvent[], runs: unknown[] = [], scan: unknown = null) {
  get.mockImplementation((path: string) => {
    if (path === "/v1/email/account") return Promise.resolve(ACCOUNT);
    if (path.startsWith("/v1/email/scan-runs?")) return Promise.resolve(runs);
    if (path === "/v1/pipeline-stages/")
      return Promise.resolve(
        ["Interested", "Applied", "Interview", "Offer"].map((name, i) => ({
          id: `st${i}`,
          name,
          color: null,
          sort_order: i,
          is_default: true,
        })),
      );
    if (path === "/v1/email/providers") return Promise.resolve([]);
    if (path.startsWith("/v1/email/updates"))
      return Promise.resolve({
        state: "new",
        group: "scan",
        new_count: events.length,
        groups: [
          scan
            ? { key: "s:scan", kind: "scan", scan, job: null, count: events.length, events }
            : { key: "earlier", kind: "earlier", scan: null, job: null, count: events.length, events },
        ],
        months: [],
      });
    return Promise.resolve(null);
  });
  post.mockImplementation((path: string) =>
    Promise.resolve(path.includes("/updates/") ? { changed: 2, new_count: 0 } : { ...WAITING, target_stage: "Interview" }),
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    mutationCache: new MutationCache({ onError: () => {} }),
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/email-updates"]}>
        <EmailUpdatesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  get.mockReset();
  post.mockReset();
  sendOnExit.mockReset();
  toastError.mockReset();
  toastSuccess.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("Inbox (051 US2)", () => {
  it("names the email and when it was checked, with one Check now", async () => {
    const user = userEvent.setup();
    renderInbox([WAITING]);
    expect(await screen.findByText(/^Yahoo · last checked Today, 9:14/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Inbox" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Check now/ })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "More ways to check" }));
    expect(await screen.findByText("Look back 30 days")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Email settings/ })).toHaveAttribute("href", "/me/email");
  });

  it("puts Needs you first, then every check under its date and time with what it moved", async () => {
    const user = userEvent.setup();
    const inRun = (e: DetectedEvent) => ({ ...e, scan_run_id: "run1", previous_stage: "Applied" });
    renderInbox([MOVED_1, RECRUITER, WAITING, MOVED_2, QUESTION].map(inRun), [RUN, QUIET_RUN]);
    const needs = await screen.findByRole("list", { name: "Needs you" });
    expect(screen.getByRole("heading", { name: "Needs you · 2" })).toBeInTheDocument();
    // The question comes first, then the update waiting for a tap.
    const rows = within(needs).getAllByRole("listitem", { name: /,|Group/ });
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Orion Group",
      "Northwind Labs, Frontend Developer",
    ]);
    // Each Needs you card says when its email came.
    expect(rows[1]).toHaveTextContent(/Email came Today, 8:02/);

    // The checks, newest first, each under its date and time.
    const today = await screen.findByRole("region", { name: /Email check, Today, 9:14/ });
    const yesterday = screen.getByRole("region", { name: /Email check, Yesterday, 6:01/ });
    expect(needs.compareDocumentPosition(today) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(today.compareDocumentPosition(yesterday) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(today).toHaveTextContent("Read 120 emails · 5 about your jobs · moved 2 jobs by itself");
    // The newest is open: where each job went, and what you can change.
    expect(today).toHaveTextContent("Summit County · Clerk");
    expect(within(today).getAllByText(/Moved by itself: Applied → Interview/)).toHaveLength(1);
    expect(within(today).getAllByRole("button", { name: "Undo move" })).toHaveLength(2);
    expect(within(today).getAllByRole("button", { name: /Move to…/ }).length).toBeGreaterThanOrEqual(2);
    // The recruiter changed nothing: folded under other emails.
    expect(within(today).queryByText(/A recruiter/)).not.toBeInTheDocument();
    await user.click(within(today).getByRole("button", { name: /1 other email · no job changed/ }));
    expect(within(today).getByText(/A recruiter · not on any of your jobs/)).toBeInTheDocument();
    // A check that found nothing still shows it ran.
    expect(yesterday).toHaveTextContent("Read 40 emails · nothing new about your jobs");
  });

  it("each Needs you card says which check found it, by day and time", async () => {
    renderInbox([{ ...WAITING, scan_run_id: "run1" }], [RUN], RUN);
    const row = await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" });
    expect(row).toHaveTextContent(/Found by the check on Today, 9:14/);
  });

  it("a wrongly read email is ignored with Wrong?, without moving the job", async () => {
    const user = userEvent.setup();
    renderInbox([WAITING]);
    const row = await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" });
    await user.click(within(row).getByRole("button", { name: "Wrong?" }));
    const ignore = await screen.findByRole("button", { name: /^Ignore it/ });
    // What it does, before it is pressed.
    expect(ignore).toHaveTextContent("No job moves.");
    expect(ignore).toHaveTextContent("It goes to Inbox › All updates › Done.");
    await user.click(ignore);
    act(() => toastOf(IGNORED).onAutoClose?.());
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/w1/dismiss", {}));
    expect(post).not.toHaveBeenCalledWith("/v1/email/events/w1/apply", {});
  });

  it("an unfinished application reads as needing more from you, not a rejection", async () => {
    renderInbox([{ ...WAITING, status: "noted", event_type: "action", target_stage: null, current_stage: "Applied" }]);
    const row = await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" });
    expect(row).toHaveTextContent("They need more from you: your application isn't finished.");
    expect(row).not.toHaveTextContent(/Reject/);
  });

  it("never says a check found nothing when its emails are just too old for the page", async () => {
    renderInbox([], [RUN]);
    const today = await screen.findByRole("region", { name: /Email check, Today, 9:14/ });
    expect(today).toHaveTextContent("Read 120 emails · 5 about your jobs");
    expect(today).toHaveTextContent("too old for this page");
    expect(within(today).getByRole("link", { name: "See them in All updates" })).toHaveAttribute(
      "href",
      "/email-updates?view=all",
    );
    expect(today).not.toHaveTextContent("No job moved");
  });

  it("an email on the wrong job goes on the right one with Wrong?, saying what happens (064, 068)", async () => {
    const user = userEvent.setup();
    const onJob = { ...RECRUITER, saved_job_id: "sj1", current_stage: "Interview", scan_run_id: "run1" };
    renderInbox([onJob as DetectedEvent], [RUN]);
    const inner = get.getMockImplementation()!;
    get.mockImplementation((path: string) =>
      path.startsWith("/v1/saved-jobs")
        ? Promise.resolve([
            {
              id: "sj1",
              job_listing_id: "l1",
              pipeline_stage_id: "st2",
              is_archived: false,
              job_listing: { title: "Frontend Developer", company: "Northwind Labs" },
            },
            {
              id: "sj2",
              job_listing_id: "l2",
              pipeline_stage_id: "st1",
              is_archived: false,
              job_listing: { title: "Support Lead", company: "Bluefin" },
            },
          ])
        : inner(path),
    );
    const today = await screen.findByRole("region", { name: /Email check, Today, 9:14/ });
    await user.click(within(today).getByRole("button", { name: /other email/ }));
    expect(today).toHaveTextContent("on your Frontend Developer job, still in Interview");
    await user.click(within(today).getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /different job/ }));
    const jobs = await screen.findByRole("list", { name: "Your jobs" });
    // Not the job it's on now.
    expect(within(jobs).queryByText("Frontend Developer")).toBeNull();
    await user.click(within(jobs).getByRole("button", { name: /Support Lead/ }));
    expect(screen.getByText("It goes on Support Lead at Bluefin. Its stage doesn't change.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Put it there" }));
    const t = toastOf("Put on Support Lead at Bluefin, now in Applied.");
    expect(t.cancel?.label).toBe("Show me →");
    expect(post).not.toHaveBeenCalledWith("/v1/email/events/r1/put-on", expect.anything());
    act(() => t.onAutoClose?.());
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/email/events/r1/put-on", { saved_job_id: "sj2" }),
    );
  });

  it("Move to… puts the job in any stage, and Undo move puts it back", async () => {
    const user = userEvent.setup();
    renderInbox([{ ...MOVED_1, scan_run_id: "run1", previous_stage: "Applied", current_stage: "Interview" }], [RUN]);
    const today = await screen.findByRole("region", { name: /Email check, Today, 9:14/ });
    await user.click(within(today).getByRole("button", { name: /In Interview · Move to…/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Offer" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/pipeline-stages/move", { saved_job_id: "sj1", stage_id: "st3" }),
    );
    await user.click(within(today).getByRole("button", { name: "Undo move" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/m1/undo", {}));
  });

  it("reads each update as one sentence with one main and one quiet action, never 'card'", async () => {
    renderInbox([WAITING]);
    const row = await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" });
    expect(row).toHaveTextContent("They want to schedule an interview. Move this job to Interview?");
    expect(within(row).getByRole("button", { name: "Move to Interview" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Wrong?" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Show email" })).toBeInTheDocument();
    // One way to say it's wrong, not several.
    expect(within(row).queryByRole("button", { name: /Not this job|None of these|Not right|Wrong job/ })).toBeNull();
    expect(row.textContent).not.toMatch(/card|board|tracker/i);
  });

  it("says what happened in a toast with Undo and Show me, and Undo puts it back", async () => {
    const user = userEvent.setup();
    renderInbox([WAITING]);
    const row = await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" });
    await user.click(within(row).getByRole("button", { name: "Move to Interview" }));
    expect(post).toHaveBeenCalledWith("/v1/email/events/w1/apply", {});
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const t = toastOf("Moved Frontend Developer to Interview.");
    expect(t.cancel?.label).toBe("Show me →");
    act(() => t.action?.onClick());
    await waitFor(() => expect(post).toHaveBeenLastCalledWith("/v1/email/events/w1/undo", {}));
  });

  it("Wrong? › Ignore waits for the toast: Undo sends nothing; closing it sends it once", async () => {
    const user = userEvent.setup();
    renderInbox([WAITING]);
    let row = await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" });
    await user.click(within(row).getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /^Ignore it/ }));
    await waitFor(() =>
      expect(screen.queryByRole("listitem", { name: "Northwind Labs, Frontend Developer" })).not.toBeInTheDocument(),
    );
    const first = toastOf(IGNORED);
    act(() => {
      first.action?.onClick();
      first.onDismiss?.();
    });
    expect(post).not.toHaveBeenCalled();

    row = await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" });
    toastSuccess.mockReset();
    await user.click(within(row).getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /^Ignore it/ }));
    const again = toastOf(IGNORED);
    act(() => {
      again.onAutoClose?.();
      again.onDismiss?.();
    });
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/w1/dismiss", {}));
    expect(post.mock.calls.filter((c) => c[0] === "/v1/email/events/w1/dismiss")).toHaveLength(1);
  });

  it("says the server's words when ignoring fails, and the row comes back", async () => {
    const user = userEvent.setup();
    renderInbox([WAITING]);
    post.mockRejectedValue(new ApiError("Event already applied; undo it instead"));
    const row = await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" });
    await user.click(within(row).getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /^Ignore it/ }));
    act(() => toastOf(IGNORED).onAutoClose?.());
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Event already applied; undo it instead"));
    expect(await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" })).toBeInTheDocument();
  });

  it("answers a question with its likely job", async () => {
    const user = userEvent.setup();
    renderInbox([QUESTION]);
    const row = await screen.findByRole("listitem", { name: "Orion Group" });
    expect(row).toHaveTextContent("Which job is it?");
    await user.click(within(row).getByRole("button", { name: "Data Analyst · Orion Group" }));
    expect(post).toHaveBeenCalledWith("/v1/email/events/q1/resolve", expect.objectContaining({ saved_job_id: "sj9" }));
  });

  it("says All caught up with the last check when nothing needs you", async () => {
    renderInbox([MOVED_1]);
    expect(await screen.findByText(/All caught up/)).toHaveTextContent(/All caught up · last checked Today, 9:14/);
    // What moved by itself is still shown, under its check.
    expect(await screen.findByText(/Moved by itself/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Needs you/ })).not.toBeInTheDocument();
  });

  it("keeps every update by date one tap away", async () => {
    const user = userEvent.setup();
    renderInbox([WAITING]);
    await user.click(await screen.findByRole("button", { name: /All updates by date/ }));
    expect(await screen.findByRole("tablist", { name: "Inbox updates" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Back to Inbox/ }));
    expect(await screen.findByRole("list", { name: "Needs you" })).toBeInTheDocument();
  });
});
