/**
 * Each setting in one place (spec 049 D): "What I'm looking for" is edited
 * under Me; a bot shows "Uses your profile: … · Change for this bot only" and
 * can go back to the profile; a résumé type's pay is an override too.
 * Invented places and companies only.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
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
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import { BotEditor } from "@/components/bots/BotEditor";
import { LookingForCard } from "@/components/settings/LookingForCard";
import type { LookingFor } from "@/hooks/useLookingFor";
import { inUse, undoOf, type Bot } from "@/lib/bots";
import type { Track } from "@/lib/scout";

const PREFS: LookingFor = {
  min_pay: { amount: 50000, currency: "USD", period: "year" },
  search_place: null,
  search_radius: 25,
  search_radius_unit: "mi",
  remote_rule: "any",
  avoid_words: ["Senior"],
  skip_companies: ["Bramble Co"],
  address_place: { text: "Maplecrest, TX", country: "US" },
  place: { text: "Maplecrest, TX", country: "US" },
  pay_words: "50,000 USD a year",
  where_words: "Maplecrest, TX (US), within 25 mi, or remote",
  skills: ["Excel"],
};

const TRACK: Track = {
  id: "t1",
  name: "IT Support",
  target_titles: ["IT Support Specialist"],
  key_skills: [],
  skip_rules: { degree_only: false, max_years: null, exclude: [] },
  min_pay: null,
  levels: ["entry", "mid"],
  level_words: null,
  resume_id: null,
  resume_filename: null,
  notes: null,
  sort_order: 0,
  job_count: 0,
  created_at: "",
  updated_at: "",
} as Track;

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
  get.mockImplementation((path: string) => {
    if (path === "/v1/users/me/looking-for") return Promise.resolve(PREFS);
    if (path === "/v1/scout/tracks") return Promise.resolve([TRACK]);
    return Promise.resolve([]);
  });
});

describe("What I'm looking for (Me)", () => {
  it("edits pay, place, words and companies in one place", async () => {
    put.mockImplementation((_p: string, body: object) => Promise.resolve({ ...PREFS, ...body }));
    const user = userEvent.setup();
    wrap(<LookingForCard />);
    const pay = await screen.findByLabelText("Minimum pay");
    expect(pay).toHaveValue(50000);
    expect(screen.getByText("Empty: your address (Maplecrest, TX).")).toBeInTheDocument();
    await user.clear(pay);
    await user.type(pay, "4000");
    await user.clear(screen.getByLabelText("Currency"));
    await user.type(screen.getByLabelText("Currency"), "eur");
    await user.selectOptions(screen.getByLabelText("Per"), "month");
    await user.click(screen.getByRole("button", { name: "Remote only" }));
    await user.clear(screen.getByLabelText("Skip jobs with these words"));
    await user.type(screen.getByLabelText("Skip jobs with these words"), "Senior, Lead");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put).toHaveBeenCalledWith("/v1/users/me/looking-for", {
      min_pay: { amount: 4000, currency: "EUR", period: "month" },
      search_place: null,
      search_radius: 25,
      search_radius_unit: "mi",
      remote_rule: "only",
      avoid_words: ["Senior", "Lead"],
      skip_companies: ["Bramble Co"],
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Saved");
  });
});

describe("Bot editor: overrides only", () => {
  it("a new bot uses the profile; change for this bot only, then back", async () => {
    const user = userEvent.setup();
    wrap(<BotEditor />);
    await user.click(await screen.findByRole("button", { name: /IT Support/ }));
    const sentence = screen.getByRole("list", { name: "Bot settings" });
    await waitFor(() => expect(sentence).toHaveTextContent(/within 25 mi of Maplecrest, TX or remote/i));
    await waitFor(() => expect(sentence).toHaveTextContent("At least $50,000 a year"));

    await user.click(screen.getByRole("button", { name: /^Pay/ }));
    expect(screen.getByText(/Uses your profile:/)).toHaveTextContent(
      "Uses your profile: $50,000 a year",
    );
    expect(screen.getByRole("link", { name: "Change it everywhere" })).toHaveAttribute(
      "href",
      "/me/profile#looking-for",
    );
    await user.click(screen.getByRole("button", { name: "Change for this bot only" }));
    const amount = screen.getByLabelText("At least (0 = any pay)");
    expect(amount).toHaveValue(50000);
    await user.clear(amount);
    await user.type(amount, "60000");
    expect(sentence).toHaveTextContent("At least $60,000 a year");
    await user.click(screen.getByRole("button", { name: "Use your profile instead" }));
    expect(sentence).toHaveTextContent("At least $50,000 a year");

    post.mockImplementation((path: string) =>
      Promise.resolve(path === "/v1/bots" ? { id: "b9" } : { id: "r9" }),
    );
    await user.click(screen.getByRole("button", { name: /Start/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/bots", expect.anything()));
    const body = post.mock.calls.find((c) => c[0] === "/v1/bots")![1];
    // Nothing copied: the bot keeps using the profile.
    expect(body).toMatchObject({ min_pay: null, place: null, radius: null, remote: null });
  });

  it("place: change for this bot only copies the profile's, then edits", async () => {
    const user = userEvent.setup();
    wrap(<BotEditor />);
    await user.click(await screen.findByRole("button", { name: /IT Support/ }));
    await user.click(await screen.findByRole("button", { name: /^Where/ }));
    expect(screen.getByText(/Uses your profile:/)).toHaveTextContent(
      "Maplecrest, TX (US), within 25 mi, or remote",
    );
    await user.click(screen.getByRole("button", { name: "Change for this bot only" }));
    expect(screen.getByLabelText("Place")).toHaveValue("Maplecrest, TX");
    await user.click(screen.getByRole("button", { name: "Remote only" }));
    expect(screen.getByRole("list", { name: "Bot settings" })).toHaveTextContent(/remote only/i);
  });

  it("undo of letting a profile word through takes back only this bot's allow", () => {
    const b = { min_pay: null, radius: null, remote: "any", titles: [], rules: { exclude: [], skip_companies: [], dismissed: [], allow: [] } } as unknown as Bot;
    expect(undoOf({ kind: "unexclude_word", value: "Senior" }, b, null)).toEqual({
      rule: { kind: "unallow_word", value: "Senior" },
    });
    const own = { ...b, rules: { ...b.rules!, exclude: ["senior"] } } as Bot;
    expect(undoOf({ kind: "unexclude_word", value: "Senior" }, own, null)).toEqual({
      rule: { kind: "exclude_word", value: "Senior" },
    });
  });

  it("an edited bot shows each part it doesn't set from the profile", async () => {
    const mine = {
      id: "b1",
      name: "Near home",
      resume_track_id: "t1",
      titles: [],
      place: { text: "Riverbend, OR" },
      radius: null,
      radius_unit: "mi",
      remote: null,
      min_pay: null,
      posted_within_days: 7,
      sources: { remotive: true },
      limits: {},
      schedule: { mode: "off" },
      paused: false,
      status: "idle",
      next_run_at: null,
      last_run: null,
      created_at: "",
      updated_at: "",
    } as unknown as Bot;
    wrap(<BotEditor bot={mine} />);
    await waitFor(() =>
      expect(screen.getByRole("list", { name: "Bot settings" })).toHaveTextContent(/within 25 mi of Riverbend, OR or remote/i,
      ),
    );
  });

  it("a bot's list view shows what it really uses", () => {
    const b = {
      place: null,
      radius: null,
      radius_unit: "mi",
      remote: null,
      min_pay: null,
      effective: {
        min_pay: PREFS.min_pay,
        min_pay_from: "profile",
        place: PREFS.place,
        place_from: "profile",
        radius: 25,
        radius_unit: "mi",
        radius_from: "profile",
        remote: "any",
        remote_from: "profile",
        avoid_words: [],
        skip_companies: [],
      },
    } as unknown as Bot;
    expect(inUse(b)).toEqual({
      place: PREFS.place,
      radius: 25,
      radius_unit: "mi",
      remote: "any",
      min_pay: PREFS.min_pay,
    });
  });
});
