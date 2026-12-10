/**
 * 068: one "Wrong?" button. Ignore hides the email at once from every list,
 * says exactly what happened and where in one toast, and sends nothing until
 * the toast closes without Undo. Undo brings it back and sends nothing. The
 * toasts sit bottom-right on a computer. Invented companies and jobs only.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

type ToastOpts = {
  duration?: number;
  onAutoClose?: () => void;
  onDismiss?: () => void;
  action?: { label: string; onClick: () => void };
  cancel?: { label: string; onClick: () => void };
};
const { get, post, sendOnExit, toasts } = vi.hoisted(() => ({
  sendOnExit: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
  toasts: [] as { text: string; opts?: ToastOpts }[],
}));

vi.mock("sonner", async (orig) => {
  const real = await orig<typeof import("sonner")>();
  const push = (text: string, opts?: ToastOpts) => toasts.push({ text, opts });
  return { ...real, toast: Object.assign(push, { success: push, error: push, loading: push, dismiss: vi.fn() }) };
});

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  sendOnExit: (...a: unknown[]) => sendOnExit(...a),
  API_BASE: "http://localhost:8000",
}));

import EmailUpdatesPage from "@/routes/EmailUpdatesPage";
import type { DetectedEvent } from "@/hooks/useEmailAccount";

const RUN = {
  id: "run1",
  kind: "scan",
  state: "done",
  started_at: new Date().toISOString(),
  finished_at: new Date().toISOString(),
  heartbeat_at: null,
  passes: 1,
  read_count: 30,
  found: 1,
  moved: 0,
  stop_reason: null,
  error_text: null,
  window_days: null,
  paused: false,
  wait_until: null,
};

const WAITING = {
  id: "w1",
  saved_job_id: "sj1",
  job_listing_id: "l1",
  event_type: "interview",
  target_stage: "Interview",
  status: "pending",
  company: "Northwind Labs",
  title: "Platform Engineer",
  current_stage: "Applied",
  from_addr: "Northwind Labs <jobs@northwind.example>",
  subject: "Next steps",
  mail_link: null,
  scan_run_id: "run1",
  email_date: new Date().toISOString(),
  created_at: new Date().toISOString(),
} as DetectedEvent;

const SAID = "Ignored. Platform Engineer stays in Applied. It's in Inbox › All updates › Done.";

function Where() {
  const at = useLocation();
  return <p data-testid="at">{at.pathname + at.search}</p>;
}

function renderInbox(ev: DetectedEvent = WAITING) {
  get.mockImplementation((path: string) => {
    if (path === "/v1/email/account")
      return Promise.resolve({ id: "a1", email_address: "sam@example.test", provider: "yahoo", status: "connected" });
    if (path.startsWith("/v1/email/scan-runs")) return Promise.resolve([RUN]);
    if (path.startsWith("/v1/email/updates"))
      return Promise.resolve({
        state: "new",
        group: "scan",
        new_count: 1,
        groups: [{ key: "s:run1", kind: "scan", scan: RUN, job: null, count: 1, events: [ev] }],
        months: [],
      });
    return Promise.resolve([]);
  });
  post.mockResolvedValue({});
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/email-updates"]}>
        <Routes>
          <Route path="/email-updates" element={<EmailUpdatesPage />} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const ROW = "Northwind Labs, Platform Engineer";

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  sendOnExit.mockReset();
  toasts.length = 0;
});

describe("Wrong? › Ignore", () => {
  it("hides the email everywhere at once, says exactly what happened, and sends nothing until the toast closes", async () => {
    const user = userEvent.setup();
    renderInbox();
    const row = await screen.findByRole("listitem", { name: ROW });
    // The email shows twice: under Needs you and under its check.
    const checks = await screen.findByRole("region", { name: /Email check/ });
    await waitFor(() => expect(within(checks).getByText(/Platform Engineer/)).toBeInTheDocument());
    await user.click(within(row).getByRole("button", { name: "Wrong?" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: /different job/ })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /^Ignore it/ }));

    // The dialog closes and the email is gone from both lists.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("listitem", { name: ROW })).toBeNull();
    expect(within(checks).queryByText(/Platform Engineer/)).toBeNull();

    // One toast with the exact words, Undo and Show me, for 10 seconds.
    expect(toasts.map((t) => t.text)).toEqual([SAID]);
    const t = toasts[0].opts!;
    expect(t.duration).toBe(10_000);
    expect(t.action?.label).toBe("Undo");
    expect(t.cancel?.label).toBe("Show me →");
    expect(post).not.toHaveBeenCalled();

    act(() => t.onAutoClose?.());
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/w1/dismiss", {}));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("Undo brings the email back and sends nothing, even when the toast then closes", async () => {
    const user = userEvent.setup();
    renderInbox();
    await user.click(within(await screen.findByRole("listitem", { name: ROW })).getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /^Ignore it/ }));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: ROW })).toBeNull());
    const t = toasts[0].opts!;
    act(() => {
      t.action?.onClick();
      t.onDismiss?.();
      t.onAutoClose?.();
    });
    expect(await screen.findByRole("listitem", { name: ROW })).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it("Show me sends it and opens All updates on Done, where it went", async () => {
    const user = userEvent.setup();
    renderInbox();
    await user.click(within(await screen.findByRole("listitem", { name: ROW })).getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /^Ignore it/ }));
    act(() => toasts[0].opts!.cancel?.onClick());
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/w1/dismiss", {}));
    expect(screen.getByTestId("at")).toHaveTextContent("/email-updates?view=all&state=done");
    expect(await screen.findByRole("tab", { name: "Done" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("a choice made just before the tab goes away", () => {
  it("is sent as keepalive on pagehide, once, and not again when the toast closes", async () => {
    const user = userEvent.setup();
    renderInbox();
    await user.click(within(await screen.findByRole("listitem", { name: ROW })).getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /^Ignore it/ }));
    // The sign-in token is read when the choice is made, not when the tab closes.
    await waitFor(() => {
      window.dispatchEvent(new Event("pagehide"));
      expect(sendOnExit).toHaveBeenCalledWith("/v1/email/events/w1/dismiss", "POST", "token", {});
    });
    act(() => toasts[0].opts!.onAutoClose?.());
    window.dispatchEvent(new Event("pagehide"));
    expect(sendOnExit).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
  });

  it("is sent when a phone switches apps (the page is hidden)", async () => {
    const user = userEvent.setup();
    renderInbox();
    await user.click(within(await screen.findByRole("listitem", { name: ROW })).getByRole("button", { name: "Wrong?" }));
    await user.click(await screen.findByRole("button", { name: /^Ignore it/ }));
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    try {
      await waitFor(() => {
        document.dispatchEvent(new Event("visibilitychange"));
        expect(sendOnExit).toHaveBeenCalledWith("/v1/email/events/w1/dismiss", "POST", "token", {});
      });
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState;
    }
  });
});

describe("a job the app picked", () => {
  it("offers 'A job I haven't saved', which only takes it off that job and brings it back to Needs you", async () => {
    const user = userEvent.setup();
    renderInbox({ ...WAITING, match_evidence: "likely_job" } as DetectedEvent);
    await user.click(within(await screen.findByRole("listitem", { name: ROW })).getByRole("button", { name: "Wrong?" }));
    const choice = await screen.findByRole("button", { name: /A job I haven't saved/ });
    expect(choice).toHaveTextContent("It comes back under Needs you, where you can add it as a new job.");
    await user.click(choice);
    const t = toasts[0];
    expect(t.text).toBe("Taken off Platform Engineer. It's under Inbox › Needs you, where you can add it as a new job.");
    act(() => t.opts!.onAutoClose?.());
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/email/events/w1/unlink", {}));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("isn't offered when the email's job was sure (nothing to take back)", async () => {
    const user = userEvent.setup();
    renderInbox();
    await user.click(within(await screen.findByRole("listitem", { name: ROW })).getByRole("button", { name: "Wrong?" }));
    await screen.findByRole("button", { name: /^Ignore it/ });
    expect(screen.queryByRole("button", { name: /A job I haven't saved/ })).toBeNull();
  });
});

describe("where the toasts go", () => {
  it("bottom-right on a computer, with Show me easy to tap", async () => {
    const real = await vi.importActual<typeof import("sonner")>("sonner");
    const { Toaster } = await import("@/components/ui/sonner");
    const { ThemeProvider } = await import("@/components/theme-provider");
    render(
      <ThemeProvider>
        <Toaster />
      </ThemeProvider>,
    );
    act(() => {
      real.toast.success("Moved Platform Engineer to Interview.", {
        cancel: { label: "Show me →", onClick: () => {} },
      });
    });
    const list = await waitFor(() => {
      const ol = document.querySelector("[data-sonner-toaster]");
      if (!ol) throw new Error("no toaster yet");
      return ol;
    });
    expect(list).toHaveAttribute("data-x-position", "right");
    expect(list).toHaveAttribute("data-y-position", "bottom");
    const show = await screen.findByRole("button", { name: "Show me →" });
    // 44px on a phone, smaller on a computer.
    expect(show.className).toContain("h-11!");
  });
});
