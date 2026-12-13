/**
 * Spec 082 C: the new Find. Three tabs (For you · Search · Bots) with no tabs
 * inside tabs; For you's Why it fits / Watch out lists and the Second look
 * that names its cost; Search's place and its live search that says what it
 * does; Bots' source tags, the optional "Job boards in your browser" switch
 * and its one-time note, a board's check on the computer and on a phone; the
 * new bot's labeled rows and visible titles; and every count from attention.
 * Invented people, places and companies only.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    patch: (...a: unknown[]) => patch(...a),
    put: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: {} }),
}));
vi.mock("@/components/scout/ScoutStart", () => ({
  ScoutStart: () => <p>Claude's start page</p>,
}));
vi.mock("@/components/scout/ScoutInstructions", () => ({
  ScoutInstructions: () => <p>Claude's rules</p>,
}));

const phone = { value: false };
vi.mock("@/hooks/useIsPhone", () => ({ useIsPhone: () => phone.value }));
// Job Catcher in this browser (spec 082 C review): the board check's buttons
// show only where it is, whatever the width.
const here = { value: null as null | { version: string; browser: string } };
vi.mock("@/hooks/useJobCatcher", () => ({ useJobCatcherHere: () => ({ data: here.value }) }));

import { FindPage } from "@/routes/FindPage";
import BotEditPage from "@/routes/BotEditPage";
import BotRunPage from "@/routes/BotRunPage";
import { WaitingLine } from "@/components/scout/LastRun";
import type { Bot } from "@/lib/bots";
import type { FindingItem } from "@/lib/scout";

const TRACK = {
  id: "t1",
  name: "Office work",
  target_titles: ["Office Coordinator"],
  key_skills: [],
  skip_rules: { degree_only: false, max_years: null, exclude: [] },
  min_pay: null,
  levels: ["entry", "mid"],
  level_words: { too_senior: [], fine: [] },
  resume_id: null,
  resume_filename: null,
  notes: null,
  sort_order: 0,
  job_count: 0,
  created_at: "",
  updated_at: "",
};

function bot(over: Partial<Bot> & Record<string, unknown> = {}): Bot {
  return {
    id: "b1",
    name: "Help desk near home",
    resume_track_id: "t1",
    titles: ["Help Desk Technician", "IT Support Specialist"],
    place: { text: "Maplecrest, OR" },
    radius: 25,
    radius_unit: "mi",
    remote: "any",
    min_pay: null,
    posted_within_days: 7,
    sources: {
      feeds: true,
      apis: true,
      indeed: true,
      ziprecruiter: false,
      linkedin: false,
    },
    sources_view: [
      {
        key: "feeds",
        label: "Company job lists",
        where: "anywhere",
        on: true,
        needs_you: false,
      },
      {
        key: "apis",
        label: "Job APIs",
        where: "anywhere",
        on: true,
        needs_you: false,
      },
    ],
    limits: {},
    schedule: { mode: "weekdays", time: "08:00", tz: "America/Los_Angeles" },
    paused: false,
    status: "sleeping",
    next_run_at: "2030-01-07T16:00:00Z",
    last_run: null,
    created_at: "",
    updated_at: "",
    ...over,
  } as Bot;
}

function finding(
  over: Partial<FindingItem> & Record<string, unknown> = {},
): FindingItem {
  return {
    id: "f1",
    run_id: "r1",
    run_name: "Help desk near home",
    track_id: "t1",
    source: "lever" as FindingItem["source"],
    search_title: null,
    title: "Service Desk Analyst",
    company: "Blue Harbor Co",
    location: "Maplecrest, OR",
    level: null,
    years_asked: null,
    posted: null,
    url: "https://jobs.example.com/1",
    fit: 8,
    claude_fit: null,
    band: "best",
    min_fit: 6,
    why_fit: "",
    gaps: "",
    app_note: null,
    status: "new",
    outcome: "picked" as FindingItem["outcome"],
    facts_from: "copy",
    can_save: true,
    saved_job_id: null,
    job_listing_id: null,
    driver: "bot",
    found_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
    ...over,
  } as FindingItem;
}

const BOOST = {
  on: false,
  consented_at: null,
  caps_left: {
    titles: 3,
    look: 10,
    answer: 5,
    reword: 5,
    suggest: 5,
    letter: 3,
  },
  caps: { titles: 3, look: 10, answer: 5, reword: 5, suggest: 5, letter: 3 },
  exempt: false,
  writing_on: true,
  available: true,
  browser_boards: false,
  browser_boards_notice: false,
};

let routes: Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  phone.value = false;
  here.value = null;
  routes = {
    "/v1/attention": {
      tasks_open: 0,
      tasks_overdue: 0,
      email_review: 0,
      scout_review: 7,
      bugs_new: 0,
    },
    "/v1/bots": [bot()],
    "/v1/bots/health": [],
    "/v1/scout/tracks": [TRACK],
    "/v1/scout/runs": [],
    "/v1/scout/runs/last": null,
    "/v1/saved-searches/matches": { total_new: 0, matches: [] },
    "/v1/saved-searches/": [],
    "/v1/me/smart-boost": BOOST,
    "/v1/notify/prefs": null,
    "/v1/usage": {
      exempt: false,
      kinds: { live_search: { used: 1, limit: 5, left: 4, on: true } },
    },
    "/v1/scout/findings": {
      items: [],
      counts: {
        best: 0,
        possible: 0,
        long_shot: 0,
        new: 0,
        saved: 0,
        passed: 0,
        hidden: 0,
      },
      next: null,
    },
    "/v1/users/me/looking-for": null,
    "/v1/bots/title-suggestions": {
      titles: [],
      place: {},
      currency: "USD",
      resume: null,
      reason: "no_resume",
    },
  };
  get.mockImplementation((path: string) => {
    const clean = path.split("?")[0];
    return Promise.resolve(clean in routes ? routes[clean] : []);
  });
  post.mockResolvedValue({});
  patch.mockImplementation((_p: string, body: Record<string, unknown>) =>
    Promise.resolve({ ...BOOST, ...body }),
  );
});

function Where() {
  const loc = useLocation();
  return <span data-testid="where">{loc.pathname + loc.search}</span>;
}

function wrap(ui: React.ReactNode, path = "/find") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                {ui}
                <Where />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("three tabs, no tabs inside tabs", () => {
  it("For you · Search · Bots, For you first and current at /find", async () => {
    wrap(<FindPage view="home" />);
    const views = screen.getByRole("navigation", { name: "Find views" });
    const links = within(views).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/find",
      "/find/boards",
      "/find/bots",
    ]);
    expect(links.map((l) => l.textContent?.replace(/\d+/g, "").trim())).toEqual(
      ["For you", "Search", "Bots"],
    );
    expect(
      within(views).getByRole("link", { name: /For you/ }),
    ).toHaveAttribute("aria-current", "page");
    // No second row of tabs (the old Bots · Results).
    expect(screen.queryByRole("group", { name: "My bots" })).toBeNull();
  });

  it.each([
    ["results", "/find/results", /For you/],
    ["boards", "/find/boards", /Search/],
    ["bots", "/find/bots", /Bots/],
    ["history", "/find/history", /Bots/],
    ["claude", "/find/claude", /Bots/],
  ] as const)("%s sits under its tab", (view, path, tab) => {
    wrap(<FindPage view={view} />, path);
    const views = screen.getByRole("navigation", { name: "Find views" });
    expect(within(views).getByRole("link", { name: tab })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("past runs open from Bots, with a way back", async () => {
    wrap(<FindPage view="bots" />, "/find/bots");
    expect(
      await screen.findByRole("link", { name: /Past runs/ }),
    ).toHaveAttribute("href", "/find/history");
    wrap(<FindPage view="history" />, "/find/history");
    expect(
      screen.getAllByRole("link", { name: /^Bots$|All bots/ }).length,
    ).toBeGreaterThan(0);
  });
});

describe("counts come from attention", () => {
  it("the For you badge, its top line and Claude's waiting all say attention's number", async () => {
    // Findings say 3 (best + possible); attention says 7: attention wins.
    routes["/v1/scout/findings"] = {
      items: [finding()],
      counts: {
        best: 1,
        possible: 2,
        long_shot: 4,
        new: 7,
        saved: 0,
        passed: 0,
        hidden: 0,
      },
      next: null,
    };
    wrap(<FindPage view="home" />);
    const views = screen.getByRole("navigation", { name: "Find views" });
    await waitFor(() =>
      expect(
        within(views).getByRole("link", { name: /For you/ }),
      ).toHaveTextContent("7"),
    );
    expect(await screen.findByTestId("for-you-line")).toHaveTextContent(
      /^7 new/,
    );
  });

  it("the Filter's New number leaves long shots out; narrowed, the line says so", async () => {
    const user = userEvent.setup();
    routes["/v1/scout/findings"] = {
      items: [finding()],
      counts: {
        best: 1,
        possible: 2,
        long_shot: 4,
        new: 7,
        new_for_you: 3,
        saved: 0,
        passed: 0,
        hidden: 0,
      },
      next: null,
    };
    wrap(<FindPage view="results" />, "/find/results?from=b1&status=new");
    const line = await screen.findByTestId("for-you-line");
    await waitFor(() => expect(line).toHaveTextContent(/^3 new from this bot/));
    await user.click(screen.getByRole("button", { name: /^Filter/ }));
    expect(screen.getByRole("button", { name: "New 3" })).toBeInTheDocument();
  });

  it("Claude's waiting line", async () => {
    routes["/v1/scout/findings"] = {
      items: [],
      counts: {
        best: 1,
        possible: 1,
        long_shot: 0,
        new: 2,
        saved: 0,
        passed: 0,
        hidden: 0,
      },
      next: null,
    };
    wrap(<WaitingLine onReview={() => {}} />);
    expect(
      await screen.findByText("7 new jobs waiting for you"),
    ).toBeInTheDocument();
  });
});

describe("For you", () => {
  it("shows WHY IT FITS and WATCH OUT as two lists", async () => {
    routes["/v1/scout/findings"] = {
      items: [
        finding({
          why_fit: "Title matches Help Desk; Posted today",
          gaps: "Your résumé covers 0 of the 2 skills",
          why_list: ["Title matches Help Desk", "Posted today"],
          gap_list: ["Your résumé covers 0 of the 2 skills"],
        }),
      ],
      counts: {
        best: 1,
        possible: 0,
        long_shot: 0,
        new: 1,
        saved: 0,
        passed: 0,
        hidden: 0,
      },
      next: null,
    };
    wrap(<FindPage view="home" />);
    const fits = await screen.findByRole("list", { name: "Why it fits" });
    expect(
      within(fits)
        .getAllByRole("listitem")
        .map((l) => l.textContent),
    ).toEqual(["Title matches Help Desk", "Posted today"]);
    const watch = screen.getByRole("list", { name: "Watch out" });
    expect(
      within(watch).getByText(/covers 0 of the 2 skills/),
    ).toBeInTheDocument();
    // The score chip says it out of 10.
    expect(screen.getByText("8 / 10")).toBeInTheDocument();
  });

  it("before the lists arrive, a miss in the old why_fit text still goes under Watch out", async () => {
    routes["/v1/scout/findings"] = {
      items: [
        finding({
          why_fit:
            "Title matches Help Desk; Your résumé covers 0 of the 2 skills",
          gaps: "",
        }),
      ],
      counts: {
        best: 1,
        possible: 0,
        long_shot: 0,
        new: 1,
        saved: 0,
        passed: 0,
        hidden: 0,
      },
      next: null,
    };
    wrap(<FindPage view="home" />);
    const fits = await screen.findByRole("list", { name: "Why it fits" });
    expect(within(fits).queryByText(/covers 0/)).toBeNull();
    expect(
      within(screen.getByRole("list", { name: "Watch out" })).getByText(
        /covers 0/,
      ),
    ).toBeInTheDocument();
  });

  it("long shots fold at the bottom and filters sit behind one Filter button", async () => {
    routes["/v1/scout/findings"] = {
      items: [
        finding(),
        finding({
          id: "f2",
          title: "Inside Sales Rep",
          band: "long_shot",
          fit: 2,
        }),
      ],
      counts: {
        best: 1,
        possible: 0,
        long_shot: 1,
        new: 2,
        saved: 0,
        passed: 0,
        hidden: 0,
      },
      next: null,
    };
    wrap(<FindPage view="home" />);
    const long = await screen.findByRole("button", {
      name: /Long shots \(1\)/,
    });
    expect(long).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Inside Sales Rep")).toBeNull();
    expect(screen.getByRole("button", { name: /^Filter/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByLabelText("Found by")).toBeNull();
  });

  it("Second look is an action card that names its cost, only with Smart boost on", async () => {
    routes["/v1/scout/findings"] = {
      items: [finding(), finding({ id: "f2", band: "possible", fit: 5 })],
      counts: {
        best: 1,
        possible: 1,
        long_shot: 0,
        new: 2,
        saved: 0,
        passed: 0,
        hidden: 0,
      },
      next: null,
    };
    const { unmount } = wrap(<FindPage view="home" />);
    await screen
      .findByText("Service Desk Analyst", undefined, { timeout: 3000 })
      .catch(() => null);
    await screen.findAllByTestId("finding-card");
    expect(screen.queryByRole("button", { name: /Second look/ })).toBeNull();
    expect(screen.queryByText(/Ask AI to look again/)).toBeNull();
    unmount();

    routes["/v1/me/smart-boost"] = { ...BOOST, on: true };
    wrap(<FindPage view="home" />);
    const card = await screen.findByTestId("second-look");
    expect(card).toHaveTextContent("Ask AI to look again at 2 jobs");
    expect(card).toHaveTextContent("Uses 1 of your 10 today");
    expect(card).toHaveTextContent("scores don't change");
    expect(
      within(card).getByRole("button", { name: "Ask" }),
    ).toBeInTheDocument();
  });
});

describe("Search", () => {
  const listing = {
    id: "j1",
    external_id: "x1",
    source: "adzuna",
    title: "Help Desk Analyst",
    company: "Cedar Valley Clinic",
    location: "Somewhere",
    is_remote: false,
    description: "",
    salary_min: null,
    salary_max: null,
    currency: "USD",
    job_type: null,
    apply_url: "https://jobs.example.com/j1",
    posted_at: null,
    is_expired: false,
    created_at: "",
    place_unclear: true,
  };

  it("shows the country it keeps to, marks unclear places, and names the live search plainly", async () => {
    routes["/v1/jobs/"] = {
      results: [listing],
      meta: { page: 1, page_size: 20, total: 1, total_pages: 1 },
      country: "US",
    };
    wrap(<FindPage view="boards" />, "/find/boards?q=help+desk");
    expect(await screen.findByText("Place unclear")).toBeInTheDocument();
    expect(screen.getByTestId("search-country")).toHaveTextContent("US");
    const live = screen.getByRole("button", {
      name: /Search the job sites live/,
    });
    await waitFor(() => expect(live).toHaveTextContent("free, 4 left today"));
    expect(
      screen.queryByRole("button", { name: "Ask the job sites" }),
    ).toBeNull();
  });

  it("Keep finding these makes the search a new bot, filled in", async () => {
    routes["/v1/jobs/"] = {
      results: [listing],
      meta: { page: 1, page_size: 20, total: 1, total_pages: 1 },
    };
    wrap(
      <FindPage view="boards" />,
      "/find/boards?q=help+desk&location=Maplecrest",
    );
    const keep = await screen.findByRole("link", {
      name: /Keep finding these/,
    });
    const href = keep.getAttribute("href")!;
    expect(href.startsWith("/bots/new?")).toBe(true);
    const p = new URLSearchParams(href.split("?")[1]);
    expect(p.get("titles")).toBe("help desk");
    expect(p.get("place")).toBe("Maplecrest");
  });
});

describe("Bots", () => {
  it("each source says where it works", async () => {
    routes["/v1/me/smart-boost"] = { ...BOOST, browser_boards: true };
    routes["/v1/bots"] = [
      bot({
        sources_view: [
          {
            key: "feeds",
            label: "Company job lists",
            where: "anywhere",
            on: true,
            needs_you: false,
          },
          {
            key: "apis",
            label: "Job APIs",
            where: "anywhere",
            on: true,
            needs_you: false,
          },
          {
            key: "indeed",
            label: "Indeed",
            where: "computer",
            on: true,
            needs_you: false,
          },
        ],
      }),
    ];
    wrap(<FindPage view="bots" />, "/find/bots");
    const card = await screen.findByRole("article", {
      name: "Help desk near home",
    });
    const feeds = within(card).getByTestId("source-feeds");
    expect(feeds).toHaveTextContent("Company job lists");
    expect(feeds).toHaveTextContent("Works anywhere");
    expect(await within(card).findByTestId("source-indeed")).toHaveTextContent(
      "Needs your computer",
    );
    // Labeled rows and the next run in the pill.
    expect(within(card).getByText("Looks for")).toBeInTheDocument();
    expect(within(card).getByText("Where")).toBeInTheDocument();
    expect(within(card).getByText("Last run")).toBeInTheDocument();
    expect(within(card).getByText(/^Next: /)).toBeInTheDocument();
    expect(
      within(card).getByRole("button", { name: /Run now/ }),
    ).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /Edit/ })).toHaveAttribute(
      "href",
      "/bots/b1/edit",
    );
  });

  it("Job boards in your browser: off by default, one switch, a plain explanation", async () => {
    const user = userEvent.setup();
    wrap(<FindPage view="bots" />, "/find/bots");
    const extra = await screen.findByRole("region", {
      name: "Job boards in your browser",
    });
    expect(extra).toHaveTextContent("don't allow automatic reading");
    expect(extra).toHaveTextContent("Only works while your computer is on");
    expect(extra).toHaveTextContent("Needs your computer");
    expect(extra).toHaveTextContent("Your choice");
    const sw = within(extra).getByRole("switch");
    expect(sw).toHaveAttribute("aria-checked", "false");
    await user.click(sw);
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/v1/me/smart-boost", {
        browser_boards: true,
      }),
    );
  });

  it("the one-time note says they're off, and dismissing it is remembered", async () => {
    const user = userEvent.setup();
    routes["/v1/me/smart-boost"] = { ...BOOST, browser_boards_notice: true };
    wrap(<FindPage view="bots" />, "/find/bots");
    const note = await screen.findByRole("status", { name: "Job boards note" });
    expect(note).toHaveTextContent(
      "Job boards in your browser are now off. Turn them back on here.",
    );
    await user.click(within(note).getByRole("button", { name: /Dismiss/ }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/v1/me/smart-boost", {
        browser_boards_notice: false,
      }),
    );
  });

  const waiting = () => {
    routes["/v1/me/smart-boost"] = { ...BOOST, browser_boards: true };
    routes["/v1/bots"] = [
      bot({
        status: "needs_you",
        sources_view: [
          {
            key: "feeds",
            label: "Company job lists",
            where: "anywhere",
            on: true,
            needs_you: false,
          },
          {
            key: "indeed",
            label: "Indeed",
            where: "computer",
            on: true,
            needs_you: true,
          },
        ],
      }),
    ];
  };

  it("a board's check where Job Catcher is: Open and Continue on the card, never red", async () => {
    const user = userEvent.setup();
    here.value = { version: "0.81.0", browser: "Chrome" };
    // Even in a narrow window: it's Job Catcher that decides, not the width.
    phone.value = true;
    waiting();
    wrap(<FindPage view="bots" />, "/find/bots");
    const card = await screen.findByRole("article", {
      name: "Help desk near home",
    });
    const open = await within(card).findByRole("link", {
      name: "1 · Open Indeed",
    });
    expect(open).toHaveAttribute("href", "https://www.indeed.com/");
    expect(open).toHaveAttribute("target", "_blank");
    expect(
      within(card).getByText("The other sources keep going without it."),
    ).toBeInTheDocument();
    expect(within(card).queryByText("Needs you")).toBeNull();
    await user.click(
      within(card).getByRole("button", { name: "2 · Continue" }),
    );
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/bots/health/indeed/continue", {}),
    );
  });

  it("a board's check without Job Catcher here: words only, no dead buttons", async () => {
    // A wide screen without Job Catcher (an iPad, another computer).
    here.value = null;
    waiting();
    wrap(<FindPage view="bots" />, "/find/bots");
    const card = await screen.findByRole("article", {
      name: "Help desk near home",
    });
    expect(
      await within(card).findByText(
        "Indeed wants you to confirm it's you. Open Job Enhancer on the computer that has Job Catcher: Open and Continue show there.",
      ),
    ).toBeInTheDocument();
    expect(
      within(card).queryByRole("link", { name: /Open Indeed/ }),
    ).toBeNull();
    expect(within(card).queryByRole("button", { name: /Continue/ })).toBeNull();
  });

  it("with the boards off, a waiting check doesn't change the pill", async () => {
    waiting();
    routes["/v1/me/smart-boost"] = { ...BOOST, browser_boards: false };
    wrap(<FindPage view="bots" />, "/find/bots");
    const card = await screen.findByRole("article", { name: "Help desk near home" });
    expect(await within(card).findByText(/^Next: /)).toBeInTheDocument();
    expect(within(card).queryByText("Working")).toBeNull();
  });

  it("a bot's last run says Best + Possible, never kept", async () => {
    routes["/v1/bots"] = [
      bot({
        last_run: {
          id: "r1",
          status: "done",
          started_at: null,
          finished_at: null,
          found: 40,
          kept: 9,
          for_you: 6,
          great: 2,
          note: null,
        },
      }),
    ];
    wrap(<FindPage view="bots" />, "/find/bots");
    const card = await screen.findByRole("article", { name: "Help desk near home" });
    expect(within(card).getByRole("link", { name: "6 for you · 2 best" })).toBeInTheDocument();
    expect(within(card).queryByText(/9/)).toBeNull();
  });

  it("a run's Results tab counts Best + Possible, like its card", async () => {
    routes["/v1/bots/runs/r1"] = {
      id: "r1",
      bot_id: "b1",
      name: "Help desk near home",
      status: "done",
      note: null,
      started_at: null,
      finished_at: null,
      found: 40,
      opened: 12,
      kept: 9,
      for_you: 6,
      great: 2,
      dropped: [],
      by_source: {},
      orders: [],
      needs_you: [],
    };
    wrap(
      <Routes>
        <Route path="/bots/runs/:runId" element={<BotRunPage />} />
      </Routes>,
      "/bots/runs/r1?tab=live",
    );
    expect(await screen.findByRole("tab", { name: "Results (6)" })).toBeInTheDocument();
  });

  it("Claude's card reads its own last run", async () => {
    routes["/v1/scout/runs/last"] = {
      id: "r9",
      driver: "claude",
      status: "done",
      target: 10,
      counts: {
        picked: 0,
        saved: 3,
        skipped: 0,
        below_bar: 1,
        duplicate: 0,
        waiting_for_copy: 0,
        no_copy: 0,
      },
    };
    wrap(<FindPage view="bots" />, "/find/bots");
    const claude = await screen.findByRole("article", {
      name: "Claude searches for me",
    });
    expect(await within(claude).findByText(/3 saved/)).toBeInTheDocument();
    expect(within(claude).queryByText("No runs yet")).toBeNull();
  });
});

describe("New bot", () => {
  function newBot(path = "/bots/new") {
    return wrap(
      <Routes>
        <Route path="/bots/new" element={<BotEditPage />} />
      </Routes>,
      path,
    );
  }

  it("templates show the titles they really search, as chips you can remove", async () => {
    const user = userEvent.setup();
    newBot();
    const start = await screen.findByRole("region", { name: "Start from" });
    const it = within(start).getByRole("button", { name: /IT Support/ });
    expect(it).toHaveTextContent("IT Support Specialist");
    expect(it).toHaveTextContent("Help Desk Technician");
    await user.click(it);
    const titles = screen.getByRole("list", { name: "Titles" });
    expect(
      within(titles).getByText("IT Support Specialist"),
    ).toBeInTheDocument();
    expect(
      within(titles).getByText("Help Desk Technician"),
    ).toBeInTheDocument();
    await user.click(
      within(titles).getByRole("button", {
        name: "Remove Help Desk Technician",
      }),
    );
    expect(within(titles).queryByText("Help Desk Technician")).toBeNull();
    expect(screen.getByRole("button", { name: /\+ Add/ })).toBeInTheDocument();
  });

  it("settings are labeled rows, then where it looks, then a sticky Start bot", async () => {
    newBot("/bots/new?titles=Office%20Coordinator");
    const rows = await screen.findByRole("list", { name: "Bot settings" });
    for (const label of ["Where", "Pay", "Posted", "How often"])
      expect(
        within(rows).getByRole("button", { name: new RegExp(`^${label}`) }),
      ).toBeInTheDocument();
    const looks = screen.getByRole("region", { name: "Where it looks" });
    expect(
      within(looks).getByRole("switch", { name: /Company job lists/ }),
    ).toBeInTheDocument();
    expect(
      within(looks).getByRole("switch", { name: /Job search services/ }),
    ).toBeInTheDocument();
    // The boards aren't here unless the extra is on: it opens right here,
    // so the draft isn't lost, and turning it on adds them at once.
    expect(within(looks).queryByRole("switch", { name: /Indeed/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Job boards in your browser/ })).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Job boards in your browser" }));
    const extra = screen.getByRole("region", { name: "Job boards in your browser" });
    routes["/v1/me/smart-boost"] = { ...BOOST, browser_boards: true };
    await user.click(within(extra).getByRole("switch"));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/v1/me/smart-boost", { browser_boards: true }),
    );
    expect(await within(looks).findByRole("switch", { name: /Indeed/ })).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/bots/new?titles=Office%20Coordinator");
    expect(screen.getByRole("button", { name: "Start bot" })).toBeEnabled();
  });

  it("Start says why it can't start yet", async () => {
    newBot();
    await screen.findByRole("region", { name: "Start from" });
    const start = screen.getByRole("button", { name: "Start bot" });
    expect(start).toBeDisabled();
    expect(start).toHaveAccessibleDescription(/Add a title/);
  });
});
