/** Folders you can see and use (spec 051 US4): the folder you're in as a
 * chip by My Jobs' title, Move to folder from a job's own menu (search,
 * recent first, "Create '…'"), a long press on a phone row starts picking,
 * and the ⋯ menu on each folder is always there. Invented jobs only. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
const success = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    patch: (...a: unknown[]) => patch(...a),
    put: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: (...a: unknown[]) => success(...a), error: vi.fn() }),
}));
let phone = false;
vi.mock("@/hooks/useIsPhone", () => ({ useIsPhone: () => phone }));

import MyJobsPage from "@/routes/MyJobsPage";
import { PhoneJobList } from "@/components/jobs/PhoneJobList";
import { SavedJobsBody } from "@/components/jobs/SavedJobsBody";
import { CollectionSidebar } from "@/components/jobs/CollectionSidebar";
import FoldersPage from "@/routes/FoldersPage";
import { foldersForPicker } from "@/components/jobs/Folders";
import type { SavedJob } from "@/types/api";

const FOLDERS = [
  { id: "c1", name: "Saved", is_default: true, created_at: "2026-11-19T00:00:00Z" },
  { id: "c2", name: "Remote West", is_default: false, created_at: "2026-11-19T00:00:00Z" },
  { id: "c3", name: "Dream jobs", is_default: false, created_at: "2026-11-19T00:00:00Z" },
];

function saved(id: string, title: string, collection_id: string | null): SavedJob {
  return {
    id,
    job_listing_id: `l-${id}`,
    collection_id,
    pipeline_stage_id: null,
    applied_at: null,
    is_archived: false,
    origin: "manual",
    last_stage_change: "2026-11-20T10:00:00Z",
    created_at: "2026-11-20T10:00:00Z",
    job_listing: {
      id: `l-${id}`,
      external_id: id,
      source: "manual",
      title,
      company: "Northwind Labs",
      location: "Maplewood",
      is_remote: false,
      description: "Fix laptops.",
      is_expired: false,
      created_at: "2026-11-20T10:00:00Z",
    },
  } as unknown as SavedJob;
}
const JOBS = [saved("1", "Service Desk Analyst", "c2"), saved("2", "IT Technician", null)];

function Where() {
  const { search } = useLocation();
  return <p data-testid="where">{search}</p>;
}

function wrap(ui: React.ReactNode, path = "/jobs") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        {ui}
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  phone = false;
  get.mockReset();
  post.mockReset();
  patch.mockReset();
  success.mockReset();
  localStorage.clear();
  get.mockImplementation((path: string) => {
    if (path.startsWith("/v1/collections")) return Promise.resolve(FOLDERS);
    if (path.startsWith("/v1/saved-jobs")) return Promise.resolve(JOBS);
    return Promise.resolve([]);
  });
  post.mockResolvedValue({ moved: 1 });
});
afterEach(() => vi.useRealTimers());

describe("which folder I'm in", () => {
  it("shows the folder as a chip by the title on a computer; ✕ goes back to All jobs", async () => {
    const user = userEvent.setup();
    wrap(<MyJobsPage />, "/jobs?folder=c2");
    const chip = await screen.findByRole("button", { name: "Leave Remote West: show all jobs" });
    expect(screen.getByRole("heading", { level: 1, name: "My Jobs" }).parentElement).toHaveTextContent("Remote West");
    await user.click(chip);
    expect(screen.getByTestId("where")).toHaveTextContent(/^$/);
    expect(screen.queryByRole("button", { name: /Leave Remote West/ })).toBeNull();
  });

  it("shows it on a phone too", async () => {
    phone = true;
    const user = userEvent.setup();
    wrap(<PhoneJobList />, "/jobs?folder=c2");
    await user.click(await screen.findByRole("button", { name: "Leave Remote West: show all jobs" }));
    expect(screen.getByTestId("where")).toHaveTextContent(/^$/);
    expect(await screen.findByRole("heading", { name: "All jobs" })).toBeInTheDocument();
  });
});

describe("Move to folder", () => {
  it("is in every job's own menu, without picking first", async () => {
    const user = userEvent.setup();
    wrap(<SavedJobsBody />);
    await screen.findByText("IT Technician");
    await user.click(screen.getByRole("button", { name: "More for IT Technician" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to folder" }));
    const dialog = await screen.findByRole("dialog", { name: "Move to folder" });
    await user.click(within(dialog).getByRole("button", { name: "Dream jobs" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/saved-jobs/move", { saved_job_ids: ["2"], collection_id: "c3" }),
    );
    expect(success).toHaveBeenCalledWith("Moved 1 job to Dream jobs", expect.objectContaining({ action: expect.anything() }));
    // Recent first next time.
    expect(localStorage.getItem("ui.recentFolders")).toBe("c3");
  });

  it("searches, marks where the job is now, and creates a folder by name", async () => {
    post.mockImplementation((path: string) =>
      Promise.resolve(path === "/v1/collections/" ? { id: "c9", name: "Night shift", is_default: false } : { moved: 1 }),
    );
    const user = userEvent.setup();
    wrap(<SavedJobsBody />);
    await screen.findByText("Service Desk Analyst");
    await user.click(screen.getByRole("button", { name: "More for Service Desk Analyst" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to folder" }));
    const dialog = await screen.findByRole("dialog", { name: "Move to folder" });
    expect(within(dialog).getByRole("button", { name: /Remote West/ })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: /Remote West/ })).toHaveTextContent("Here now");
    await user.type(within(dialog).getByLabelText("Find or name a folder"), "dream");
    expect(within(dialog).getAllByRole("button").map((b) => b.textContent)).toContain("Dream jobs");
    expect(within(dialog).queryByRole("button", { name: /^Saved$/ })).toBeNull();
    await user.clear(within(dialog).getByLabelText("Find or name a folder"));
    await user.type(within(dialog).getByLabelText("Find or name a folder"), "Night shift");
    await user.click(within(dialog).getByRole("button", { name: "Create “Night shift”" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/collections/", { name: "Night shift" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/saved-jobs/move", { saved_job_ids: ["1"], collection_id: "c9" }),
    );
  });

  it("orders folders recent first, then by name", () => {
    expect(foldersForPicker(FOLDERS, ["c3"]).map((f) => f.name)).toEqual(["Dream jobs", "Remote West", "Saved"]);
    expect(foldersForPicker(FOLDERS, [], "west").map((f) => f.name)).toEqual(["Remote West"]);
  });
});

describe("on a phone", () => {
  it("a long press on a row starts picking with that job", async () => {
    phone = true;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    wrap(<PhoneJobList />, "/jobs");
    const row = (await screen.findByText("IT Technician")).closest("a")!;
    fireEvent.pointerDown(row, { clientX: 10, clientY: 10 });
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    const bar = await screen.findByRole("region", { name: "Picked jobs" });
    expect(bar).toHaveTextContent("1 job picked");
    expect(screen.getByRole("checkbox", { name: /IT Technician/ })).toBeChecked();
    expect(within(bar).getByRole("button", { name: "Move to folder" })).toBeEnabled();
  });

  it("a short tap or a scroll doesn't start picking", async () => {
    phone = true;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    wrap(<PhoneJobList />, "/jobs");
    const row = (await screen.findByText("IT Technician")).closest("a")!;
    fireEvent.pointerDown(row, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(row, { clientX: 10, clientY: 60 });
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    expect(screen.queryByRole("region", { name: "Picked jobs" })).toBeNull();
  });
});

describe("each folder's ⋯ menu", () => {
  it("is always there in the sidebar, not only on hover", async () => {
    wrap(<CollectionSidebar selectedId={null} onSelect={() => {}} />);
    const trigger = await screen.findByRole("button", { name: "Remote West options" });
    expect(trigger.className).not.toMatch(/invisible|opacity-0/);
    expect(trigger.parentElement!.className).not.toMatch(/invisible|group-hover/);
  });
});

describe("rename in place", () => {
  it("stays open with the reason when the name can't be used or saving fails", async () => {
    patch.mockRejectedValue(new Error("Server said no"));
    const user = userEvent.setup();
    wrap(<FoldersPage />, "/jobs/folders");
    await user.click(await screen.findByRole("button", { name: "Remote West options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const box = await screen.findByLabelText("New name for Remote West");
    await user.clear(box);
    await user.type(box, "dream jobs{Enter}");
    expect(screen.getByLabelText("New name for Remote West")).toBeInTheDocument();
    expect(screen.getByText("You have a folder with that name.")).toBeInTheDocument();
    expect(patch).not.toHaveBeenCalled();

    await user.clear(box);
    await user.type(box, "Night shift{Enter}");
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/v1/collections/c2", { name: "Night shift" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Couldn't rename it|Server said no/);
    expect(screen.getByLabelText("New name for Remote West")).toBeInTheDocument();
  });
});
