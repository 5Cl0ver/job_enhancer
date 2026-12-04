import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const getBlob = vi.fn();
const del = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    getBlob: (...a: unknown[]) => getBlob(...a),
    delete: (...a: unknown[]) => del(...a),
  },
  ApiError: class extends Error {},
}));

import { TestPagesCard, sizeSays } from "@/components/admin/TestPagesCard";

const ROW = {
  id: "r1",
  place: "boards.example.com/acme-robotics/jobs/4001",
  job_catcher: "0.58.1",
  frames: 2,
  boxes: 31,
  replaced: 12,
  size: 340_000,
  raw_size: 2_100_000,
  created_at: "2026-12-04T10:00:00Z",
  file_name: "boards.example.com-20261204-r1.json.gz",
};

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TestPagesCard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  getBlob.mockReset();
  del.mockReset();
});

describe("Saved test pages (053)", () => {
  it("lists each page in full with its facts, and the count agrees", async () => {
    get.mockResolvedValue({ items: [ROW], total: 1 });
    renderCard();
    expect(await screen.findByText(ROW.place)).toBeInTheDocument();
    expect(screen.getByText("Saved test pages (1)")).toBeInTheDocument();
    expect(screen.getByText(/31 boxes · 2 parts · 12 details replaced · 340 KB/)).toBeInTheDocument();
  });

  it("downloads under its own name", async () => {
    get.mockResolvedValue({ items: [ROW], total: 1 });
    getBlob.mockResolvedValue(new Blob(["x"]));
    const created = vi.fn(() => "blob:x");
    URL.createObjectURL = created;
    URL.revokeObjectURL = vi.fn();
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: /Download/ }));
    await waitFor(() => expect(getBlob).toHaveBeenCalledWith("/v1/admin/recordings/r1/file"));
    await waitFor(() => expect(created).toHaveBeenCalled());
  });

  it("delete asks once more, then deletes; an error is shown", async () => {
    get.mockResolvedValue({ items: [ROW], total: 1 });
    del.mockRejectedValueOnce(new Error("Server busy"));
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: `Delete ${ROW.place}` }));
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Delete for good/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Server busy");
    del.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole("button", { name: /Delete for good/ }));
    await waitFor(() => expect(del).toHaveBeenCalledTimes(2));
  });

  it("none yet says where they come from", async () => {
    get.mockResolvedValue({ items: [], total: 0 });
    renderCard();
    expect(await screen.findByText(/Save this page for testing/)).toBeInTheDocument();
  });

  it("sizes in plain words", () => {
    expect(sizeSays(1_500_000)).toBe("1.5 MB");
    expect(sizeSays(200)).toBe("1 KB");
  });
});
