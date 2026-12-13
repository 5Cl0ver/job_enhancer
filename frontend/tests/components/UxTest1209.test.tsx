/**
 * New-user UX test 2026-12-09 fixes, each seen failing first. Invented data.
 * - An address the app doesn't have says so (with ways back), instead of
 *   quietly landing on My Jobs.
 * - A live search that found nothing says its live search was given back.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    getBlob: vi.fn(),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { NotFoundPage } from "@/routes/NotFoundPage";
import { SearchResults } from "@/components/jobs/SearchResults";

function renderAt(path: string, ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="*" element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const EMPTY = { results: [], meta: { page: 1, page_size: 20, total: 0, total_pages: 1 }, live: true, note: null };

beforeEach(() => vi.clearAllMocks());

describe("an address the app doesn't have", () => {
  it("says the page isn't here and offers ways back", () => {
    renderAt("/me/apply", <NotFoundPage />);
    expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByText("/me/apply")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My Jobs" })).toHaveAttribute("href", "/jobs");
    expect(screen.getByRole("link", { name: "Me" })).toHaveAttribute("href", "/me");
  });
});

describe("a live search that found nothing", () => {
  it("says the live search was given back", async () => {
    const note = "The job sites had nothing for this search either, so it didn't use one of your live searches.";
    get.mockImplementation((url: string) => {
      if (url.startsWith("/v1/jobs/") && url.includes("refresh=true")) return Promise.resolve({ ...EMPTY, note });
      if (url.startsWith("/v1/jobs/")) return Promise.resolve(EMPTY);
      if (url.startsWith("/v1/usage")) return Promise.resolve({ kinds: {} });
      return Promise.resolve({});
    });
    renderAt("/find/boards?q=zz", <SearchResults searchParams={{ q: "zz", location: "Portland OR" }} />);
    await userEvent.click(await screen.findByRole("button", { name: /Search the job sites live/ }));
    expect(await screen.findByText(note)).toBeInTheDocument();
  });
});
