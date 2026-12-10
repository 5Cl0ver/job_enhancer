/** Inbox › All updates in time order: day and month headings, sort and
 * filter, Clear per heading, New / Done, By job (spec 058 E2, kept under the
 * 051 Inbox at ?view=all). Every company, job and email here is invented. */
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

// Local times, so "Today" / "Yesterday" don't depend on the machine's zone.
const at = (month: number, day: number, h = 9, m = 14) => new Date(2026, month, day, h, m).toISOString();
const NOW = new Date(2026, 11, 7, 15, 0);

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
    email_date: at(11, 7),
    created_at: at(11, 7, 9, 20),
    mail_link: null,
    ...extra,
  }) as DetectedEvent;

const RUN = { id: "run3", kind: "scan" as const, started_at: at(11, 7, 9, 20) };
const group = (key: string, events: DetectedEvent[], scan: UpdatesGroup["scan"] = null): UpdatesGroup => ({
  key,
  kind: scan ? "scan" : "earlier",
  scan,
  job: null,
  count: events.length,
  events,
});

const TODAY_REJ = ev("t1", { event_type: "rejected", target_stage: "Rejected", scan_run_id: "run3" });
const TODAY_INT = ev("t2", { email_date: at(11, 7, 8, 5), scan_run_id: "run3" });
const YESTERDAY = ev("y1", { event_type: "offer", target_stage: "Offer", email_date: at(11, 6, 17, 0) });
const NOV = ev("n1", { event_type: "applied", target_stage: "Applied", email_date: at(10, 12), created_at: at(11, 1) });
const OCT = ev("o1", { email_date: at(9, 3), created_at: at(9, 4) });
const RECRUITER = ev("r1", { status: "contact", event_type: "recruiter", saved_job_id: null, job_listing_id: null });
const ALERT = ev("s1", {
  status: "skipped",
  event_type: "applied",
  saved_job_id: null,
  job_listing_id: null,
  skip_reason: "digest",
  email_date: at(11, 5),
});

const ACCOUNT = {
  id: "a1",
  email_address: "casey@example.com",
  provider: "yahoo",
  status: "connected",
  last_error: null,
  last_scan_at: at(11, 7, 9, 22),
};

function page(newGroups: UpdatesGroup[], done: UpdatesGroup[] = []) {
  get.mockImplementation((path: string) => {
    if (path.startsWith("/v1/email/updates")) {
      const isDone = path.includes("state=done");
      const groups = isDone ? done : newGroups;
      const body: EmailUpdates = {
        state: isDone ? "done" : "new",
        group: path.includes("group=job") ? "job" : "scan",
        new_count: newGroups.reduce((n, g) => n + g.count, 0),
        groups,
        months: ["2026-12", "2026-11", "2026-10"],
      };
      return Promise.resolve(body);
    }
    if (path === "/v1/email/scan-runs/latest")
      return Promise.resolve({ ...RUN, state: "done", finished_at: at(11, 7, 9, 22), read_count: 9, found: 2, moved: 0 });
    if (path === "/v1/email/account") return Promise.resolve(ACCOUNT);
    if (path === "/v1/email/providers") return Promise.resolve([]);
    if (path.startsWith("/v1/saved-jobs"))
      return Promise.resolve([
        { id: "sj1", is_archived: false, job_listing: { id: "l1", title: "Platform Engineer", company: "Vellacor" } },
      ]);
    return Promise.resolve(null);
  });
  post.mockResolvedValue({ changed: 2, new_count: 1 });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    mutationCache: new MutationCache({ onError: () => {} }),
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/email-updates?view=all"]}>
        <EmailUpdatesPage />
        <Toaster />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const ALL = [group("run3", [TODAY_REJ, TODAY_INT, RECRUITER], RUN), group("earlier", [OCT, YESTERDAY, NOV, ALERT])];
const headings = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const titles = () =>
  screen
    .getAllByRole("button", { expanded: false })
    .map((b) => b.textContent ?? "")
    .filter((t) => / · /.test(t) && !/Other emails|Last check/.test(t));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  get.mockReset();
  post.mockReset();
  toast.dismiss();
  localStorage.clear();
});
afterEach(() => vi.useRealTimers());

describe("one list in time order", () => {
  it("newest first under Today, Yesterday and month headings, never mixed", async () => {
    page(ALL);
    await screen.findByRole("heading", { name: "Today" });
    expect(headings()).toEqual(["Today", "Yesterday", "November 2026", "October 2026"]);
    const t = titles();
    expect(t[0]).toMatch(/^Rejection · Platform Engineer at Vellacor/);
    expect(t[0]).toMatch(/9:14/);
    expect(t[1]).toMatch(/^Interview .*8:05/);
    expect(t.at(-1)).toMatch(/Oct 3/);
    // Recruiters and job alerts sit apart, at the bottom.
    expect(screen.getByRole("button", { name: /Other emails \(2\)/ })).toBeInTheDocument();
    expect(screen.queryByText(/^Recruiter ·/)).not.toBeInTheDocument();
  });

  it("oldest first, by the date the app found it, and remembers the choice", async () => {
    const user = userEvent.setup();
    page(ALL);
    await screen.findByRole("heading", { name: "Today" });
    await user.selectOptions(screen.getByLabelText("Sort"), "oldest");
    await waitFor(() => expect(headings()[0]).toBe("October 2026"));
    expect(headings()).toEqual(["October 2026", "November 2026", "Yesterday", "Today"]);
    expect(get).toHaveBeenCalledWith(expect.stringContaining("sort=oldest&by=email"));
    // By found date the November email (found Dec 1) moves to that day.
    await user.selectOptions(screen.getByLabelText("Date"), "found");
    await waitFor(() => expect(headings()).toContain("Tue, Dec 1"));
    expect(JSON.parse(localStorage.getItem("email-updates-view")!)).toEqual({
      sort: "oldest",
      by: "found",
      type: "all",
    });
  });

  it("type chips filter the list", async () => {
    const user = userEvent.setup();
    page(ALL);
    await screen.findByRole("heading", { name: "Today" });
    await user.click(screen.getByRole("button", { name: "Interview" }));
    expect(titles().every((x) => x.startsWith("Interview ·"))).toBe(true);
    expect(titles()).toHaveLength(2);
  });

  it("the last check line filters to what it found; those rows carry a dot", async () => {
    const user = userEvent.setup();
    page(ALL);
    const line = await screen.findByRole("button", { name: /Last check .* found 2 new emails/ });
    expect(screen.getAllByRole("img", { name: "Found by the last check" })).toHaveLength(2);
    await user.click(line);
    expect(headings()).toEqual(["Today"]);
  });

  it("Clear today clears exactly that day's rows; Undo restores them", async () => {
    const user = userEvent.setup();
    page(ALL);
    const today = await screen.findByRole("region", { name: "Today" });
    await user.click(within(today).getByRole("button", { name: "Clear today" }));
    expect(post).toHaveBeenCalledWith("/v1/email/updates/clear", { ids: ["t1", "t2"] });
    const note = (await screen.findByText(/Cleared 2 updates/)).closest("li")!;
    await user.click(within(note).getByRole("button", { name: "Undo" }));
    expect(post).toHaveBeenLastCalledWith("/v1/email/updates/unclear", { ids: ["t1", "t2"] });
  });

  it("an opened row says when the email came and when the app found it", async () => {
    const user = userEvent.setup();
    page(ALL);
    await user.click(await screen.findByRole("button", { name: /Rejection · Platform Engineer/ }));
    expect(screen.getByText(/Email came: Dec 7, 9:14 AM · Found by the app: Dec 7, 9:20 AM \(Check email at 9:20 AM\)/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /View email/ })).toBeInTheDocument();
  });

  it("keeps the actions: move the job, Wrong?; Other has Put it there", async () => {
    const user = userEvent.setup();
    page(ALL);
    const row = (await screen.findByText(/^Rejection · Platform Engineer/)).closest("li")!;
    await user.click(within(row).getByRole("button", { name: "Move to Rejected" }));
    expect(post).toHaveBeenCalledWith("/v1/email/events/t1/apply", {});
    // Wrong? says what each choice does, and sends nothing until the toast goes (068).
    await user.click(within(row).getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /^Ignore it/ }));
    expect(post).not.toHaveBeenCalledWith("/v1/email/events/t1/dismiss", {});
    await user.click(await screen.findByRole("button", { name: "Show me →" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/t1/dismiss", {}));
    // It still waits for you: no Clear that would park it (066).
    expect(within(row).queryByRole("button", { name: "Clear" })).toBeNull();

    await user.click(screen.getByRole("button", { name: /Other emails/ }));
    const looked = screen.getByText(/Looked at, not put on a job/).closest("li")!;
    await user.click(within(looked).getByRole("button", { name: "It's about my job" }));
    await user.selectOptions(await within(looked).findByRole("combobox"), "sj1");
    await user.click(within(looked).getByRole("button", { name: "Put it there" }));
    expect(post).toHaveBeenCalledWith("/v1/email/events/s1/keep", { saved_job_id: "sj1" });
  });
});

describe("Done and By job", () => {
  it("Done says what happened, never Waiting, with Move back to New", async () => {
    const user = userEvent.setup();
    page([], [group("earlier", [ev("d1", { status: "applied", target_stage: "Offer" }), ev("d2", { status: "pending" })])]);
    expect(await screen.findByText(/all caught up/)).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Done" }));
    const row = (await screen.findByText(/Moved to Offer/)).closest("li")!;
    expect(screen.queryByText(/Waiting/)).not.toBeInTheDocument();
    expect(screen.getByText(/You cleared it/)).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Move back to New" }));
    expect(post).toHaveBeenCalledWith("/v1/email/updates/unclear", { ids: ["d1"] });
  });

  it("Undo move on a hand-linked one in Done is Wrong job (unlink)", async () => {
    const user = userEvent.setup();
    page([], [group("earlier", [ev("d2", { status: "applied", match_evidence: "user_link" })])]);
    await user.click(await screen.findByRole("tab", { name: "Done" }));
    const row = (await screen.findByText(/Moved to Interview/)).closest("li")!;
    await user.click(within(row).getByRole("button", { name: "Undo move" }));
    expect(post).toHaveBeenCalledWith("/v1/email/events/d2/unlink", {});
  });

  it("By job shows the job groups and clears what's shown", async () => {
    const user = userEvent.setup();
    const byJob: UpdatesGroup = {
      key: "sj1",
      kind: "job",
      scan: null,
      job: { saved_job_id: "sj1", job_listing_id: "l1", company: "Vellacor", title: "Platform Engineer" },
      count: 1,
      events: [ev("w1", {})],
    };
    page([byJob]);
    await user.click(await screen.findByRole("button", { name: "By job" }));
    await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringContaining("group=job")));
    const g = await screen.findByRole("region", { name: /Platform Engineer at Vellacor/ });
    await user.click(within(g).getByRole("button", { name: "Clear all" }));
    expect(post).toHaveBeenCalledWith("/v1/email/updates/clear", { ids: ["w1"] });
  });

  it("Show more adds the next page into the same list", async () => {
    const user = userEvent.setup();
    get.mockImplementation((path: string) => {
      if (!path.startsWith("/v1/email/updates")) return Promise.resolve(null);
      const second = path.includes("offset=200");
      return Promise.resolve({
        state: "new",
        group: "scan",
        new_count: 2,
        groups: [group("earlier", [second ? NOV : TODAY_REJ])],
        has_more: !second,
        next_offset: second ? null : 200,
        months: [],
      });
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/email-updates?view=all"]}>
          <EmailUpdatesPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("heading", { name: "November 2026" });
    expect(headings()).toEqual(["Today", "November 2026"]);
  });
});
