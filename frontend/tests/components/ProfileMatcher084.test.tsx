import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const put = vi.fn();
const post = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    put: (...a: unknown[]) => put(...a),
    post: (...a: unknown[]) => post(...a),
  },
  ApiError: class extends Error {},
}));

import { ProfileMatcherCard, agreeSays } from "@/components/admin/ProfileMatcherCard";

const PILOT = "11111111-2222-3333-4444-555555555555";
const OTHER = "66666666-7777-8888-9999-000000000000";

const VIEW = {
  setting: { mode: "off", pilot_users: [], ai: "off" },
  breaker: null,
  ai_today: { calls: 0 },
  data_version: "2026.12.14-1",
  shadow: { days: 7, totals: { pages: 0, boxes: 0, agree: 0, agree_rate: null }, systems: [] },
};

const SHADOW = {
  days: 7,
  totals: { pages: 5, boxes: 40, agree: 36, agree_rate: 0.9 },
  systems: [
    {
      system: "greenhouse",
      pages: 4,
      boxes: 30,
      agree: 27,
      agree_rate: 0.9,
      disagreements: [{ cleaned: "open relocat", legacy: null, field_key: "avail.relocate", count: 2 }],
    },
    { system: "workday", pages: 1, boxes: 10, agree: 9, agree_rate: 0.9, disagreements: [] },
  ],
};

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ProfileMatcherCard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  put.mockReset();
  post.mockReset();
});

describe("The answer matcher's admin card (084 FR-022)", () => {
  it("off: the mode, the AI switch off, no pilot box, nothing compared yet", async () => {
    get.mockResolvedValue(VIEW);
    renderCard();
    expect(await screen.findByRole("radio", { name: "Off" })).toHaveAttribute("aria-checked", "true");
    expect(get).toHaveBeenCalledWith("/v1/admin/profile-matcher");
    expect(screen.getByRole("switch", { name: "Matching help from the AI" })).not.toBeChecked();
    expect(screen.queryByLabelText("Pilot user ids")).not.toBeInTheDocument();
    expect(screen.getByText(/Rules 2026\.12\.14-1/)).toBeInTheDocument();
    expect(screen.getByText(/0 AI calls today/)).toBeInTheDocument();
    expect(screen.getByText("No shadow reports in the last 7 days.")).toBeInTheDocument();
  });

  it("changes the mode with one PUT", async () => {
    get.mockResolvedValue(VIEW);
    put.mockResolvedValue({ setting: { ...VIEW.setting, mode: "shadow" } });
    renderCard();
    fireEvent.click(await screen.findByRole("radio", { name: "Shadow" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/v1/admin/profile-matcher", { mode: "shadow" }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "Shadow" })).toHaveAttribute("aria-checked", "true"));
  });

  it("On (everyone) asks first: no PUT until Switch everyone on; Cancel sends nothing", async () => {
    get.mockResolvedValue(VIEW);
    put.mockResolvedValue({ setting: { ...VIEW.setting, mode: "on" } });
    renderCard();
    fireEvent.click(await screen.findByRole("radio", { name: "On" }));
    expect(put).not.toHaveBeenCalled();
    expect(screen.getByText(/Switch everyone with a career profile/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(put).not.toHaveBeenCalled();
    expect(screen.queryByText(/Switch everyone with a career profile/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "On" }));
    fireEvent.click(screen.getByRole("button", { name: "Switch everyone on" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/v1/admin/profile-matcher", { mode: "on" }));
  });

  it("pilot: shows the pilot users and saves a new list", async () => {
    get.mockResolvedValue({ ...VIEW, setting: { mode: "pilot", pilot_users: [PILOT], ai: "off" } });
    put.mockResolvedValue({ setting: { mode: "pilot", pilot_users: [PILOT, OTHER], ai: "off" } });
    renderCard();
    const box = await screen.findByLabelText("Pilot user ids");
    expect(box).toHaveValue(PILOT);
    expect(screen.getByRole("button", { name: "Save pilot users" })).toBeDisabled();
    fireEvent.change(box, { target: { value: "not-an-id" } });
    expect(screen.getByRole("button", { name: "Save pilot users" })).toBeDisabled();
    fireEvent.change(box, { target: { value: `${PILOT}, ${OTHER} ${PILOT}` } });
    fireEvent.click(screen.getByRole("button", { name: "Save pilot users" }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith("/v1/admin/profile-matcher", { pilot_users: [PILOT, OTHER] }),
    );
  });

  it("an unknown pilot id says so", async () => {
    get.mockResolvedValue({ ...VIEW, setting: { mode: "pilot", pilot_users: [], ai: "off" } });
    put.mockRejectedValue(new Error('{"code":"UNKNOWN_USER"}'));
    renderCard();
    fireEvent.change(await screen.findByLabelText("Pilot user ids"), { target: { value: PILOT } });
    fireEvent.click(screen.getByRole("button", { name: "Save pilot users" }));
    expect(await screen.findByText("One of these isn't a user.")).toBeInTheDocument();
  });

  it("turns the AI on with one PUT", async () => {
    get.mockResolvedValue(VIEW);
    put.mockResolvedValue({ setting: { ...VIEW.setting, ai: "on" } });
    renderCard();
    fireEvent.click(await screen.findByRole("switch", { name: "Matching help from the AI" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/v1/admin/profile-matcher", { ai: "on" }));
  });

  it("no key: the AI switch turns back and says why", async () => {
    get.mockResolvedValue(VIEW);
    put.mockRejectedValue(new Error('{"code":"NO_AI_KEY"}'));
    renderCard();
    const sw = await screen.findByRole("switch", { name: "Matching help from the AI" });
    fireEvent.click(sw);
    expect(await screen.findByText("No AI key is set on the server.")).toBeInTheDocument();
    await waitFor(() => expect(sw).not.toBeChecked());
  });

  it("an open breaker says why and until when, and Reset closes it", async () => {
    get.mockResolvedValue({
      ...VIEW,
      setting: { ...VIEW.setting, ai: "on" },
      breaker: { until: "2026-12-16T18:30:00Z", why: "auth" },
      ai_today: { calls: 12 },
    });
    post.mockResolvedValue({ breaker: null });
    renderCard();
    expect(await screen.findByText(/AI paused: the key was refused/)).toBeInTheDocument();
    expect(screen.getByText(/12 AI calls today/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/admin/profile-matcher/breaker/reset", {}));
    await waitFor(() => expect(screen.queryByText(/AI paused/)).not.toBeInTheDocument());
  });

  it("a closed breaker shows no Reset", async () => {
    get.mockResolvedValue({ ...VIEW, setting: { ...VIEW.setting, ai: "on" }, ai_today: { calls: 1 } });
    renderCard();
    expect(await screen.findByText(/1 AI call today/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset" })).not.toBeInTheDocument();
  });

  it("shadow: the summary per hiring system, with the wordings they disagree on", async () => {
    get.mockResolvedValue({ ...VIEW, setting: { ...VIEW.setting, mode: "shadow" }, shadow: SHADOW });
    renderCard();
    expect(await screen.findByText("greenhouse")).toBeInTheDocument();
    expect(screen.getByText("4 pages · 30 boxes · 90% agree")).toBeInTheDocument();
    expect(screen.getByText("workday")).toBeInTheDocument();
    expect(screen.getByText(/5 pages · 40 boxes · 90% agree/)).toBeInTheDocument();
    expect(screen.getByText(/"open relocat" · today: nothing → avail\.relocate · 2×/)).toBeInTheDocument();
  });

  it("says nothing compared, never a made-up rate", () => {
    expect(agreeSays({ pages: 1, boxes: 0, agree_rate: null })).toBe("1 page · 0 boxes · nothing compared");
    expect(agreeSays({ pages: 2, boxes: 3, agree_rate: 0.667 })).toBe("2 pages · 3 boxes · 67% agree");
  });
});
