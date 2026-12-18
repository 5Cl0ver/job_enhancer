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

import { FillMapsCard, mapSays, type SharedMap } from "@/components/admin/FillMapsCard";

const SETTING = { on: true, ai: true, setting: { mode: "pilot", pilot_users: [], ai: "on" } };
const MAPS: SharedMap[] = [
  { id: "m1", scope: "a site", label: "Town", key: "city", widget: "text", agree: 3, promoted: false, promotable: true, expired: false },
  { id: "m2", scope: "greenhouse", label: "Upload CV", key: "resume_file", widget: "file_input", agree: 4, promoted: false, promotable: false, expired: false },
  { id: "m3", scope: "a site", label: "Old", key: "city", widget: "text", agree: 3, promoted: false, promotable: true, expired: true },
];

function show() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <FillMapsCard />
    </QueryClientProvider>,
  );
}

describe("FillMapsCard (087 PR 6)", () => {
  beforeEach(() => {
    get.mockReset();
    put.mockReset();
    get.mockImplementation(async (path: string) => (path.endsWith("/switch") ? SETTING : { maps: MAPS }));
    put.mockResolvedValue({ id: "m1", promoted: true });
  });

  it("says who agreed in counts only, never who", () => {
    expect(mapSays(MAPS[0])).toBe("3 people read this as city");
    expect(mapSays(MAPS[1])).toBe("4 people read this as résumé upload on greenhouse");
  });

  it("lists live shared maps; only a fill key can be promoted", async () => {
    show();
    expect(await screen.findByText("Town")).toBeTruthy();
    expect(screen.getByText("Upload CV")).toBeTruthy();
    expect(screen.queryByText("Old")).toBeNull();
    expect(screen.getByText(/Only ever a card/)).toBeTruthy();
    expect(screen.queryByLabelText('Fill "Upload CV" for everyone')).toBeNull();
    fireEvent.click(screen.getByLabelText('Fill "Town" for everyone'));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/v1/fill-map/shared/m1", { promoted: true }));
  });

  it("shows nothing to a non-admin (no setting)", async () => {
    get.mockImplementation(async () => ({ on: false, ai: false }));
    const { container } = show();
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
