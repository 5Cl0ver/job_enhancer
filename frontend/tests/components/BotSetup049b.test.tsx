/**
 * Bot setup knows you (spec 049 B): "Titles you'd be good at" chips from the
 * résumé, the profile's place and currency prefilled, and Data credits in
 * Settings. Invented people, places and résumés.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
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
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import { BotEditor } from "@/components/bots/BotEditor";
import { AboutCard } from "@/components/settings/AboutCard";
import { prefillPlace, toggleTitle, type Bot, type BotSetup } from "@/lib/bots";

const SETUP: BotSetup = {
  titles: [
    { title: "Registered Nurse", why: "You were a Registered Nurse", occupation: "29-1141.00" },
    { title: "Charge Nurse", why: "Same work as your Registered Nurse", occupation: "29-1141.00" },
    {
      title: "ICU Nurse",
      why: "Close to your work as a Registered Nurse; 11 of your skills fit",
      occupation: "29-1141.03",
    },
  ],
  place: { text: "Maplecrest, ON", city: "Maplecrest", region: "ON", country: "CA" },
  currency: "CAD",
  resume: { id: "r1", filename: "dana.pdf", master: true },
  years: 10.8,
};

let routes: Record<string, unknown> = {};

function Where() {
  const loc = useLocation();
  return <span data-testid="where">{loc.pathname}</span>;
}

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <Routes>
          <Route path="*" element={<>{ui}<Where /></>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  routes = {
    "/v1/scout/tracks": [],
    "/v1/bots/title-suggestions": SETUP,
    // 049 D: place and pay are the profile's, shown, never copied in.
    "/v1/users/me/looking-for": {
      min_pay: null,
      search_place: null,
      search_radius: 25,
      search_radius_unit: "mi",
      remote_rule: "any",
      avoid_words: [],
      skip_companies: [],
      address_place: { text: "Maplecrest, ON", country: "CA" },
      place: { text: "Maplecrest, ON", country: "CA" },
      pay_words: null,
      where_words: "Maplecrest, ON (CA), within 25 mi, or remote",
      skills: [],
    },
    "/v1/about/credits": [
      {
        name: "O*NET® 31.0 Database",
        text: "This app includes information from the O*NET® 31.0 Database by the U.S. Department of Labor.",
        license: "CC BY 4.0",
        license_url: "https://creativecommons.org/licenses/by/4.0/",
        url: "https://www.onetcenter.org/database.html",
      },
    ],
  };
  get.mockImplementation((path: string) => Promise.resolve(routes[path.split("?")[0]]));
});

describe("toggleTitle / prefillPlace", () => {
  it("a tap adds a title, a second tap takes it off (any case)", () => {
    expect(toggleTitle([], "Charge Nurse")).toEqual(["Charge Nurse"]);
    expect(toggleTitle(["charge nurse", "ICU Nurse"], "Charge Nurse")).toEqual(["ICU Nurse"]);
  });

  it("the profile's place fills in only when the bot has none", () => {
    expect(prefillPlace(null, SETUP.place)).toEqual(SETUP.place);
    const own = { text: "Pinehaven", country: "US" };
    expect(prefillPlace(own, SETUP.place)).toBe(own);
    expect(prefillPlace(null, { country: null })).toBeNull();
  });
});

describe("New bot knows you", () => {
  it("shows title ideas with why, from the master résumé", async () => {
    wrap(<BotEditor />);
    const ideas = await screen.findByRole("region", { name: "Titles you'd be good at" });
    expect(ideas).toHaveTextContent("From your Main résumé (dana.pdf)");
    expect(screen.getByRole("button", { name: /Charge Nurse/ })).toHaveTextContent(
      "Same work as your Registered Nurse",
    );
    expect(screen.getByRole("button", { name: /ICU Nurse/ })).toHaveAttribute("aria-pressed", "false");
  });

  it("shows the profile's place; its own pay starts in the profile's currency", async () => {
    const user = userEvent.setup();
    wrap(<BotEditor />);
    await waitFor(() =>
      expect(screen.getByRole("list", { name: "Bot settings" })).toHaveTextContent(/within 25 mi of Maplecrest, ON or remote/i),
    );
    await user.click(screen.getByRole("button", { name: /^Pay/ }));
    await user.click(screen.getByRole("button", { name: "Change for this bot only" }));
    await user.type(screen.getByLabelText(/At least/), "60000");
    expect(screen.getByLabelText("Currency")).toHaveValue("CAD");
  });

  it("tapping chips picks titles; Start makes a type named after the first", async () => {
    post.mockImplementation((path: string) =>
      Promise.resolve(
        path === "/v1/scout/tracks"
          ? { id: "t5", name: "Charge Nurse", target_titles: ["Charge Nurse", "ICU Nurse"] }
          : path === "/v1/bots"
            ? ({ id: "b5" } as Bot)
            : { id: "r5" },
      ),
    );
    const user = userEvent.setup();
    wrap(<BotEditor />);
    const start = await screen.findByRole("button", { name: /Start/ });
    expect(start).toBeDisabled();

    const ideas = within(await screen.findByRole("region", { name: "Titles you'd be good at" }));
    const idea = (name: RegExp) => ideas.getByRole("button", { name });
    await user.click(idea(/Charge Nurse/));
    await user.click(idea(/ICU Nurse/));
    expect(idea(/Charge Nurse/)).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("list", { name: "Titles" })).toHaveTextContent(/Charge Nurse.*ICU Nurse/);
    // A second tap takes one off.
    await user.click(idea(/ICU Nurse/));
    expect(idea(/ICU Nurse/)).toHaveAttribute("aria-pressed", "false");
    await user.click(idea(/ICU Nurse/));

    await user.click(start);
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/bots/runs/r5"));
    expect(post.mock.calls[0]).toEqual([
      "/v1/scout/tracks",
      expect.objectContaining({ name: "Charge Nurse", target_titles: ["Charge Nurse", "ICU Nurse"] }),
    ]);
    expect(post.mock.calls[1][1]).toMatchObject({
      resume_track_id: "t5",
      titles: ["Charge Nurse", "ICU Nurse"],
      // The profile's place is used, not copied into the bot (049 D).
      place: null,
    });
  });

  it("no résumé: one line says where to add it", async () => {
    routes["/v1/bots/title-suggestions"] = { ...SETUP, titles: [], resume: null };
    wrap(<BotEditor />);
    const link = await screen.findByRole("link", { name: "Add résumé" });
    expect(link).toHaveAttribute("href", "/me/resumes");
    expect(screen.queryByRole("region", { name: "Titles you'd be good at" })).toBeNull();
  });

  it("editing a bot keeps its own place", async () => {
    const mine = {
      id: "b1",
      name: "Nights",
      resume_track_id: "t1",
      titles: ["Staff Nurse"],
      place: { text: "Pinehaven", country: "US" },
      radius: 10,
      radius_unit: "mi",
      remote: "no",
      min_pay: null,
      posted_within_days: 7,
      sources: { feeds: true, apis: true, indeed: false, ziprecruiter: false, linkedin: false },
      limits: {},
      schedule: { mode: "off" },
      paused: false,
      rules: { exclude: [], skip_companies: [], dismissed: [] },
      status: "idle",
      next_run_at: null,
      last_run: null,
      created_at: "",
      updated_at: "",
    } as unknown as Bot;
    wrap(<BotEditor bot={mine} />);
    await screen.findByRole("region", { name: "Titles you'd be good at" });
    expect(screen.getByRole("list", { name: "Bot settings" })).toHaveTextContent(/within 10 mi of Pinehaven, on-site only/i);
    expect(get).toHaveBeenCalledWith("/v1/bots/title-suggestions?resume_type_id=t1");
  });
});

describe("Settings › About", () => {
  it("credits O*NET with its license", async () => {
    wrap(<AboutCard />);
    expect(await screen.findByText(/O\*NET® 31.0 Database by the U.S. Department of Labor/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "CC BY 4.0" })).toHaveAttribute(
      "href",
      "https://creativecommons.org/licenses/by/4.0/",
    );
  });
});
