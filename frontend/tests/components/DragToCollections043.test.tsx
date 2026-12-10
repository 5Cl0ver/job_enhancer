import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const patch = vi.fn();
const success = vi.fn();
const error = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: vi.fn(),
    patch: (...args: unknown[]) => patch(...args),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));
vi.mock("sonner", () => ({
  toast: { success: (...a: unknown[]) => success(...a), error: (...a: unknown[]) => error(...a) },
}));

import { SavedJobsBody } from "@/components/jobs/SavedJobsBody";
import { WhereFrom } from "@/components/jobs/WhereFrom";
import type { SavedJob } from "@/types/api";

function saved(id: string, title: string, collection_id: string | null) {
  return {
    id,
    job_listing_id: `listing-${id}`,
    collection_id,
    pipeline_stage_id: null,
    applied_at: null,
    emailed_at: null,
    flagged_for_research: false,
    notes: null,
    created_at: "2026-11-12T09:00:00Z",
    last_stage_change: "2026-11-12T09:00:00Z",
    origin: null,
    scout: null,
    job_listing: {
      id: `listing-${id}`,
      title,
      company: "Northwind Labs",
      location: "Fernwick, QX",
      is_remote: false,
      is_expired: false,
      source: "manual",
      salary_min: null,
      salary_max: null,
      salary_period: null,
      currency: null,
      job_type: null,
      posted_at: null,
      apply_url: "https://careers.northwind.example/jobs/1",
    },
  };
}

const COLLECTIONS = [
  { id: "c1", name: "Saved", is_default: true, created_at: "2026-11-19T00:00:00Z" },
  { id: "c2", name: "IT Admin", is_default: false, created_at: "2026-11-19T00:00:00Z" },
];
const JOBS = [saved("1", "Systems Administrator", "c1"), saved("2", "Help Desk Lead", "c2")];

function wrap(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/jobs"]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const dt = () => ({ setData: vi.fn(), effectAllowed: "", dropEffect: "" });
const card = (title: string) =>
  screen.getByText(title).closest("[draggable='true']") as HTMLElement;
// In the folders list (a card names its folder too, spec 049 F).
const folder = (name: string) =>
  within(screen.getByRole("complementary"))
    .getByText(name, { selector: "span.truncate" })
    .closest("div[class*='group']") as HTMLElement;

beforeEach(() => {
  get.mockReset();
  patch.mockReset();
  success.mockReset();
  error.mockReset();
  get.mockImplementation((path: string) => {
    if (path.startsWith("/v1/collections")) return Promise.resolve(COLLECTIONS);
    if (path.endsWith("/source"))
      return Promise.resolve({ origin: null, collection: { id: "c1", name: "Saved" }, scout: null, email: null });
    if (path.startsWith("/v1/saved-jobs")) return Promise.resolve(JOBS);
    return Promise.resolve([]);
  });
  patch.mockImplementation((_path: string, body: { collection_id: string | null }) =>
    Promise.resolve({ ...JOBS[0], collection_id: body.collection_id }),
  );
});

describe("Drag jobs into collections (043)", () => {
  it("dropping a card on a collection moves it there, with Undo", async () => {
    wrap(<SavedJobsBody />);
    await screen.findByText("Systems Administrator");
    const from = card("Systems Administrator");
    fireEvent.pointerDown(from.querySelector("p, div") ?? from);
    fireEvent.dragStart(from, { dataTransfer: dt() });
    expect(from).toHaveAttribute("data-dragging", "true");

    const target = folder("IT Admin");
    expect(target).toHaveAttribute("data-drop-target", "true");
    fireEvent.dragEnter(target, { dataTransfer: dt() });
    expect(target).toHaveAttribute("data-drop-over", "true");
    fireEvent.dragOver(target, { dataTransfer: dt() });
    fireEvent.drop(target, { dataTransfer: dt() });

    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/v1/saved-jobs/1", { collection_id: "c2" }),
    );
    await waitFor(() => expect(success).toHaveBeenCalled());
    const [msg, opts] = success.mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect(msg).toBe("Moved to IT Admin");
    expect(opts.action.label).toBe("Undo");

    opts.action.onClick();
    await waitFor(() =>
      expect(patch).toHaveBeenLastCalledWith("/v1/saved-jobs/1", { collection_id: "c1" }),
    );
  });

  it("the job's own collection and All saved jobs aren't drop targets", async () => {
    wrap(<SavedJobsBody />);
    await screen.findByText("Systems Administrator");
    const from = card("Systems Administrator");
    fireEvent.pointerDown(from);
    fireEvent.dragStart(from, { dataTransfer: dt() });

    const own = folder("Saved");
    expect(own).not.toHaveAttribute("data-drop-target");
    fireEvent.drop(own, { dataTransfer: dt() });
    expect(screen.getByRole("button", { name: "All jobs" })).not.toHaveAttribute("data-drop-target");
    expect(patch).not.toHaveBeenCalled();

    fireEvent.dragEnd(from);
    expect(folder("IT Admin")).not.toHaveAttribute("data-drop-target");
  });

  it("a press on the card's buttons never starts a drag", async () => {
    wrap(<SavedJobsBody />);
    await screen.findByText("Systems Administrator");
    const from = card("Systems Administrator");
    const button = from.querySelector("button:not([data-drag-ok]):not([aria-haspopup])") as HTMLElement;
    fireEvent.pointerDown(button);
    fireEvent.dragStart(from, { dataTransfer: dt() });
    expect(from).not.toHaveAttribute("data-dragging");
    expect(folder("IT Admin")).not.toHaveAttribute("data-drop-target");
  });

  it("the drag carries the job id under its own type and no text", async () => {
    wrap(<SavedJobsBody />);
    await screen.findByText("Systems Administrator");
    const from = card("Systems Administrator");
    const data = dt();
    fireEvent.pointerDown(from);
    fireEvent.dragStart(from, { dataTransfer: data });
    expect(data.setData).toHaveBeenCalledWith("application/x-job-id", "1");
    expect(data.setData).toHaveBeenCalledWith("text/plain", "");
  });

  it("the title can start a drag (it still opens the job on a click)", async () => {
    wrap(<SavedJobsBody />);
    await screen.findByText("Systems Administrator");
    const from = card("Systems Administrator");
    const title = screen.getByText("Systems Administrator").closest("button") as HTMLElement;
    fireEvent.pointerDown(title);
    fireEvent.dragStart(from, { dataTransfer: dt() });
    expect(from).toHaveAttribute("data-dragging", "true");
  });

  it("two quick drops each get their own toast", async () => {
    wrap(<SavedJobsBody />);
    await screen.findByText("Systems Administrator");
    for (const title of ["Systems Administrator", "Help Desk Lead"]) {
      const from = card(title);
      fireEvent.pointerDown(from);
      fireEvent.dragStart(from, { dataTransfer: dt() });
      const to = title === "Help Desk Lead" ? "Saved" : "IT Admin";
      fireEvent.drop(folder(to), { dataTransfer: dt() });
      fireEvent.dragEnd(from);
    }
    await waitFor(() => expect(success).toHaveBeenCalledTimes(2));
    expect(success.mock.calls.map((c) => c[0])).toEqual(["Moved to IT Admin", "Moved to Saved"]);
  });

  it("Move to on the job moves it only on Move (phones, keyboards)", async () => {
    wrap(<WhereFrom savedJob={JOBS[0] as unknown as SavedJob} />);
    const select = await screen.findByRole("combobox", { name: "Move to folder" });
    // The job's own collection isn't offered.
    expect(screen.queryByRole("option", { name: "Saved" })).not.toBeInTheDocument();
    const move = screen.getByRole("button", { name: "Move" });
    expect(move).toBeDisabled();
    await userEvent.selectOptions(select, "c2");
    // Picking alone (or arrowing through the list) moves nothing.
    expect(patch).not.toHaveBeenCalled();
    await userEvent.click(move);
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/v1/saved-jobs/1", { collection_id: "c2" }),
    );
    await waitFor(() => expect(success).toHaveBeenCalledWith("Moved to IT Admin", expect.anything()));
  });

  it("no Move to when there's no other collection", async () => {
    get.mockImplementation((path: string) => {
      if (path.startsWith("/v1/collections")) return Promise.resolve([COLLECTIONS[0]]);
      if (path.endsWith("/source"))
        return Promise.resolve({ origin: null, collection: { id: "c1", name: "Saved" }, scout: null, email: null });
      return Promise.resolve([]);
    });
    wrap(<WhereFrom savedJob={JOBS[0] as unknown as SavedJob} />);
    expect(await screen.findByText("Saved", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Move to folder" })).not.toBeInTheDocument();
  });
});
