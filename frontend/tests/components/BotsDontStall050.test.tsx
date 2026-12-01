/**
 * Bots that don't stall (050 D) in the web app: a board a run left out says
 * why, with "Try it again" where that's safe, and the run says in plain words
 * why the jobs it read were filtered out (so "0 kept" is never a mystery).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    patch: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));
const toasts = vi.hoisted(() => [] as string[]);
vi.mock("sonner", () => {
  const record = (text: string) => {
    toasts.push(text);
  };
  return { toast: Object.assign(record, { success: record, error: record }) };
});

import { LiveRun } from "@/components/bots/LiveRun";
import { type BotRun, checklist, dropSummary } from "@/lib/bots";

function run(over: Partial<BotRun> = {}): BotRun {
  return {
    id: "r1",
    bot_id: "b1",
    name: "IT near home",
    status: "running",
    note: null,
    started_at: "2026-12-01T08:00:00Z",
    finished_at: null,
    found: 1157,
    opened: 20,
    kept: 0,
    great: 0,
    dropped: [
      { reason: "too_senior", label: "Too senior", count: 40 },
      { reason: "seen_before", label: "Found before", count: 1100 },
      { reason: "title_off", label: "Not one of your titles", count: 12 },
      { reason: "too_far", label: "Too far", count: 5 },
    ],
    by_source: {
      ziprecruiter: { found: 0, kept: 0, skipped: "waiting for you to clear a check", retry: true },
      linkedin: { found: 0, kept: 0, skipped: "today's limit is used", retry: false },
    },
    orders: [],
    needs_you: [],
    ...over,
  };
}

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  toasts.length = 0;
  get.mockResolvedValue([]);
});

describe("why the jobs were filtered out", () => {
  it("names the top reasons with their counts, biggest first", () => {
    expect(dropSummary(run())).toBe(
      "None kept: 1,100 found before · 40 too senior · 12 not one of your titles · 5 for other reasons.",
    );
    expect(dropSummary(run({ kept: 3 }), 2)).toBe(
      "Filtered out: 1,100 found before · 40 too senior · 17 for other reasons.",
    );
    expect(dropSummary(run({ dropped: [] }))).toBeNull();
  });

  it("shows on the run", () => {
    wrap(<LiveRun run={run()} />);
    expect(screen.getByTestId("drop-summary")).toHaveTextContent("None kept: 1,100 found before");
  });
});

describe("a board left out of the run", () => {
  it("says why, and offers Try it again only where that's safe", () => {
    const steps = checklist(run());
    expect(steps.find((s) => s.key === "ziprecruiter")).toMatchObject({
      state: "skipped",
      text: "Skipped: waiting for you to clear a check",
      retrySite: "ziprecruiter",
    });
    expect(steps.find((s) => s.key === "linkedin")?.retrySite).toBeUndefined();
  });

  it("Try it again hands the site back to the run", async () => {
    post.mockResolvedValue({ site: "ziprecruiter", status: "ok" });
    const user = userEvent.setup();
    wrap(<LiveRun run={run()} />);
    const buttons = screen.getAllByRole("button", { name: /Try it again/ });
    expect(buttons).toHaveLength(1);
    await user.click(buttons[0]);
    expect(post).toHaveBeenCalledWith("/v1/bots/health/ziprecruiter/continue", {});
    await vi.waitFor(() => expect(toasts).toContain("ZipRecruiter is back in this run."));
  });
});
