/** The Inbox (spec 051 US2, 061 US8): Needs you first, then Done for you and
 * Other emails folded; one sentence per update with one main and one quiet
 * action; a result line with Undo after acting; "All caught up" when nothing
 * needs you. Every company, job and email here is invented. */
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const sendOnExit = vi.fn();
const toastError = vi.fn();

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
  return { ...real, toast: Object.assign(real.toast, { error: (...a: unknown[]) => toastError(...a) }) };
});

import EmailUpdatesPage from "@/routes/EmailUpdatesPage";
import type { DetectedEvent } from "@/hooks/useEmailAccount";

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

function renderInbox(events: DetectedEvent[]) {
  get.mockImplementation((path: string) => {
    if (path === "/v1/email/account") return Promise.resolve(ACCOUNT);
    if (path === "/v1/email/providers") return Promise.resolve([]);
    if (path.startsWith("/v1/email/updates"))
      return Promise.resolve({
        state: "new",
        group: "scan",
        new_count: events.length,
        groups: [{ key: "earlier", kind: "earlier", scan: null, job: null, count: events.length, events }],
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
});
afterEach(() => vi.useRealTimers());

describe("Inbox (051 US2)", () => {
  it("names the email and when it was checked, with one Check now", async () => {
    const user = userEvent.setup();
    renderInbox([WAITING]);
    expect(await screen.findByText("Yahoo · checked 9:14 AM")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Inbox" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Check now/ })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "More ways to check" }));
    expect(await screen.findByText("Look back 30 days")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Email settings/ })).toHaveAttribute("href", "/me/email");
  });

  it("puts Needs you first, then Done for you and Other emails folded with counts", async () => {
    const user = userEvent.setup();
    renderInbox([MOVED_1, RECRUITER, WAITING, MOVED_2, QUESTION]);
    const needs = await screen.findByRole("list", { name: "Needs you" });
    expect(screen.getByRole("heading", { name: "Needs you · 2" })).toBeInTheDocument();
    // The question comes first, then the update waiting for a tap.
    const rows = within(needs).getAllByRole("listitem", { name: /,|Group/ });
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Orion Group",
      "Northwind Labs, Frontend Developer",
    ]);
    const done = screen.getByRole("button", { name: /Done for you \(2\)/ });
    const other = screen.getByRole("button", { name: /Other emails \(1\)/ });
    expect(done).toHaveAttribute("aria-expanded", "false");
    expect(other).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Summit County")).not.toBeInTheDocument();
    // The order on the page: Needs you, then Done for you, then Other emails.
    expect(needs.compareDocumentPosition(done) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(done.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(done);
    const region = screen.getByRole("region", { name: "Done for you" });
    expect(within(region).getByText("Summit County")).toBeInTheDocument();
    expect(within(region).getByText("Moved this job to Interview for you.")).toBeInTheDocument();
    expect(within(region).getAllByRole("button", { name: "Undo" })).toHaveLength(2);
  });

  it("reads each update as one sentence with one main and one quiet action, never 'card'", async () => {
    renderInbox([WAITING]);
    const row = await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" });
    expect(row).toHaveTextContent("They want to schedule an interview. Move this job to Interview?");
    expect(within(row).getByRole("button", { name: "Move to Interview" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Not this job" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Show email" })).toBeInTheDocument();
    expect(row.textContent).not.toMatch(/card|board|tracker/i);
  });

  it("folds the row into 'Moved … · Undo' after acting, and Undo puts it back", async () => {
    const user = userEvent.setup();
    renderInbox([WAITING]);
    const row = await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" });
    await user.click(within(row).getByRole("button", { name: "Move to Interview" }));
    expect(post).toHaveBeenCalledWith("/v1/email/events/w1/apply", {});
    const done = await screen.findByRole("list", { name: "Just done" });
    expect(within(done).getByText("Moved Frontend Developer to Interview")).toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Northwind Labs, Frontend Developer" })).not.toBeInTheDocument();
    await user.click(within(done).getByRole("button", { name: "Undo" }));
    expect(post).toHaveBeenLastCalledWith("/v1/email/events/w1/undo", {});
    await waitFor(() => expect(screen.queryByRole("list", { name: "Just done" })).not.toBeInTheDocument());
  });

  it("Not this job waits for Undo: undone, nothing is sent; leaving sends it", async () => {
    const user = userEvent.setup();
    const { unmount } = renderInbox([WAITING]);
    let row = await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" });
    await user.click(within(row).getByRole("button", { name: "Not this job" }));
    const done = await screen.findByRole("list", { name: "Just done" });
    await user.click(within(done).getByRole("button", { name: "Undo" }));
    expect(post).not.toHaveBeenCalled();

    row = await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" });
    await user.click(within(row).getByRole("button", { name: "Not this job" }));
    unmount();
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/w1/dismiss", {}));
  });

  it("a tab closed inside the Undo time still sets it aside (keepalive), once", async () => {
    const user = userEvent.setup();
    const { unmount } = renderInbox([WAITING]);
    const row = await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" });
    await user.click(within(row).getByRole("button", { name: "Not this job" }));
    await screen.findByRole("list", { name: "Just done" });
    await waitFor(() => {
      window.dispatchEvent(new Event("pagehide"));
      expect(sendOnExit).toHaveBeenCalledWith("/v1/email/events/w1/dismiss", "POST", "token");
    });
    unmount();
    expect(sendOnExit).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalledWith("/v1/email/events/w1/dismiss", {});
  });

  it("says so when setting it aside fails", async () => {
    const user = userEvent.setup();
    const { unmount } = renderInbox([WAITING]);
    post.mockRejectedValue(new Error("down"));
    const row = await screen.findByRole("listitem", { name: "Northwind Labs, Frontend Developer" });
    await user.click(within(row).getByRole("button", { name: "Not this job" }));
    unmount();
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Couldn't set it aside. Try again."));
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
    expect(await screen.findByText(/All caught up/)).toHaveTextContent("All caught up · checked 9:14 AM");
    expect(screen.getByRole("button", { name: /Done for you \(1\)/ })).toBeInTheDocument();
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
