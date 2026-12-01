import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const patch = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: vi.fn(),
    put: vi.fn(),
    patch: (...a: unknown[]) => patch(...a),
    delete: vi.fn(),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { SmartBoostCard } from "@/components/settings/SmartBoostCard";

const state = (extra = {}) => ({
  on: false,
  consented_at: null,
  caps_left: { titles: 5, look: 10, answer: 20, reword: 30 },
  available: true,
  ...extra,
});

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SmartBoostCard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  patch.mockReset();
});

describe("Smart boost switch (049 I)", () => {
  it("is off by default and says what is sent to NVIDIA", async () => {
    get.mockResolvedValue(state());
    wrap();
    const sw = await screen.findByRole("switch", { name: "Smart boost" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(/sent to NVIDIA/)).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith("/v1/me/smart-boost");
  });

  it("turns on with one tap", async () => {
    get.mockResolvedValue(state());
    patch.mockResolvedValue(state({ on: true, consented_at: "2026-12-01T10:00:00Z" }));
    wrap();
    await userEvent.click(await screen.findByRole("switch", { name: "Smart boost" }));
    expect(patch).toHaveBeenCalledWith("/v1/me/smart-boost", { on: true });
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Smart boost" })).toHaveAttribute(
        "aria-checked",
        "true",
      ),
    );
  });

  it("is greyed when the server has no AI set up", async () => {
    get.mockResolvedValue(state({ available: false }));
    wrap();
    expect(await screen.findByRole("switch", { name: "Smart boost" })).toBeDisabled();
    expect(screen.getByText(/Not set up/)).toBeInTheDocument();
  });
});
