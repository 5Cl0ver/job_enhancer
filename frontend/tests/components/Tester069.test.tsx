/**
 * Tester fixes (069 A), each seen failing first: Skip then Undo brings the
 * job back, with no stale toast left behind.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FindingItem } from "@/lib/scout";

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

vi.mock("@/hooks/useIsPhone", () => ({ useIsPhone: () => false }));

type ToastOpts = { id?: string | number; action?: { label: string; onClick: () => void } };
/** The toasts on screen, as sonner keeps them: one per id. */
const toasts = vi.hoisted(() => [] as { text: string; opts?: ToastOpts }[]);
vi.mock("sonner", () => {
  const record = (text: string, opts?: ToastOpts) => {
    const at = opts?.id === undefined ? -1 : toasts.findIndex((t) => t.opts?.id === opts.id);
    if (at >= 0) toasts.splice(at, 1);
    toasts.push({ text, opts });
  };
  return {
    toast: Object.assign(record, {
      success: record,
      error: record,
      dismiss: (id?: string | number) => {
        const at = toasts.findIndex((t) => t.opts?.id === id);
        if (at >= 0) toasts.splice(at, 1);
      },
    }),
  };
});

import { Triage } from "@/components/bots/Triage";
import { FindingCard } from "@/components/scout/ScoutResults";

function finding(id: string, over: Partial<FindingItem> = {}): FindingItem {
  return {
    id,
    run_id: "r1",
    run_name: "IT near home",
    track_id: "t1",
    source: "greenhouse" as FindingItem["source"],
    search_title: null,
    title: `Help Desk Analyst ${id}`,
    company: "Quillfeather Labs",
    location: "Maplecrest, TX",
    level: null,
    years_asked: null,
    posted: "2 days ago",
    url: `https://jobs.example.com/${id}`,
    fit: 8,
    claude_fit: null,
    band: "best",
    min_fit: 6,
    why_fit: "",
    gaps: "",
    app_note: null,
    status: "new",
    outcome: "picked",
    facts_from: "copy",
    can_save: true,
    saved_job_id: null,
    job_listing_id: null,
    driver: "bot",
    flags: [],
    also_on: [],
    found_at: "2026-12-01T08:00:00Z",
    ...over,
  };
}

/** A small server that remembers: a skipped job leaves New, a restored one
 * comes back (the real list only lists New jobs). */
let state: Record<string, FindingItem["status"]> = {};
const all = ["a", "b", "c"];

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  toasts.length = 0;
  state = Object.fromEntries(all.map((id) => [id, "new"]));
  get.mockReset();
  post.mockReset();
  get.mockImplementation((path: string) => {
    if (path.startsWith("/v1/scout/findings")) {
      const items = all.filter((id) => state[id] === "new").map((id) => finding(id));
      return Promise.resolve({ items, counts: {}, next: null });
    }
    if (path.startsWith("/v1/collections")) return Promise.resolve([]);
    return Promise.resolve(undefined);
  });
  post.mockImplementation((path: string) => {
    const [, , , , id, verb] = path.split("/");
    if (verb === "save") {
      state[id] = "saved";
      return Promise.resolve({
        finding_id: id,
        saved_job_id: `s-${id}`,
        already: false,
        folder: { id: "f1", name: "IT Support" },
        job_listing_id: `l-${id}`,
      });
    }
    if (verb === "pass") state[id] = "passed";
    if (verb === "restore") state[id] = "new";
    if (verb === "unsave") state[id] = "new";
    return Promise.resolve(finding(id, { status: state[id] }));
  });
});

describe("Bot results: Skip then Undo (069 A, item 1)", () => {
  it("Undo on Skipped brings the job back and the count goes back up", async () => {
    const user = userEvent.setup();
    wrap(<Triage runId="r1" folderLabel="IT Support" />);
    await screen.findByText("3 to sort · K save · S skip · ↑ ↓ move");

    // Save one first: its Saved toast is still up when the next is skipped.
    const cardA = screen.getByText("Help Desk Analyst a").closest("li")!;
    await user.click(within(cardA).getByRole("button", { name: "Save" }));
    await screen.findByText("2 to sort · K save · S skip · ↑ ↓ move");

    const cardB = screen.getByText("Help Desk Analyst b").closest("li")!;
    await user.click(within(cardB).getByRole("button", { name: "Skip" }));
    await user.click(screen.getByRole("button", { name: "Just skip" }));
    await screen.findByText("1 to sort · K save · S skip · ↑ ↓ move");
    await waitFor(() => expect(toasts.some((t) => t.text === "Skipped")).toBe(true));

    // Only one results toast is up: the old Saved one can't show again.
    expect(toasts.filter((t) => t.text.startsWith("Saved to My Jobs"))).toHaveLength(0);

    toasts.find((t) => t.text === "Skipped")!.opts!.action!.onClick();
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/scout/findings/b/restore", {}));
    expect(await screen.findByText("Help Desk Analyst b")).toBeInTheDocument();
    expect(await screen.findByText("2 to sort · K save · S skip · ↑ ↓ move")).toBeInTheDocument();
    // The job Saved before is still saved: Undo only touched the skip.
    expect(post).not.toHaveBeenCalledWith("/v1/scout/findings/a/unsave", {});
    expect(screen.queryByText("Help Desk Analyst a")).not.toBeInTheDocument();
  });

  it("Undo still brings the job back when another job is skipped before the server answers", async () => {
    const user = userEvent.setup();
    wrap(<Triage runId="r1" folderLabel="IT Support" />);
    await screen.findByText("3 to sort · K save · S skip · ↑ ↓ move");

    const skip = async (id: string) => {
      const card = screen.getByText(`Help Desk Analyst ${id}`).closest("li")!;
      await user.click(within(card).getByRole("button", { name: "Skip" }));
      await user.click(screen.getByRole("button", { name: "Just skip" }));
    };
    await skip("b");
    await waitFor(() => expect(toasts.some((t) => t.text === "Skipped")).toBe(true));

    // The restore is slow (a real server); the next Skip goes out meanwhile.
    let answer!: () => void;
    const slow = new Promise<void>((r) => (answer = r));
    const fast = post.getMockImplementation()!;
    post.mockImplementation(async (path: string, body: unknown) => {
      if (path.endsWith("/restore")) await slow;
      return fast(path, body);
    });
    toasts.find((t) => t.text === "Skipped")!.opts!.action!.onClick();
    await skip("c");
    answer();

    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/scout/findings/c/pass", {}));
    expect(await screen.findByText("Help Desk Analyst b")).toBeInTheDocument();
    expect(await screen.findByText("2 to sort · K save · S skip · ↑ ↓ move")).toBeInTheDocument();
    // The second Skip got its own toast, with its own Undo.
    await waitFor(() => expect(toasts.at(-1)?.text).toBe("Skipped"));
  });
});

describe("Find results: Undo after the job left the list (069 A, item 1)", () => {
  it("still undoes, and says so when the undo fails", async () => {
    const user = userEvent.setup();
    const view = wrap(<FindingCard finding={finding("b")} showRun={false} />);
    await user.click(screen.getByRole("button", { name: "Skip" }));
    await waitFor(() => expect(toasts.some((t) => t.text === "Skipped")).toBe(true));
    // The list loads again without it: the job's row is gone.
    view.unmount();
    post.mockRejectedValueOnce(new Error("Network down"));
    toasts.find((t) => t.text === "Skipped")!.opts!.action!.onClick();
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/scout/findings/b/restore", {}));
    await waitFor(() => expect(toasts.at(-1)?.text).toMatch(/Network down|Couldn't change/));
  });
});

describe("one stage per name (069 A, item 6)", () => {
  it("finds the stage there whatever its capitals or spaces", async () => {
    const { stageNamed } = await import("@/lib/boardFilter");
    const stages = [{ name: "Interested" }, { name: "Phone Screen" }];
    expect(stageNamed(stages, "Phone screen")?.name).toBe("Phone Screen");
    expect(stageNamed(stages, "  phone   SCREEN ")?.name).toBe("Phone Screen");
    expect(stageNamed(stages, "Coffee chat")).toBeNull();
    expect(stageNamed(stages, "   ")).toBeNull();
  });
});

describe("a Find save says where it came from (069 A, item 3)", () => {
  it("reads Saved from Find", async () => {
    const { originText } = await import("@/lib/origin");
    expect(originText({ origin: "search", scout: null })).toBe("Saved from Find");
  });
});

describe("a Find save names its folder (069 A, items 2 and 3)", () => {
  it("says it's from Find, and the toast names the default folder", async () => {
    const { SaveButton } = await import("@/components/jobs/SaveButton");
    get.mockImplementation((path: string) =>
      Promise.resolve(path.startsWith("/v1/collections") ? [{ id: "f1", name: "Saved" }] : []),
    );
    post.mockResolvedValue({ id: "s9", job_listing_id: "l9", collection_id: "f1" });
    const user = userEvent.setup();
    wrap(<SaveButton jobId="l9" title="Help Desk Analyst" fromFind />);
    await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringMatching(/collections/)));
    await user.click(screen.getByRole("button", { name: /Save/ }));
    expect(post).toHaveBeenCalledWith("/v1/saved-jobs/", { job_listing_id: "l9", from_find: true });
    await waitFor(() => expect(toasts.at(-1)?.text).toBe("Saved to My Jobs › Saved"));
  });
});
