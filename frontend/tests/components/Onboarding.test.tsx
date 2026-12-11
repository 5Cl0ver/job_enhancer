import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Welcome, Getting started and the ⓘ bubbles (spec 019 part B). Invented data.
const get = vi.fn();
const post = vi.fn();
const put = vi.fn();
const patch = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    put: (...a: unknown[]) => put(...a),
    patch: (...a: unknown[]) => patch(...a),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

let phone = false;
vi.mock("@/hooks/useIsPhone", () => ({ useIsPhone: () => phone }));

import WelcomePage from "@/routes/WelcomePage";
import { GettingStarted } from "@/components/onboarding/GettingStarted";
import { PIECES, READ_FAILED } from "@/components/onboarding/ResumeStep";
import { clampStep } from "@/lib/welcome";
import { InfoBubble } from "@/components/common/InfoBubble";
import { HELP } from "@/lib/help";
import type { Onboarding } from "@/hooks/useOnboarding";

function state(over: Partial<Onboarding> = {}, done: string[] = []): Onboarding {
  const keys = ["resume", "profile", "first_bot", "job_catcher", "first_job", "email", "claude"] as const;
  const items = keys.map((key, i) => ({
    key,
    done: done.includes(key),
    required: i < 5,
  }));
  return {
    welcome: { step: 0, done: false },
    checklist_hidden: false,
    items,
    required_done: items.filter((i) => i.required && i.done).length,
    required_total: 5,
    ...over,
  };
}

let onboarding: Onboarding;
let resumes: { id: string; filename: string; is_active: boolean }[];
let profile: Record<string, string | null>;

function routes(path: string) {
  if (path === "/v1/onboarding") return Promise.resolve(onboarding);
  if (path === "/v1/ai/resumes") return Promise.resolve(resumes);
  if (path === "/v1/users/me/application-profile") return Promise.resolve(profile);
  if (path === "/v1/users/me/looking-for")
    return Promise.resolve({ min_pay: null, search_place: null, search_radius: null, search_radius_unit: "mi", remote_rule: "any", avoid_words: [], skip_companies: [], address_place: null, place: null, pay_words: null, where_words: null, skills: [] });
  if (path.startsWith("/v1/bots/title-suggestions"))
    return Promise.resolve({ titles: [{ title: "Help Desk Analyst", why: "Your last job", occupation: null }], place: {}, currency: "USD", resume: { id: "r1", filename: "wren.pdf", master: true }, years: 2 });
  if (path === "/v1/extension/latest")
    return Promise.resolve({ version: "0.65.0", notes: "", download_url: "https://example.com/jc.zip" });
  if (path.endsWith("/details"))
    return Promise.resolve({ resume_id: "r1", filename: "wren.pdf", read: true, work: [{}, {}, {}], education: [{}], skills: [], certifications: [], websites: [] });
  return Promise.reject(new Error(`unexpected GET ${path}`));
}

function wrap(ui: React.ReactElement, at = "/welcome") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="/welcome" element={ui} />
          <Route path="/" element={<p>The app</p>} />
          <Route path="/today" element={<p>Today page</p>} />
          <Route path="/search" element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  phone = false;
  onboarding = state();
  resumes = [];
  profile = { first_name: null };
  get.mockReset().mockImplementation(routes);
  post.mockReset();
  put.mockReset().mockImplementation((_p: string, body: object) => Promise.resolve(body));
  patch.mockReset().mockImplementation((_p: string, body: Record<string, unknown>) => {
    if (typeof body.welcome_step === "number") onboarding.welcome.step = body.welcome_step;
    if (body.welcome_done !== undefined) onboarding.welcome.done = !!body.welcome_done;
    if (body.checklist_hidden !== undefined) onboarding.checklist_hidden = !!body.checklist_hidden;
    return Promise.resolve({ ...onboarding });
  });
});

describe("Welcome", () => {
  it("opens on how it fits: the four pieces, the résumé, and 1 of 3", async () => {
    wrap(<WelcomePage />);
    expect(
      await screen.findByRole("heading", { level: 1, name: /Apply faster, and it gets faster every time/ }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Step 1 of 3")).toBeInTheDocument();
    expect(PIECES).toHaveLength(4);
    for (const piece of PIECES) expect(screen.getByText(piece.title)).toBeInTheDocument();
    expect(screen.getByText("Your Main résumé")).toBeInTheDocument();
    expect(screen.getByText("Smart boost, if you want it")).toBeInTheDocument();
    // The file box's own label (spec 054, 070 C): the box itself is reachable.
    expect(await screen.findByLabelText("Résumé file")).toBeInTheDocument();
    expect(screen.getByText("Upload my résumé")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^I.ll do it later$/i }));
    expect(await screen.findByRole("heading", { level: 1, name: "What you want" })).toBeInTheDocument();
    expect(screen.getByLabelText("Step 2 of 3")).toBeInTheDocument();
    expect(patch).toHaveBeenCalledWith("/v1/onboarding", { welcome_step: 2 });
  });

  it("Skip finishes the Welcome and lands in the app", async () => {
    wrap(<WelcomePage />);
    await userEvent.click(await screen.findByRole("button", { name: /skip, do it later/i }));
    expect(patch).toHaveBeenCalledWith("/v1/onboarding", { welcome_done: true });
    expect(await screen.findByText("The app")).toBeInTheDocument();
  });

  it("reads the résumé, then Looks right saves the profile and marks it checked", async () => {
    resumes = [{ id: "r1", filename: "wren.pdf", is_active: true }];
    post.mockImplementation((path: string) =>
      path.endsWith("/from-resume")
        ? Promise.resolve({ profile: { first_name: "Wren", last_name: "Tester", phone: null, city: "Austin", state: "TX", linkedin_url: null }, filled: ["first_name"] })
        : Promise.resolve({ resume_id: "r1", filename: "wren.pdf", read: true, work: [{}, {}, {}], education: [{}], skills: [], certifications: [], websites: [] }),
    );
    wrap(<WelcomePage />, "/welcome?step=1");
    const first = await screen.findByLabelText("First name");
    expect(first).toHaveValue("Wren");
    expect(await screen.findByTestId("welcome-found")).toHaveTextContent("3 jobs and 1 school");
    await userEvent.clear(screen.getByLabelText("City"));
    await userEvent.type(screen.getByLabelText("City"), "Denver");
    await userEvent.click(screen.getByRole("button", { name: "Looks right" }));
    // Only what was changed here is sent: nothing else is overwritten.
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith("/v1/users/me/application-profile", { city: "Denver" }),
    );
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/v1/onboarding", { profile_reviewed: true, welcome_step: 2 }),
    );
    expect(await screen.findByRole("heading", { name: "What you want" })).toBeInTheDocument();
  });

  it("when reading fails, says so and still shows the form", async () => {
    resumes = [{ id: "r1", filename: "wren.pdf", is_active: true }];
    post.mockRejectedValue(new Error("down"));
    wrap(<WelcomePage />, "/welcome?step=1");
    expect(await screen.findByText(READ_FAILED)).toBeInTheDocument();
    expect(screen.getByLabelText("First name")).toHaveValue("");
  });

  it("a saved profile survives a résumé that can't be read", async () => {
    resumes = [{ id: "r1", filename: "wren.pdf", is_active: true }];
    profile = { first_name: "Wren", last_name: "Tester", phone: "555-010-0199", city: "Austin", state: "TX", linkedin_url: null };
    post.mockRejectedValue(new Error("down"));
    wrap(<WelcomePage />, "/welcome?step=1");
    // A profile already filled in isn't read again: it's shown as it is.
    expect(await screen.findByLabelText("First name")).toHaveValue("Wren");
    expect(post).not.toHaveBeenCalledWith("/v1/users/me/application-profile/from-resume", expect.anything());
    await userEvent.click(screen.getByRole("button", { name: "Looks right" }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/v1/onboarding", { profile_reviewed: true, welcome_step: 2 }),
    );
    expect(put).not.toHaveBeenCalled();
  });

  it("when setup can't load, offers Try again and Skip", async () => {
    get.mockImplementation((path: string) =>
      path === "/v1/onboarding" ? Promise.reject(new Error("down")) : routes(path),
    );
    wrap(<WelcomePage />);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /skip, do it later/i })).toBeInTheDocument();
  });

  it("step 2 saves only what was changed: where and pay", async () => {
    wrap(<WelcomePage />, "/welcome?step=2");
    expect(await screen.findByRole("heading", { name: "What you want" })).toBeInTheDocument();
    // Titles from the résumé, as tap chips.
    expect(await screen.findByRole("button", { name: /Help Desk Analyst/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Remote only" }));
    await userEvent.type(screen.getByLabelText(/the least you.d take/i), "25");
    await userEvent.selectOptions(screen.getByLabelText("Per"), "hour");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith("/v1/users/me/looking-for", {
        remote_rule: "only",
        min_pay: { amount: 25, currency: "USD", period: "hour" },
      }),
    );
    expect(await screen.findByRole("heading", { name: "Get Job Catcher" })).toBeInTheDocument();
  });

  it("step 2 with nothing changed sends nothing", async () => {
    wrap(<WelcomePage />, "/welcome?step=2");
    await userEvent.click(await screen.findByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: "Get Job Catcher" })).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
  });

  it("step 3: one download, three steps, and Inbox and Claude as Not now rows", async () => {
    wrap(<WelcomePage />, "/welcome?step=3");
    expect(await screen.findByRole("heading", { name: "Get Job Catcher" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /download job catcher/i })).toHaveLength(1);
    expect(within(screen.getByRole("list", { name: "Then" })).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("Inbox")).toBeInTheDocument();
    expect(screen.getByText("Claude")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Not now" })).toHaveLength(2);
  });

  it("on a phone the Job Catcher step offers to send the link", async () => {
    phone = true;
    wrap(<WelcomePage />, "/welcome?step=3");
    expect(await screen.findByText(/runs in Chrome on a computer/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /copy link/i })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /download job catcher/i })).not.toBeInTheDocument();
  });

  it("shows Connected when Job Catcher signs in", async () => {
    onboarding = state({}, ["job_catcher"]);
    wrap(<WelcomePage />, "/welcome?step=3");
    expect(await screen.findByText(/connected ✓/i)).toBeInTheDocument();
  });

  it("Back goes to the step before; Finish lands on Today", async () => {
    wrap(<WelcomePage />, "/welcome?step=3");
    await userEvent.click(await screen.findByRole("button", { name: "Back" }));
    expect(await screen.findByRole("heading", { name: "What you want" })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Next" }));
    await userEvent.click(await screen.findByRole("button", { name: "Finish" }));
    expect(patch).toHaveBeenCalledWith("/v1/onboarding", { welcome_step: 3, welcome_done: true });
    expect(await screen.findByText("Today page")).toBeInTheDocument();
  });

  it("an old saved step (the four-step Welcome's 4) opens the last step", async () => {
    onboarding = state({ welcome: { step: 4, done: false } });
    wrap(<WelcomePage />);
    expect(await screen.findByRole("heading", { name: "Get Job Catcher" })).toBeInTheDocument();
    expect(screen.getByLabelText("Step 3 of 3")).toBeInTheDocument();
  });

  it("an old ?step= link past the end opens the last step", async () => {
    wrap(<WelcomePage />, "/welcome?step=4");
    expect(await screen.findByRole("heading", { name: "Get Job Catcher" })).toBeInTheDocument();
  });

  it("clamps any step into 1–3", () => {
    expect([0, 1, 2, 3, 4, 9, -1, Number.NaN, "2", "x", null].map(clampStep)).toEqual([
      1, 1, 2, 3, 3, 3, 1, 1, 2, 1, 1,
    ]);
  });
});

describe("Getting started", () => {
  it("shows progress, the next item first, and optional items", async () => {
    onboarding = state({}, ["resume"]);
    wrap(<GettingStarted />, "/search");
    const card = await screen.findByTestId("getting-started");
    expect(within(card).getByText("1 of 5 done")).toBeInTheDocument();
    const next = within(card).getByRole("link", { name: "Check your profile" });
    expect(next).toHaveClass("font-medium");
    expect(next).toHaveAttribute("href", "/me/profile#profile");
    expect(within(card).getAllByText("Optional")).toHaveLength(2);
    expect(within(card).getByRole("link", { name: "Add your résumé, done" })).toBeInTheDocument();
    // Spec 049: making a bot is part of getting started.
    expect(within(card).getByRole("link", { name: "Make your first bot" })).toHaveAttribute(
      "href",
      "/bots/new",
    );
    expect(within(card).getByRole("link", { name: "Save your first job" })).toHaveAttribute(
      "href",
      "/find/boards",
    );
  });

  it("I'm all set hides it", async () => {
    wrap(<GettingStarted />, "/search");
    await userEvent.click(await screen.findByRole("button", { name: /getting started options/i }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /i'm all set/i }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/v1/onboarding", { checklist_hidden: true }));
    await waitFor(() => expect(screen.queryByTestId("getting-started")).not.toBeInTheDocument());
  });

  it("is gone once everything required is done, even with optional ones left", async () => {
    onboarding = state({}, ["resume", "profile", "first_bot", "job_catcher", "first_job"]);
    wrap(<GettingStarted />, "/search");
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByTestId("getting-started")).not.toBeInTheDocument();
  });
});

describe("ⓘ bubbles", () => {
  it("opens on click with what, why and needs, and Esc closes it", async () => {
    wrap(<InfoBubble topic="jobCatcher" />, "/search");
    const button = screen.getByRole("button", { name: "About Job Catcher" });
    await userEvent.click(button);
    const bubble = await screen.findByRole("dialog");
    expect(bubble).toHaveTextContent(HELP.jobCatcher.what);
    expect(bubble).toHaveTextContent(HELP.jobCatcher.why);
    expect(bubble).toHaveTextContent("Phones can't run it");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("every bubble has what and why, in plain words", () => {
    for (const help of Object.values(HELP)) {
      expect(help.what.length).toBeGreaterThan(10);
      expect(help.why.length).toBeGreaterThan(10);
      const text = Object.values(help).join(" ");
      expect(text).not.toMatch(/\b(IMAP|MCP|OAuth|API|LLM)\b/);
    }
  });
});

describe("the front door", () => {
  it("opens the Welcome for a new account, and the app once it's done", async () => {
    const { Home } = await import("@/router");
    const at = (done: boolean) => {
      onboarding = state({ welcome: { step: 1, done } });
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      return render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={["/"]}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/welcome" element={<p>Welcome page</p>} />
              <Route path="/today" element={<p>Today page</p>} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    };
    const first = at(false);
    expect(await screen.findByText("Welcome page")).toBeInTheDocument();
    first.unmount();
    at(true);
    // Spec 049/061: Today is the first area, on any screen.
    expect(await screen.findByText("Today page")).toBeInTheDocument();
    // The whole router loads cold here: slow on a busy machine.
  }, 20_000);
});
