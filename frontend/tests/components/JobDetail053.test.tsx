/**
 * Spec 053: a job page never calls a saved job unsaved while My Jobs isn't
 * read yet (a server waking up), and a failed read says so with Retry.
 * Invented company and job.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({
  api: { get: vi.fn().mockResolvedValue([]), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  sendOnExit: vi.fn(),
  API_BASE: "http://localhost:8000",
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: {} }) }));

import { JobDetail } from "@/components/jobs/JobDetail";
import type { JobListing } from "@/types/api";

const job = {
  id: "l1",
  title: "Billing Analyst",
  company: "Brightfen",
  location: "Lakemont, ZZ",
  source: "manual",
  apply_url: "https://careers.brightfen.example/jobs/1",
  description: "Invented.",
  is_remote: false,
} as unknown as JobListing;

function show(props: Partial<React.ComponentProps<typeof JobDetail>>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <JobDetail job={job} onSave={() => {}} {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("a job page while My Jobs isn't read", () => {
  it("shows neither Save job nor the posting's source", () => {
    show({ savedLoading: true });
    expect(screen.queryByRole("button", { name: "Save job" })).not.toBeInTheDocument();
    expect(screen.queryByText("manual")).not.toBeInTheDocument();
  });

  it("a failed read says so, and Retry reads it again", async () => {
    const retry = vi.fn();
    show({ savedLoading: true, onSavedRetry: retry });
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't check My Jobs.");
    expect(screen.queryByRole("button", { name: "Save job" })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("once read and not saved: Save job", () => {
    show({});
    expect(screen.getByRole("button", { name: "Save job" })).toBeInTheDocument();
  });
});
