import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
const put = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    patch: (...a: unknown[]) => patch(...a),
    put: (...a: unknown[]) => put(...a),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

const phone = { value: false };
vi.mock("@/hooks/useIsPhone", () => ({ useIsPhone: () => phone.value }));

type ToastOpts = { action?: { label: string; onClick: () => void } };
const toasts = vi.hoisted(() => [] as { text: string; opts?: ToastOpts }[]);
vi.mock("sonner", () => {
  const record = (text: string, opts?: ToastOpts) => {
    toasts.push({ text, opts });
  };
  return { toast: Object.assign(record, { success: record, error: record }) };
});

/** Press Undo on the last toast that says `text`. */
function undo(text: string) {
  const t = [...toasts].reverse().find((x) => x.text === text);
  expect(t?.opts?.action?.label).toBe("Undo");
  t!.opts!.action!.onClick();
}

import { FindPage } from "@/routes/FindPage";
import BotRunPage from "@/routes/BotRunPage";
import { BotEditor } from "@/components/bots/BotEditor";
import { FilteredOut } from "@/components/bots/FilteredOut";
import { LevelWords } from "@/components/bots/LevelWords";
import { LiveRun } from "@/components/bots/LiveRun";
import { TodayCard } from "@/components/today/TodayCard";
import { Triage } from "@/components/bots/Triage";
import type { Bot, BotRun, Drop, Today } from "@/lib/bots";
import type { FindingItem, Track } from "@/lib/scout";

/** The bots live on Find now (spec 049). */
const BotsPage = () => <FindPage view="bots" />;

// --------------------------------------------------------------------------
// Fixtures (invented people, places and companies)
// --------------------------------------------------------------------------
const TRACK: Track = {
  id: "t1",
  name: "IT Support",
  target_titles: ["IT Support Specialist"],
  key_skills: ["Windows"],
  skip_rules: { degree_only: false, max_years: null, exclude: [] },
  min_pay: null,
  levels: ["entry", "mid"],
  level_words: { too_senior: ["Principal"], fine: [] },
  resume_id: null,
  resume_filename: null,
  notes: null,
  sort_order: 0,
  job_count: 0,
  created_at: "",
  updated_at: "",
};

function bot(over: Partial<Bot> = {}): Bot {
  return {
    id: "b1",
    name: "IT near home",
    resume_track_id: "t1",
    titles: [],
    place: { text: "Maplecrest, TX", country: "US" },
    radius: 25,
    radius_unit: "mi",
    remote: "any",
    min_pay: { amount: 50000, currency: "USD", period: "year" },
    posted_within_days: 7,
    sources: { feeds: true, apis: true, indeed: true, ziprecruiter: false, linkedin: false },
    limits: { indeed: { postings_per_day: 40 } },
    schedule: { mode: "weekdays", time: "08:00", tz: "UTC" },
    paused: false,
    rules: { exclude: [], skip_companies: [], dismissed: [] },
    status: "idle",
    next_run_at: null,
    last_run: null,
    created_at: "",
    updated_at: "",
    ...over,
  };
}

function run(over: Partial<BotRun> = {}): BotRun {
  return {
    id: "r1",
    bot_id: "b1",
    name: "IT near home",
    status: "running",
    note: null,
    started_at: "2026-12-01T08:00:00Z",
    finished_at: null,
    found: 42,
    opened: 8,
    kept: 5,
    great: 3,
    dropped: [{ reason: "too_senior", label: "Too senior", count: 2 }],
    by_source: { "greenhouse:quillfeather": { found: 42, kept: 5 } },
    orders: [
      {
        id: "o1",
        site: "indeed",
        title: "IT Support",
        status: "working",
        why: null,
        counts: { pages: 1 },
        limits: { page_limit: 3, min_wait_ms_page: 8000 },
      },
    ],
    needs_you: [],
    ...over,
  };
}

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
    years_asked: 8,
    posted: "2 days ago",
    url: `https://jobs.example.com/${id}`,
    fit: 8,
    claude_fit: null,
    band: "best",
    min_fit: 6,
    why_fit: "Title matches IT Support Specialist; Has 3 of 4 key skills: Windows",
    gaps: "",
    app_note: null,
    status: "new",
    outcome: "picked",
    facts_from: "copy",
    can_save: true,
    saved_job_id: null,
    job_listing_id: null,
    driver: "bot",
    flags: [{ kind: "years", text: "Asks 8+ years; you have 5" }],
    also_on: ["adzuna"],
    found_at: "2026-12-01T08:00:00Z",
    ...over,
  };
}

const TODAY: Today = {
  headline: "1 great job · 2 new",
  counts: { new: 2, great: 1, filtered: 4, to_review: 2 },
  needs_you: [],
  top: [
    {
      id: "f1",
      title: "Help Desk Analyst",
      company: "Orchard Row",
      fit: 9,
      band: "best",
      source: "lever",
      why: ["Title matches IT Support Specialist"],
    },
  ],
};

const PREFS = {
  time: "08:00",
  tz: "UTC",
  push_on: false,
  email_on: false,
  push_ready: false,
  email_ready: false,
  vapid_key: null,
  devices: 0,
};

let routes: Record<string, unknown> = {};

function serve(path: string) {
  const clean = path.split("?")[0];
  for (const [key, value] of Object.entries(routes)) {
    if (clean === key) {
      if (value instanceof Error) return Promise.reject(value);
      return Promise.resolve(value);
    }
  }
  return Promise.resolve(undefined);
}

function Where() {
  const loc = useLocation();
  return <span data-testid="where">{loc.pathname + loc.search}</span>;
}

function wrap(ui: React.ReactNode, path = "/") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="*" element={<>{ui}<Where /></>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// jsdom has no PointerEvent: a MouseEvent carries clientX for the swipes.
if (!("PointerEvent" in window)) {
  class PointerEventShim extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
    }
  }
  Object.assign(window, { PointerEvent: PointerEventShim });
}

beforeEach(() => {
  vi.clearAllMocks();
  toasts.length = 0;
  phone.value = false;
  routes = {
    "/v1/scout/tracks": [TRACK],
    "/v1/bots/health": [],
    "/v1/notify/today": TODAY,
    "/v1/notify/prefs": PREFS,
    "/v1/bots/b1/offers": [],
    "/v1/scout/runs": [],
  };
  get.mockImplementation((path: string) => serve(path));
});

// --------------------------------------------------------------------------
// Mission control
// --------------------------------------------------------------------------
describe("Bots page", () => {
  it("empty: one clear way in", async () => {
    routes["/v1/bots"] = [];
    wrap(<BotsPage />);
    expect(await screen.findByRole("heading", { name: "Make your first bot" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Make your first bot/ })).toHaveAttribute(
      "href",
      "/bots/new",
    );
  });

  it("working: a card with status, summary, last run and health", async () => {
    routes["/v1/bots"] = [
      bot({
        status: "working",
        last_run: {
          id: "r1",
          status: "running",
          started_at: null,
          finished_at: null,
          found: 0,
          kept: 0,
          great: 0,
          note: null,
        },
      }),
    ];
    wrap(<BotsPage />);
    const card = await screen.findByRole("article", { name: "IT near home" });
    expect(within(card).getByText("Working")).toBeInTheDocument();
    // Labeled rows (spec 082): what it looks for and where.
    expect(within(card).getByText("Looks for").nextElementSibling).toHaveTextContent("IT Support");
    expect(within(card).getByText("Where").nextElementSibling).toHaveTextContent(
      "Within 25 mi of Maplecrest, TX or remote",
    );
    expect(within(card).getByRole("link", { name: "Watch it work" })).toHaveAttribute(
      "href",
      "/bots/runs/r1",
    );
    expect(within(card).getByRole("list", { name: "Sources" })).toHaveTextContent(
      "Company job lists",
    );
    // Today (and Getting started) live on Today now, not on Find (spec 061).
    expect(screen.queryByRole("region", { name: "Today" })).not.toBeInTheDocument();
  });

  it("a board waiting for its check: in the boards box, never a red Needs you (spec 082)", async () => {
    routes["/v1/me/smart-boost"] = { on: false, caps_left: {}, available: true, browser_boards: true };
    routes["/v1/bots"] = [
      bot({
        status: "needs_you",
        last_run: {
          id: "r1",
          status: "done",
          started_at: null,
          finished_at: null,
          found: 40,
          kept: 14,
          great: 3,
          note: null,
        },
      }),
    ];
    routes["/v1/bots/health"] = [
      {
        site: "indeed",
        status: "needs_you",
        last_ok_at: null,
        last_problem_at: null,
        problem: null,
        failures_in_row: 0,
        waiting_since: null,
      },
    ];
    wrap(<BotsPage />);
    const card = await screen.findByRole("article", { name: "IT near home" });
    expect(within(card).queryByText("Needs you")).toBeNull();
    expect(within(card).getByText("Working")).toBeInTheDocument();
    // A run from before "for you" was counted says its best only (082 C).
    expect(within(card).getByRole("link", { name: "3 best" })).toBeInTheDocument();
    expect(await within(card).findByText(/^Indeed wants you to confirm it's you\./)).toBeInTheDocument();
  });

  it("error: says so and offers a retry", async () => {
    routes["/v1/bots"] = new Error("down");
    wrap(<BotsPage />);
    expect(await screen.findByText(/Couldn't load your bots/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("Run now starts a run and opens the live view", async () => {
    routes["/v1/bots"] = [bot()];
    post.mockResolvedValue(run());
    const user = userEvent.setup();
    wrap(<BotsPage />);
    await user.click(await screen.findByRole("button", { name: /Run now/ }));
    expect(post).toHaveBeenCalledWith("/v1/bots/b1/runs", {});
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/bots/runs/r1"));
  });

  it("a learned rule is offered, and made only on yes", async () => {
    routes["/v1/bots"] = [bot()];
    routes["/v1/bots/b1/offers"] = [
      {
        key: "word:contract",
        kind: "exclude_word",
        value: "contract",
        count: 3,
        text: "You skipped 3 contract jobs — stop showing those?",
      },
    ];
    post.mockResolvedValue(bot());
    const user = userEvent.setup();
    wrap(<BotsPage />);
    expect(await screen.findByText(/You skipped 3 contract jobs/)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "No thanks" }));
    expect(post).toHaveBeenCalledWith("/v1/bots/b1/rules", {
      kind: "dismiss",
      value: "word:contract",
    });
    await user.click(screen.getByRole("button", { name: "Yes, stop" }));
    expect(post).toHaveBeenCalledWith("/v1/bots/b1/rules", {
      kind: "exclude_word",
      value: "contract",
    });
  });
});

// --------------------------------------------------------------------------
// New bot
// --------------------------------------------------------------------------
describe("New bot", () => {
  it("a template + Start makes the bot and starts its first run", async () => {
    post.mockImplementation((path: string) =>
      Promise.resolve(path === "/v1/bots" ? bot({ id: "b9" }) : run({ id: "r9" })),
    );
    const user = userEvent.setup();
    wrap(<BotEditor />);
    const start = await screen.findByRole("button", { name: /Start/ });
    expect(start).toBeDisabled();
    await user.click(await screen.findByRole("button", { name: /IT Support/ }));
    expect(screen.getByRole("list", { name: "Titles" })).toHaveTextContent("IT Support Specialist");
    const rows = screen.getByRole("list", { name: "Bot settings" });
    expect(rows).toHaveTextContent("Anywhere");
    expect(rows).toHaveTextContent("Any pay");
    expect(rows).toHaveTextContent("In the last 7 days");
    await user.click(screen.getByRole("button", { name: /Start/ }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/bots/runs/r9"));
    const body = post.mock.calls.find((c) => c[0] === "/v1/bots")![1];
    expect(body).toMatchObject({
      name: "IT Support bot",
      resume_track_id: "t1",
      titles: [],
      sources: { linkedin: false },
      linkedin_confirmed: false,
    });
    expect(body).not.toHaveProperty("newTrackName");
    expect(post).toHaveBeenCalledWith("/v1/bots/b9/runs", {});
  });

  it("tapping a row opens it; with the boards on, LinkedIn asks first", async () => {
    routes["/v1/me/smart-boost"] = { on: false, caps_left: {}, available: true, browser_boards: true };
    const user = userEvent.setup();
    wrap(<BotEditor />);
    await user.click(await screen.findByRole("button", { name: /IT Support/ }));
    await screen.findByRole("switch", { name: /LinkedIn/ });
    await user.click(screen.getByRole("switch", { name: /LinkedIn/ }));
    const ask = screen.getByRole("alertdialog", { name: "Turn on LinkedIn?" });
    expect(ask).toHaveTextContent("LinkedIn doesn't allow automated reading");
    await user.click(within(ask).getByRole("button", { name: "Keep it off" }));
    expect(screen.getByRole("switch", { name: /LinkedIn/ })).not.toBeChecked();
    await user.click(screen.getByRole("switch", { name: /LinkedIn/ }));
    await user.click(screen.getByRole("button", { name: "Turn on" }));
    expect(screen.getByRole("switch", { name: /LinkedIn/ })).toBeChecked();

    await user.click(screen.getByRole("button", { name: /^How often/ }));
    await user.click(screen.getByRole("button", { name: "Every day" }));
    expect(screen.getByRole("button", { name: /^How often/ })).toHaveTextContent("Every day at 8:00");
  });

  it("a field template makes its résumé type first", async () => {
    routes["/v1/scout/tracks"] = [];
    post.mockImplementation((path: string) =>
      Promise.resolve(
        path === "/v1/scout/tracks"
          ? { ...TRACK, id: "t7", name: "Nursing" }
          : path === "/v1/bots"
            ? bot({ id: "b7" })
            : run({ id: "r7" }),
      ),
    );
    const user = userEvent.setup();
    wrap(<BotEditor />);
    await user.click(await screen.findByRole("button", { name: /^Nursing/ }));
    await user.click(screen.getByRole("button", { name: /Start/ }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/bots/runs/r7"));
    expect(post.mock.calls[0][0]).toBe("/v1/scout/tracks");
    expect(post.mock.calls[0][1]).toMatchObject({
      name: "Nursing",
      target_titles: ["Registered Nurse", "Staff Nurse"],
    });
    expect(post.mock.calls[1][1]).toMatchObject({ resume_track_id: "t7" });
  });
});

// --------------------------------------------------------------------------
// The live run
// --------------------------------------------------------------------------
describe("Live run", () => {
  it("checklist, feed, Pause and Stop with the promise", async () => {
    routes["/v1/scout/runs/r1/log"] = [
      {
        id: "e1",
        created_at: "2026-12-01T08:00:05Z",
        tool: "bot_source",
        summary: "Greenhouse · Quillfeather: 42 read, 5 kept",
        ok: true,
        request: null,
        response: null,
      },
    ];
    post.mockResolvedValue(run({ status: "stopped" }));
    const user = userEvent.setup();
    wrap(<LiveRun run={run()} bot={bot()} />);
    const sources = screen.getByRole("region", { name: "Sources" });
    expect(sources).toHaveTextContent("Greenhouse · quillfeather");
    expect(sources).toHaveTextContent("42 read · 5 new");
    expect(sources).toHaveTextContent("Page 2 of 3");
    expect(await screen.findByText("Greenhouse · Quillfeather: 42 read, 5 kept")).toBeInTheDocument();
    expect(screen.getAllByText("I never apply and never sneak past a site.").length).toBeGreaterThan(0);
    patch.mockResolvedValue(bot({ paused: true }));
    await user.click(screen.getByRole("button", { name: /Pause bot/ }));
    expect(patch).toHaveBeenCalledWith("/v1/bots/b1", { paused: true });
    await user.click(screen.getByRole("button", { name: /Stop/ }));
    expect(post).toHaveBeenCalledWith("/v1/bots/runs/r1/stop", {});
    // Stopped at once: no Stop, no Pause bot (0.55.1).
    expect(await screen.findByText("Stopped")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pause bot|Resume bot/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Stop/ })).not.toBeInTheDocument();
  });

  it("needs you: Continue after the check", async () => {
    post.mockResolvedValue({});
    const user = userEvent.setup();
    wrap(
      <LiveRun
        run={run({ needs_you: [{ site: "indeed", problem: null, since: null }] })}
        bot={bot()}
      />,
    );
    const box = screen.getByRole("region", { name: "Needs you" });
    expect(box).toHaveTextContent("Indeed wants you to confirm it's you");
    await user.click(within(box).getByRole("button", { name: "Continue" }));
    expect(post).toHaveBeenCalledWith("/v1/bots/health/indeed/continue", {});
  });

  it("done: a receipt, no Stop", () => {
    wrap(
      <LiveRun
        run={run({
          status: "done",
          finished_at: "2026-12-01T08:00:30Z",
          orders: [],
        })}
        bot={bot()}
      />,
    );
    const r = screen.getByRole("region", { name: "Run receipt" });
    expect(r).toHaveTextContent("Read 42 jobs from 1 source; opened 8; kept 5 (3 great).");
    expect(r).toHaveTextContent("Took 30 s.");
    expect(screen.queryByRole("button", { name: /^Stop/ })).not.toBeInTheDocument();
  });

  it("the run page opens Live while running, Results when done", async () => {
    routes["/v1/bots/runs/r1"] = run({ status: "done", finished_at: "2026-12-01T08:01:00Z" });
    routes["/v1/bots"] = [bot()];
    routes["/v1/scout/findings"] = { items: [], counts: {}, next: null };
    wrap(
      <Routes>
        <Route path="/bots/runs/:runId" element={<BotRunPage />} />
      </Routes>,
      "/bots/runs/r1",
    );
    expect(await screen.findByRole("tab", { name: /Results/, selected: true })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Filtered out (2)" })).toBeInTheDocument();
    expect(await screen.findByText(/All sorted/)).toBeInTheDocument();
  });
});

// --------------------------------------------------------------------------
// Sorting results
// --------------------------------------------------------------------------
describe("Triage", () => {
  beforeEach(() => {
    routes["/v1/scout/findings"] = {
      items: [finding("a"), finding("b", { title: "Desktop Support", fit: 6 })],
      counts: {},
      next: null,
    };
    routes["/v1/collections"] = [];
    post.mockResolvedValue({ finding_id: "a", saved_job_id: "s1", already: false, folder: { id: null, name: "IT Support" } });
  });

  it("each card shows score, why, flags, freshness and other sources", async () => {
    wrap(<Triage runId="r1" folderLabel="IT Support" />);
    const card = (await screen.findByText("Help Desk Analyst a")).closest("li")!;
    expect(within(card).getByRole("img", { name: "Score 8 out of 10" })).toBeInTheDocument();
    const why = within(card).getByRole("list", { name: "Why" });
    expect(why).toHaveTextContent("+ Title matches IT Support Specialist");
    expect(why).toHaveTextContent("− Asks 8+ years; you have 5");
    expect(card).toHaveTextContent("Posted 2 days ago");
    expect(card).toHaveTextContent("On the company's site — may not be on LinkedIn yet");
    expect(card).toHaveTextContent("Also on Adzuna");
  });

  it("desktop: K keeps, S asks why and skips", async () => {
    const user = userEvent.setup();
    wrap(<Triage runId="r1" folderLabel="IT Support" />);
    await screen.findByText("Help Desk Analyst a");
    await user.keyboard("k");
    expect(post).toHaveBeenCalledWith("/v1/scout/findings/a/save", {});
    await waitFor(() => expect(screen.queryByText("Help Desk Analyst a")).not.toBeInTheDocument());
    await user.keyboard("s");
    await user.click(screen.getByRole("button", { name: "Contract" }));
    expect(post).toHaveBeenCalledWith("/v1/scout/findings/b/pass", { reason: "contract" });
    expect(await screen.findByText(/All sorted/)).toBeInTheDocument();
    // Undo in the toast puts the skipped job back.
    await waitFor(() => expect(toasts.some((t) => t.text === "Skipped")).toBe(true));
    undo("Skipped");
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/scout/findings/b/restore", {}),
    );
    expect(await screen.findByText("Desktop Support")).toBeInTheDocument();
  });

  it("desktop buttons: Skip then Just skip sends no reason", async () => {
    const user = userEvent.setup();
    wrap(<Triage runId="r1" folderLabel="IT Support" />);
    const card = (await screen.findByText("Desktop Support")).closest("li")!;
    await user.click(within(card).getByRole("button", { name: "Skip" }));
    await user.click(within(card).getByRole("button", { name: "Just skip" }));
    expect(post).toHaveBeenCalledWith("/v1/scout/findings/b/pass", {});
  });

  it("phone: swipe right keeps, swipe left asks why", async () => {
    phone.value = true;
    const user = userEvent.setup();
    wrap(<Triage runId="r1" folderLabel="IT Support" />);
    let card = await screen.findByTestId("swipe-card");
    fireEvent.pointerDown(card, { clientX: 100 });
    fireEvent.pointerMove(card, { clientX: 260 });
    fireEvent.pointerUp(card, { clientX: 260 });
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/scout/findings/a/save", {}));
    await waitFor(() => expect(screen.getByTestId("swipe-card")).toHaveAccessibleName("Desktop Support"));
    card = screen.getByTestId("swipe-card");
    fireEvent.pointerDown(card, { clientX: 300 });
    fireEvent.pointerMove(card, { clientX: 100 });
    fireEvent.pointerUp(card, { clientX: 100 });
    await user.click(await screen.findByRole("button", { name: "Too senior" }));
    expect(post).toHaveBeenCalledWith("/v1/scout/findings/b/pass", { reason: "too_senior" });
  });

  it("a short drag does nothing", async () => {
    phone.value = true;
    wrap(<Triage runId="r1" folderLabel="IT Support" />);
    const card = await screen.findByTestId("swipe-card");
    fireEvent.pointerDown(card, { clientX: 100 });
    fireEvent.pointerMove(card, { clientX: 130 });
    fireEvent.pointerUp(card, { clientX: 130 });
    expect(post).not.toHaveBeenCalled();
    expect(screen.queryByRole("group", { name: "Why skip?" })).not.toBeInTheDocument();
  });

  it("phone: a press on the posting link is never a swipe", async () => {
    phone.value = true;
    wrap(<Triage runId="r1" folderLabel="IT Support" />);
    const card = await screen.findByTestId("swipe-card");
    const link = within(card).getByRole("link", { name: /Open posting/ });
    fireEvent.pointerDown(link, { clientX: 100 });
    fireEvent.pointerMove(card, { clientX: 300 });
    fireEvent.pointerUp(card, { clientX: 300 });
    expect(post).not.toHaveBeenCalled();
  });

  it("phone: Save / Skip are big, and the card keeps its height when titles wrap", async () => {
    phone.value = true;
    wrap(<Triage runId="r1" folderLabel="IT Support" />);
    const card = await screen.findByTestId("swipe-card");
    expect(screen.getByText(/swipe right to save it to My Jobs, left to skip/)).toBeInTheDocument();
    for (const name of [/Save/, /Skip/]) expect(screen.getByRole("button", { name })).toHaveClass("h-12");
    expect(card).toHaveClass("min-h-64");
    expect(within(card).getByRole("heading")).toHaveClass("line-clamp-2", "min-h-[2lh]");
  });
});

// --------------------------------------------------------------------------
// Filtered out, level words, Today
// --------------------------------------------------------------------------
describe("Filtered out", () => {
  const drop = (id: string, over: Partial<Drop>): Drop => ({
    id,
    source: "lever",
    stage: "row",
    reason: "too_senior",
    label: "Too senior",
    why: 'Too senior: "Lead" is above the Entry–Mid levels you chose',
    title: `Lead Help Desk ${id}`,
    company: "Orchard Row",
    place: null,
    pay_text: null,
    url: null,
    detail: { word: "Lead", tier: "senior" },
    created_at: "",
    ...over,
  });

  /** Each reason's drops, a page at a time (the reason and offset in the path). */
  function serveDrops(byReason: Record<string, Drop[]>, page = 50) {
    get.mockImplementation((path: string) => {
      if (!path.startsWith("/v1/bots/runs/r1/drops")) return serve(path);
      const q = new URLSearchParams(path.split("?")[1]);
      const all = byReason[q.get("reason") ?? ""] ?? [];
      const offset = Number(q.get("offset") ?? 0);
      const limit = Number(q.get("limit") ?? page);
      return Promise.resolve({
        items: all.slice(offset, offset + limit),
        next: offset + limit < all.length ? offset + limit : null,
      });
    });
  }

  it("groups by reason; one tap changes the rule", async () => {
    serveDrops({
      too_senior: [drop("1", {}), drop("2", {})],
      pay_too_low: [
        drop("3", {
          reason: "pay_too_low",
          label: "Pay under your minimum",
          why: "Pays up to $41,600 a year, under your $50,000 minimum",
          title: "Desk Aide",
          detail: { yearly_top: 41600, currency: "USD" },
        }),
      ],
    });
    post.mockResolvedValue(bot());
    const user = userEvent.setup();
    const reasons = [
      { reason: "pay_too_low", label: "Pay under your minimum", count: 1, stored: 1 },
      { reason: "too_senior", label: "Too senior", count: 2, stored: 2 },
    ];
    wrap(<FilteredOut run={{ id: "r1", dropped: reasons }} bot={bot()} track={TRACK} />);
    const senior = await screen.findByRole("region", { name: "Too senior" });
    expect(await within(senior).findByText("Lead Help Desk 1")).toBeInTheDocument();
    expect(senior).toHaveTextContent('"Lead" is above the Entry–Mid levels');
    await user.click(
      within(senior).getByRole("button", { name: "Allow “Lead” titles for IT Support" }),
    );
    expect(post).toHaveBeenCalledWith("/v1/bots/b1/rules", {
      kind: "allow_level_word",
      value: "Lead",
    });
    expect(await within(senior).findByText("✓ Allow “Lead” titles for IT Support")).toBeInTheDocument();
    // Undo puts the résumé type's level words back as they were.
    patch.mockResolvedValue(TRACK);
    undo("Changed — the next run uses it");
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/v1/scout/tracks/t1", {
        level_words: { too_senior: ["Principal"], fine: [] },
      }),
    );
    expect(
      await within(senior).findByRole("button", { name: "Allow “Lead” titles for IT Support" }),
    ).toBeInTheDocument();
    const pay = screen.getByRole("region", { name: "Pay under your minimum" });
    await user.click(within(pay).getByRole("button", { name: /Lower minimum pay to \$41,600 a year/ }));
    expect(post).toHaveBeenCalledWith("/v1/bots/b1/rules", { kind: "min_pay", amount: 41600 });
  });

  it("empty", async () => {
    wrap(<FilteredOut run={{ id: "r1", dropped: [] }} bot={bot()} />);
    expect(await screen.findByText("Nothing filtered out in this run.")).toBeInTheDocument();
  });

  it("counts are the run's; Show more pages; fewer kept says so (050 C)", async () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      drop(String(i), { reason: "repeat", label: "Listed twice", why: "Listed twice", title: `Desk ${i}` }),
    );
    serveDrops({ repeat: many });
    const user = userEvent.setup();
    wrap(
      <FilteredOut
        run={{ id: "r1", dropped: [{ reason: "repeat", label: "Listed twice", count: 400, stored: 60 }] }}
        bot={bot()}
      />,
    );
    const g = await screen.findByRole("region", { name: "Listed twice" });
    expect(within(g).getByRole("heading")).toHaveTextContent("400");
    expect(await within(g).findByText("Desk 2")).toBeInTheDocument();
    expect(within(g).queryByText("Desk 3")).not.toBeInTheDocument();
    expect(g).toHaveTextContent("Showing 60 of 400: the rest were only counted.");
    await user.click(within(g).getByRole("button", { name: "Show more" }));
    expect(within(g).getByText("Desk 49")).toBeInTheDocument();
    expect(within(g).queryByText("Desk 50")).not.toBeInTheDocument();
    await user.click(within(g).getByRole("button", { name: "Show more" }));
    expect(await within(g).findByText("Desk 59")).toBeInTheDocument();
    await waitFor(() => expect(within(g).queryByRole("button", { name: "Show more" })).not.toBeInTheDocument());
  });

  it("level words: add moves a word between lists; remove", async () => {
    patch.mockResolvedValue(TRACK);
    const user = userEvent.setup();
    wrap(<LevelWords track={{ ...TRACK, level_words: { too_senior: ["Lead"], fine: [] } }} />);
    await user.type(screen.getByLabelText("Add a fine word"), "lead{Enter}");
    expect(patch).toHaveBeenCalledWith("/v1/scout/tracks/t1", {
      level_words: { too_senior: [], fine: ["lead"] },
    });
    await user.click(screen.getByRole("button", { name: "Remove Lead" }));
    expect(patch).toHaveBeenLastCalledWith("/v1/scout/tracks/t1", {
      level_words: { too_senior: [], fine: [] },
    });
  });
});

describe("Today", () => {
  it("top jobs with reasons; Save in one tap, and Saved opens the job (066)", async () => {
    post.mockResolvedValue({ finding_id: "f1", saved_job_id: "s1", already: false, folder: { id: null, name: "IT Support" }, job_listing_id: "l7" });
    const user = userEvent.setup();
    wrap(<TodayCard />);
    expect(await screen.findByText("Help Desk Analyst")).toBeInTheDocument();
    expect(screen.getByText("+ Title matches IT Support Specialist")).toBeInTheDocument();
    expect(screen.getByText("2 found jobs to look at")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save Help Desk Analyst" }));
    expect(post).toHaveBeenCalledWith("/v1/scout/findings/f1/save", {});
    expect(await screen.findByRole("link", { name: "Saved" })).toHaveAttribute("href", "/jobs/l7");
  });

  it("hidden when quiet", async () => {
    routes["/v1/notify/today"] = {
      headline: "Nothing new today",
      counts: { new: 0, great: 0, filtered: 0 },
      needs_you: [],
      top: [],
    };
    wrap(<TodayCard />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/notify/today"));
    expect(screen.queryByRole("region", { name: "Today" })).not.toBeInTheDocument();
  });
});
