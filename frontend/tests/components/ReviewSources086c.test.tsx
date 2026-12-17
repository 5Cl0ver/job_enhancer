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

import { ReviewSourcesCard } from "@/components/admin/ReviewSourcesCard";

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ReviewSourcesCard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  put.mockReset();
});

describe("ReviewSourcesCard (spec 086 C)", () => {
  it("shows the owner's default pilot and changes the mode with the admin PUT", async () => {
    get.mockResolvedValue({ on: true, setting: { mode: "pilot", pilot_users: [], ai: "on" } });
    put.mockResolvedValue({ setting: { mode: "on", pilot_users: [], ai: "on" } });
    renderCard();
    expect(await screen.findByText("You (the owner) and the pilot users get Review this application.")).toBeTruthy();
    expect(get).toHaveBeenCalledWith("/v1/review/switch");
    fireEvent.click(screen.getByRole("radio", { name: "On" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/v1/review/switch", { mode: "on" }));
    expect(await screen.findByText("Everyone gets Review this application.")).toBeTruthy();
  });

  it("shows nothing when the reply has no setting (not the admin)", async () => {
    get.mockResolvedValue({ on: false });
    const { container } = renderCard();
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
