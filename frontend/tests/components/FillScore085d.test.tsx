import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const put = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    put: (...a: unknown[]) => put(...a),
  },
  ApiError: class extends Error {},
}));

import { FillScoreCard, knowHowSays, scoreSays } from "@/components/admin/FillScoreCard";

const day = (d: string, touched: number) => ({
  day: d,
  applications: 2,
  touched_mean: touched,
  touched_median: touched,
  kept_for_you_mean: 1,
  answer_known: 20,
  verified_rate: 0.9,
});

const SCORE = {
  days: 30,
  since: "2026-11-17",
  applications: 6,
  touched_mean: 2.5,
  systems: [
    {
      system: "icims",
      applications: 4,
      touched_mean: 3,
      kept_for_you_mean: 1,
      verified_rate: 0.75,
      drop: { today: 0.5, before: 0.9 },
      series: [day("2026-12-15", 2), day("2026-12-16", 4)],
    },
    { system: "workday", applications: 2, touched_mean: 1.5, kept_for_you_mean: 2, verified_rate: 0.95, drop: null, series: [day("2026-12-16", 1.5)] },
  ],
};

const HINT = { key: "workday:textarea:-", system: "workday", widget: "textarea", driver: null, held: 10, typed: 9, people: 4, share: 0.9, served: true, why: "" as const };
const KNOW_HOW = { enabled: false, blocked: [], min_people: 3, min_share: 0.6, days: 30, hints: [HINT] };

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <FillScoreCard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  put.mockReset();
  get.mockImplementation(async (url: string) => (url.startsWith("/v1/admin/fill-score") ? SCORE : KNOW_HOW));
});

describe("Boxes touched per application (085-D)", () => {
  it("says the score per system in words, flags a drop, and shows know-how off", async () => {
    renderCard();
    expect(await screen.findByText(scoreSays(SCORE.systems[0]))).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith("/v1/admin/fill-score?days=30");
    expect(screen.getByText(/Fill rate dropped today: 50% \(was 90%\)/)).toBeInTheDocument();
    expect(screen.getAllByText(/Fill rate dropped/)).toHaveLength(1);
    expect(screen.getByRole("img", { name: "icims: boxes touched per application, by day" })).toBeInTheDocument();
    expect(await screen.findByRole("switch", { name: "Share know-how" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Allow the hint workday:textarea:-" })).toBeDisabled();
  });

  it("turns know-how on with one PUT", async () => {
    put.mockResolvedValue({ ...KNOW_HOW, enabled: true });
    renderCard();
    fireEvent.click(await screen.findByRole("switch", { name: "Share know-how" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/v1/admin/fill-know-how", { enabled: true }));
  });

  it("words: the score and a hint's verdict", () => {
    expect(scoreSays(SCORE.systems[1])).toBe("1.5 boxes touched per application · 2 applications · 95% filled right · 2.0 kept for you");
    expect(scoreSays({ ...SCORE.systems[1], verified_rate: null })).toContain("nothing filled");
    expect(knowHowSays(HINT)).toBe("Shared · typed 9 of 10 held boxes · 4 people");
    expect(knowHowSays({ ...HINT, why: "too_few", people: 1 })).toBe("Waiting for 3 people · typed 9 of 10 held boxes · 1 person");
  });
});
