/**
 * Spec 049 part E: Find (bots, Claude as a bot, saved searches as bots, one
 * Results, the boards), the one Today, and every old address redirecting.
 * Invented people, places and companies only.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: vi.fn(),
    patch: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: {} }) }));

// Claude's start page and rules have their own tests (ScoutStart, ScoutInstructions).
vi.mock("@/components/scout/ScoutStart", () => ({ ScoutStart: () => <p>Claude's start page</p> }));
vi.mock("@/components/scout/ScoutInstructions", () => ({
  ScoutInstructions: () => <p>Claude's rules</p>,
}));

const phone = { value: false };
vi.mock("@/hooks/useIsPhone", () => ({ useIsPhone: () => phone.value }));

import { FindPage } from "@/routes/FindPage";
import { LegacyRedirect } from "@/routes/LegacyRedirect";
import BotEditPage from "@/routes/BotEditPage";
import MePage from "@/routes/MePage";
import { TodayCard } from "@/components/today/TodayCard";

const SEARCH = {
  id: "s1",
  name: "Analyst in Springfield",
  q: "data analyst",
  location: "Springfield, IL",
  remote_only: false,
  salary_min: null,
  salary_max: null,
  experience: null,
  job_type: null,
  is_active: true,
  last_run_at: null,
  last_viewed_at: null,
};

const TRACK = {
  id: "t1",
  name: "IT Support",
  target_titles: ["IT Support Specialist"],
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

let routes: Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  phone.value = false;
  routes = {
    "/v1/bots": [],
    "/v1/bots/health": [],
    "/v1/scout/tracks": [TRACK],
    "/v1/scout/runs": [
      {
        id: "r2",
        driver: "claude",
        status: "done",
        target: 10,
        counts: { picked: 0, saved: 3, skipped: 0, below_bar: 1, duplicate: 0, waiting_for_copy: 0, no_copy: 0 },
      },
    ],
    "/v1/saved-searches/matches": {
      total_new: 2,
      matches: [{ search: SEARCH, new_count: 2, new_jobs: [] }],
    },
    "/v1/saved-searches/": [SEARCH],
    "/v1/notify/today": { headline: "", counts: { new: 0, great: 0, filtered: 0 }, needs_you: [], top: [] },
    "/v1/actions/needs-you": { count: 0, items: [] },
    "/v1/actions/pending": [],
    "/v1/onboarding": null,
    "/v1/saved-jobs": [],
    "/v1/scout/findings": {
      items: [],
      counts: { best: 0, possible: 0, long_shot: 0, new: 0, saved: 0, passed: 0, hidden: 0 },
      next: null,
    },
  };
  get.mockImplementation((path: string) => {
    const clean = path.split("?")[0];
    return Promise.resolve(clean in routes ? routes[clean] : []);
  });
});

function Where() {
  const loc = useLocation();
  return <span data-testid="where">{loc.pathname + loc.search + loc.hash}</span>;
}

function wrap(ui: React.ReactNode, path = "/find") {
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

describe("Find", () => {
  it("has one title, three tabs (Search, My bots, History), and New bot in My bots", async () => {
    wrap(<FindPage view="bots" />);
    expect(screen.getByRole("heading", { level: 1, name: "Find" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /New bot/ })).toHaveAttribute("href", "/bots/new");
    const views = screen.getByRole("navigation", { name: "Find views" });
    const links = within(views).getAllByRole("link");
    expect(links.map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["Search", "/find/boards"],
      ["My bots", "/find"],
      ["History", "/find/history"],
    ]);
    expect(within(views).getByRole("link", { name: "My bots" })).toHaveAttribute("aria-current", "page");
    // Results sits beside the bots, under My bots.
    const mine = screen.getByRole("group", { name: "My bots" });
    expect(within(mine).getByRole("link", { name: "Results" })).toHaveAttribute("href", "/find/results");
    expect(within(mine).getByRole("link", { name: "Bots" })).toHaveAttribute("aria-current", "page");
  });

  it("Results is under My bots", () => {
    wrap(<FindPage view="results" />, "/find/results");
    const views = screen.getByRole("navigation", { name: "Find views" });
    expect(within(views).getByRole("link", { name: "My bots" })).toHaveAttribute("aria-current", "page");
    expect(
      within(screen.getByRole("group", { name: "My bots" })).getByRole("link", { name: "Results" }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("bots: Claude searches for me is a bot; a saved search is one too", async () => {
    wrap(<FindPage view="bots" />);
    expect(await screen.findByRole("heading", { name: "Make your first bot" })).toBeInTheDocument();

    const claude = await screen.findByRole("article", { name: "Claude searches for me" });
    expect(within(claude).getByRole("link", { name: /Open/ })).toHaveAttribute("href", "/find/claude");
    expect(await within(claude).findByText(/Last run: Done · 3 saved/)).toBeInTheDocument();

    const saved = await screen.findByRole("article", { name: "Analyst in Springfield" });
    expect(within(saved).getByText(/“data analyst” · Springfield, IL/)).toBeInTheDocument();
    expect(within(saved).getByRole("link", { name: /2 new/ })).toHaveAttribute(
      "href",
      "/find/results?from=saved",
    );
    expect(within(saved).getByRole("link", { name: /Make it a bot/ })).toHaveAttribute(
      "href",
      "/bots/new?search=s1",
    );
  });

  it("buttons are finger-sized (44px) on a phone", async () => {
    phone.value = true;
    wrap(<FindPage view="bots" />);
    const saved = await screen.findByRole("article", { name: "Analyst in Springfield" });
    expect(within(saved).getByRole("link", { name: /Make it a bot/ }).className).toMatch(/h-11/);
    for (const link of within(screen.getByRole("navigation", { name: "Find views" })).getAllByRole("link"))
      expect(link.className).toContain("min-h-11");
  });

  it("search: the one search bar", () => {
    wrap(<FindPage view="boards" />, "/find/boards");
    expect(screen.getByText(/Search several job boards at once/)).toBeInTheDocument();
    expect(screen.getByRole("search")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Search" })).toHaveAttribute("aria-current", "page");
  });

  it("Claude searches for me: Start and Rules, and the way back to all bots", async () => {
    const user = userEvent.setup();
    wrap(<FindPage view="claude" />, "/find/claude");
    const section = screen.getByRole("region", { name: "Claude searches for me" });
    expect(within(section).getByRole("link", { name: /All bots/ })).toHaveAttribute("href", "/find");
    expect(screen.getByText("Claude's start page")).toBeInTheDocument();
    await user.click(within(section).getByRole("button", { name: "Rules" }));
    expect(screen.getByText("Claude's rules")).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/find/claude?view=rules");
    expect(within(section).getByRole("button", { name: "Rules" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("old addresses redirect (keeping deep links)", () => {
  function at(path: string) {
    const qc = new QueryClient();
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/search" element={<LegacyRedirect />} />
            <Route path="/bots" element={<LegacyRedirect />} />
            <Route path="/matches" element={<LegacyRedirect />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it.each([
    ["/search", "/find"],
    ["/search?q=nurse&location=Maplecrest", "/find/boards?q=nurse&location=Maplecrest"],
    ["/search?tab=scout", "/find/claude"],
    ["/search?tab=scout&view=results&run=all&status=new", "/find/results?run=all&status=new"],
    ["/search?tab=scout&view=history&run=r1", "/find/history?run=r1"],
    ["/search?tab=scout&view=types", "/me/resumes/skills#types"],
    ["/search?tab=scout&view=instructions#sites-to-skip", "/find/claude?view=rules#sites-to-skip"],
    ["/bots", "/find"],
    ["/matches", "/find/results?from=saved"],
  ])("%s → %s", (from, to) => {
    at(from);
    expect(screen.getByTestId("where")).toHaveTextContent(to);
  });
});

describe("Make it a bot", () => {
  it("a new bot from a saved search starts with its title and place", async () => {
    wrap(
      <Routes>
        <Route path="/bots/new" element={<BotEditPage />} />
      </Routes>,
      "/bots/new?search=s1",
    );
    expect(await screen.findByText(/From your saved search “Analyst in Springfield”/)).toBeInTheDocument();
    expect(await screen.findByLabelText("Your bot")).toHaveTextContent(/data analyst/);
    expect(screen.getByLabelText("Your bot")).toHaveTextContent(/Springfield, IL/);
    expect(screen.getByRole("link", { name: /Find/ })).toHaveAttribute("href", "/find");
  });
});

describe("the one Today", () => {
  it("holds Getting started (with Make your first bot), the finds and what needs you", async () => {
    routes["/v1/onboarding"] = {
      welcome: { step: 4, done: true },
      checklist_hidden: false,
      items: [
        { key: "resume", done: true, required: true },
        { key: "profile", done: false, required: true },
        { key: "first_bot", done: false, required: true },
      ],
      required_done: 1,
      required_total: 3,
    };
    routes["/v1/notify/today"] = {
      headline: "",
      counts: { new: 9, great: 2, filtered: 0, to_review: 9 },
      needs_you: [],
      top: [{ id: "f1", title: "Service Desk Analyst", company: "Blue Harbor Co", fit: 8, band: "best", source: "lever", why: ["Title matches"] }],
    };
    routes["/v1/actions/needs-you"] = {
      count: 2,
      items: [
        { kind: "results", title: "9 found jobs to look at", detail: "Save or skip them.", count: 9 },
        { kind: "email", title: "2 email updates", detail: "Look them over in Email updates.", count: 2 },
      ],
    };
    wrap(<TodayCard />, "/jobs");
    const today = await screen.findByRole("region", { name: "Today" });
    // One count (spec 050), worded like Needs you and the list it opens.
    expect(within(today).getByText("9 found jobs to look at")).toBeInTheDocument();
    expect(await within(today).findByTestId("getting-started")).toBeInTheDocument();
    expect(within(today).getByRole("link", { name: "Make your first bot" })).toHaveAttribute("href", "/bots/new");
    expect(within(today).getByText("Service Desk Analyst")).toBeInTheDocument();
    expect(within(today).getByRole("link", { name: /See all 9 in Find/ })).toHaveAttribute(
      "href",
      "/find/results?status=new",
    );
    // New finds already list them: Needs you doesn't say it twice.
    expect(await within(today).findByText("2 email updates")).toBeInTheDocument();
    expect(within(today).getAllByText("9 found jobs to look at")).toHaveLength(1);
    expect(within(today).queryByRole("link", { name: /Look/ })).not.toBeInTheDocument();
    // One Today: no second card beside it.
    expect(screen.getAllByRole("region", { name: "Today" })).toHaveLength(1);
  });

  it("Find no longer shows Today or Getting started (spec 061: they live on Today)", async () => {
    routes["/v1/notify/today"] = {
      headline: "",
      counts: { new: 1, great: 1, filtered: 0 },
      needs_you: [],
      top: [{ id: "f1", title: "IT Technician", company: "Maplewood Schools", fit: 9, band: "best", source: "lever", why: [] }],
    };
    wrap(<FindPage view="results" />, "/find/results");
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Today" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("getting-started")).not.toBeInTheDocument();
  });
});

describe("Me", () => {
  it("lists where each part about you lives, résumé types included", () => {
    wrap(<MePage />, "/me");
    expect(screen.getByRole("heading", { level: 1, name: "Me" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Résumés/ })).toHaveAttribute("href", "/me/resumes");
    expect(screen.getByRole("link", { name: /^Profile/ })).toHaveAttribute("href", "/me/profile");
    // Smart boost is off here, so no Tailored résumé and letter (066).
    expect(screen.queryByRole("link", { name: /Tailored résumé and letter/ })).toBeNull();
  });
});
