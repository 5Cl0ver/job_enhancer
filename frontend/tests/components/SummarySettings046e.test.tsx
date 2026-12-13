import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const put = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    put: (...a: unknown[]) => put(...a),
    post: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
}));

import { SummarySettings } from "@/components/bots/SummarySettings";
import { deviceLabel } from "@/lib/push";

const PREFS = {
  time: "08:00",
  tz: "UTC",
  push_on: false,
  email_on: false,
  push_ready: false,
  email_ready: true,
  vapid_key: null,
  devices: 0,
};

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SummarySettings />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue(PREFS);
});

describe("Morning summary settings", () => {
  it("a channel the server hasn't set up says Coming soon, with no dead switch (spec 082)", async () => {
    wrap();
    expect(await screen.findByRole("switch", { name: /Email/ })).toBeEnabled();
    expect(screen.queryByRole("switch", { name: /Push on this device/ })).toBeNull();
    expect(screen.getByText("Push on this device")).toBeInTheDocument();
    expect(screen.getByText(/Coming soon|This browser can't get notifications/)).toBeInTheDocument();
  });

  it("email on, and the time in the user's own zone", async () => {
    put.mockResolvedValue({ ...PREFS, email_on: true });
    const user = userEvent.setup();
    wrap();
    await user.click(await screen.findByRole("switch", { name: /Email/ }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        "/v1/notify/prefs",
        expect.objectContaining({ email_on: true, tz: expect.any(String) }),
      ),
    );
    const time = screen.getByLabelText("Time");
    await user.clear(time);
    await user.type(time, "07:30");
    await user.tab();
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        "/v1/notify/prefs",
        expect.objectContaining({ time: "07:30" }),
      ),
    );
  });
});

describe("device label", () => {
  it("names the browser and system only", () => {
    expect(
      deviceLabel(
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
      ),
    ).toBe("Chrome on Android");
    expect(
      deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit Version/18.0 Safari/604.1"),
    ).toBe("Safari on iPhone");
  });
});
