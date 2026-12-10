// Spec 049 F: Me and its parts, old addresses, the job page's one Apply,
// folders everywhere (create, rename, delete with Undo, bulk move) and
// follow-up days.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
const del = vi.fn();
const toastFn = vi.fn();
const success = vi.fn();
const error = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    patch: (...a: unknown[]) => patch(...a),
    put: vi.fn(),
    delete: (...a: unknown[]) => del(...a),
    getBlob: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut: vi.fn() } }) }));
vi.mock("sonner", () => ({
  toast: Object.assign((...a: unknown[]) => toastFn(...a), {
    success: (...a: unknown[]) => success(...a),
    error: (...a: unknown[]) => error(...a),
  }),
}));

import MePage from "@/routes/MePage";
import { ThemeProvider } from "@/components/theme-provider";
import { MeAccountPage } from "@/routes/MeSectionPage";
import FoldersPage from "@/routes/FoldersPage";
import { LegacyMeRedirect } from "@/routes/LegacyRedirect";
import { ApplyChooser } from "@/components/apply/ApplyChooser";
import { PhoneJobList } from "@/components/jobs/PhoneJobList";
import { SavedJobsBody } from "@/components/jobs/SavedJobsBody";
import { UNDO_MS, batches, useMoveJobs } from "@/hooks/useFolders";
import type { JobListing, SavedJob } from "@/types/api";

function Where() {
  const { pathname, search, hash } = useLocation();
  return <p data-testid="where">{`${pathname}${search}${hash}`}</p>;
}

function wrap(ui: React.ReactNode, path = "/") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

const FOLDERS = [
  { id: "c1", name: "Saved", is_default: true, created_at: "2026-11-19T00:00:00Z" },
  { id: "c2", name: "Dream jobs", is_default: false, created_at: "2026-11-19T00:00:00Z" },
];

const LISTING: JobListing = {
  id: "l1",
  external_id: "x1",
  source: "manual",
  title: "Help Desk Analyst",
  company: "Northwind Labs",
  location: "Maplewood",
  is_remote: false,
  description: "Fix laptops.",
  salary_min: null,
  salary_max: null,
  salary_period: null,
  currency: null,
  job_type: null,
  apply_url: "https://jobs.example.test/northwind/1",
  posted_at: null,
  is_expired: false,
  created_at: "2026-11-20T10:00:00Z",
};

function saved(id: string, title: string, collection_id: string | null, extra: Partial<SavedJob> = {}): SavedJob {
  return {
    id,
    job_listing_id: `l-${id}`,
    collection_id,
    pipeline_stage_id: null,
    applied_at: null,
    emailed_at: null,
    is_archived: false,
    notes: null,
    origin: "manual",
    last_stage_change: "2026-11-20T10:00:00Z",
    created_at: "2026-11-20T10:00:00Z",
    job_listing: { ...LISTING, id: `l-${id}`, title },
    ...extra,
  } as unknown as SavedJob;
}

const JOBS = [saved("1", "Service Desk Analyst", "c1"), saved("2", "IT Technician", null), saved("3", "Field Technician", "c2")];

// The checklist's Claude tick stays on (a Project link counts there); only
// `ai_connected` (recent connector use) decides Apply with my AI.
function onboarding(connected: boolean) {
  return {
    welcome: { step: 5, done: true },
    checklist_hidden: false,
    items: [{ key: "claude", done: true, required: false }],
    required_done: 0,
    required_total: 0,
    ai_connected: connected,
  };
}

let aiConnected = false;
beforeEach(() => {
  aiConnected = false;
  for (const f of [get, post, patch, del, toastFn, success, error]) f.mockReset();
  get.mockImplementation((path: string) => {
    if (path === "/v1/onboarding") return Promise.resolve(onboarding(aiConnected));
    if (path.startsWith("/v1/collections")) return Promise.resolve(FOLDERS);
    if (path.startsWith("/v1/saved-jobs")) return Promise.resolve(JOBS);
    if (path === "/v1/users/me") return Promise.resolve({ id: "u1", email: "wren@example.com", role: "user", follow_up_days: 7 });
    return Promise.resolve([]);
  });
  post.mockResolvedValue({});
  patch.mockImplementation((_p: string, body: object) => Promise.resolve({ id: "u1", email: "wren@example.com", role: "user", follow_up_days: 7, ...body }));
  del.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

// ---------------------------------------------------------------- Me

describe("Me", () => {
  it("lists its seven parts, each opening its own page, and Sign out", async () => {
    wrap(<MePage />, "/me");
    const list = screen.getByRole("list", { name: "Me" });
    const links = within(list).getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toEqual([
      "/me/profile",
      "/me/resumes",
      "/me/letters",
      "/me/ai",
      "/me/email",
      "/me/job-catcher",
      "/me/account",
    ]);
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(within(list).queryByRole("link", { name: /Admin/ })).toBeNull();
  });

  it("shows Admin to the owner (a phone has no other way to it)", async () => {
    get.mockImplementation((path: string) =>
      Promise.resolve(path === "/v1/users/me" ? { id: "u1", email: "o@example.com", role: "admin", follow_up_days: 7 } : []),
    );
    wrap(<MePage />, "/me");
    expect(await screen.findByRole("link", { name: /Admin/ })).toHaveAttribute("href", "/admin");
  });

  it.each([
    ["/settings", "/me/account"],
    ["/settings#email", "/me/email"],
    ["/settings#claude", "/me/ai"],
    ["/settings#resumes", "/me/resumes"],
    ["/settings#cover-letters", "/me/letters"],
    ["/settings#delete", "/me/account#delete"],
    ["/autofill?q=phone", "/me/profile?q=phone"],
    ["/autofill#profile", "/me/profile#profile"],
    ["/job-catcher#update", "/me/job-catcher#update"],
  ])("%s goes to %s", (from, to) => {
    wrap(
      <Routes>
        <Route path="/settings" element={<LegacyMeRedirect />} />
        <Route path="/autofill" element={<LegacyMeRedirect />} />
        <Route path="/job-catcher" element={<LegacyMeRedirect />} />
        <Route path="*" element={<Where />} />
      </Routes>,
      from,
    );
    expect(screen.getByTestId("where")).toHaveTextContent(to);
  });
});

describe("Me › Account: follow-up days", () => {
  it("shows the saved number and saves a new one", async () => {
    const user = userEvent.setup();
    wrap(<MeAccountPage />, "/me/account");
    const box = await screen.findByLabelText("Days");
    await waitFor(() => expect(box).toHaveValue("7"));
    const save = within(box.closest("form")!).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await user.clear(box);
    await user.type(box, "10");
    await user.click(save);
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/v1/users/me", { follow_up_days: 10 }));
    expect(await screen.findByRole("button", { name: "Saved" })).toBeInTheDocument();
  });

  it("says what's allowed and won't save 0", async () => {
    const user = userEvent.setup();
    wrap(<MeAccountPage />, "/me/account");
    const box = await screen.findByLabelText("Days");
    await user.clear(box);
    await user.type(box, "0");
    expect(screen.getByRole("alert")).toHaveTextContent("A number from 1 to 90.");
    expect(within(box.closest("form")!).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(patch).not.toHaveBeenCalled();
  });

  it("export, report a problem and delete are all here", () => {
    wrap(<MeAccountPage />, "/me/account");
    expect(screen.getByRole("button", { name: "Export data" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Report a problem" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete account" })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- Apply

describe("the job page's one Apply button", () => {
  const job = saved("s1", "Help Desk Analyst", null);

  it("asks how: Apply for me · Open the posting myself, and no AI option without one", async () => {
    const user = userEvent.setup();
    wrap(<ApplyChooser job={LISTING} savedJob={job} />);
    await user.click(await screen.findByRole("button", { name: "Apply" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("How do you want to apply to Help Desk Analyst?")).toBeInTheDocument();
    const ways = within(sheet).getAllByRole("button").map((b) => b.querySelector(".font-semibold")?.textContent).filter(Boolean);
    expect(ways).toEqual(["Apply for me", "Open the posting myself"]);
  });

  it("offers Apply with my AI once an AI is connected", async () => {
    aiConnected = true;
    const user = userEvent.setup();
    wrap(<ApplyChooser job={LISTING} savedJob={job} />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/onboarding"));
    await user.click(await screen.findByRole("button", { name: "Apply" }));
    const sheet = await screen.findByRole("dialog");
    await within(sheet).findByText("Apply with my AI");
    await user.click(within(sheet).getByText("Apply with my AI"));
    expect(await screen.findByRole("dialog", { name: "Which résumé?" })).toBeInTheDocument();
  });

  it("Apply for me starts the run", async () => {
    post.mockResolvedValue({ id: "run1" });
    const user = userEvent.setup();
    wrap(<ApplyChooser job={LISTING} savedJob={job} />);
    await user.click(await screen.findByRole("button", { name: "Apply" }));
    await user.click(within(await screen.findByRole("dialog")).getByText("Apply for me"));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/apply/runs/app", { saved_job_id: "s1" }));
  });

  it("Open the posting myself opens it in a new tab", async () => {
    const tab = { opener: {}, closed: false, document: null, location: { href: "" }, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const user = userEvent.setup();
    wrap(<ApplyChooser job={LISTING} savedJob={job} />);
    await user.click(await screen.findByRole("button", { name: "Apply" }));
    await user.click(within(await screen.findByRole("dialog")).getByText("Open the posting myself"));
    expect(open).toHaveBeenCalledWith("", "_blank");
    expect(tab.location.href).toBe(LISTING.apply_url);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    open.mockRestore();
  });

  it("a job not saved yet has only the posting: Apply opens it straight away", async () => {
    const tab = { opener: {}, closed: false, document: null, location: { href: "" }, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const user = userEvent.setup();
    wrap(<ApplyChooser job={LISTING} savedJob={null} />);
    await user.click(await screen.findByRole("button", { name: "Apply" }));
    expect(open).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    open.mockRestore();
  });

  it("an application already going: Continue applying", async () => {
    get.mockImplementation((path: string) =>
      Promise.resolve(path.startsWith("/v1/apply/runs?") ? [{ id: "r9", status: "filling" }] : []),
    );
    wrap(<ApplyChooser job={LISTING} savedJob={job} />);
    expect(await screen.findByRole("button", { name: "Continue applying" })).toBeInTheDocument();
  });

  it("a job made from an email opens the email", () => {
    wrap(<ApplyChooser job={LISTING} savedJob={saved("e1", "Help Desk Analyst", null, { origin: "email" })} />);
    expect(screen.getByRole("link", { name: /Open the email/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
  });
});

// ---------------------------------------------------------------- Folders

describe("Folders", () => {
  it("lists each folder with how many jobs, and makes a new one", async () => {
    post.mockResolvedValue({ id: "c3", name: "Follow up", is_default: false, created_at: "" });
    const user = userEvent.setup();
    wrap(<FoldersPage />, "/jobs/folders");
    const list = await screen.findByRole("list", { name: "Your folders" });
    await waitFor(() => expect(within(list).getByRole("link", { name: /Dream jobs/ })).toHaveTextContent("1 job"));
    expect(within(list).getByRole("link", { name: /Saved/ })).toHaveTextContent("1 job");
    expect(screen.getByRole("link", { name: "Pick jobs to move" })).toHaveAttribute("href", "/jobs?select=1");

    await user.click(screen.getByRole("button", { name: "New folder" }));
    const box = await screen.findByRole("dialog");
    await user.type(within(box).getByLabelText("Name"), "Follow up");
    await user.click(within(box).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/collections/", { name: "Follow up" }));
  });

  it("won't make a second folder with the same name", async () => {
    const user = userEvent.setup();
    wrap(<FoldersPage />, "/jobs/folders");
    await screen.findByRole("list", { name: "Your folders" });
    await user.click(screen.getByRole("button", { name: "New folder" }));
    const box = await screen.findByRole("dialog");
    await user.type(within(box).getByLabelText("Name"), "dream jobs");
    expect(within(box).getByText("You have a folder with that name.")).toBeInTheDocument();
    expect(within(box).getByRole("button", { name: "Create" })).toBeDisabled();
  });

  it("renames a folder in place, from its ⋯ menu (always there)", async () => {
    const user = userEvent.setup();
    wrap(<FoldersPage />, "/jobs/folders");
    await user.click(await screen.findByRole("button", { name: "Dream jobs options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const name = await screen.findByLabelText("New name for Dream jobs");
    expect(name).toHaveValue("Dream jobs");
    await user.clear(name);
    await user.type(name, "Top picks{Enter}");
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/v1/collections/c2", { name: "Top picks" }));
  });

  it("deletes a folder only once Undo has gone", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    wrap(<FoldersPage />, "/jobs/folders");
    await user.click(await screen.findByRole("button", { name: "Dream jobs options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete folder (jobs stay)" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Dream jobs options" })).toBeNull());
    expect(toastFn).toHaveBeenCalledWith("Deleted Dream jobs. Its jobs stay in My Jobs.", expect.anything());
    expect(del).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(UNDO_MS + 50);
    });
    await waitFor(() => expect(del).toHaveBeenCalledWith("/v1/collections/c2"));
  });

  it("Undo keeps the folder: it's never deleted", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    wrap(<FoldersPage />, "/jobs/folders");
    await user.click(await screen.findByRole("button", { name: "Dream jobs options" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete folder (jobs stay)" }));
    const [, opts] = toastFn.mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect(opts.action.label).toBe("Undo");
    act(() => opts.action.onClick());
    expect(await screen.findByRole("button", { name: "Dream jobs options" })).toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(UNDO_MS + 50);
    });
    expect(del).not.toHaveBeenCalled();
  });

  it("the default folder can't be deleted", async () => {
    const user = userEvent.setup();
    wrap(<FoldersPage />, "/jobs/folders");
    await user.click(await screen.findByRole("button", { name: "Saved options" }));
    expect(await screen.findByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /Delete/ })).toBeNull();
  });
});

describe("Select → Move to folder (bulk move)", () => {
  it("on a phone: pick jobs, Move to folder, a folder — one call, with Undo back where each was", async () => {
    post.mockResolvedValue({ moved: 2 });
    const user = userEvent.setup();
    wrap(<PhoneJobList />, "/jobs?select=1");
    await user.click(await screen.findByRole("checkbox", { name: /Service Desk Analyst/ }));
    await user.click(screen.getByRole("checkbox", { name: /IT Technician/ }));
    const bar = screen.getByRole("region", { name: "Picked jobs" });
    expect(bar).toHaveTextContent("2 jobs picked");
    await user.click(within(bar).getByRole("button", { name: "Move to folder" }));
    const sheet = await screen.findByRole("dialog", { name: "Move to folder" });
    await user.click(within(sheet).getByRole("button", { name: "Dream jobs" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/saved-jobs/move", { saved_job_ids: ["1", "2"], collection_id: "c2" }),
    );
    await waitFor(() => expect(success).toHaveBeenCalled());
    const [msg, opts] = success.mock.calls[0] as [string, { action: { label: string; onClick: () => Promise<void> } }];
    expect(msg).toBe("Moved 2 jobs to Dream jobs");
    // Picking is over once they moved.
    await waitFor(() => expect(screen.queryByRole("region", { name: "Picked jobs" })).toBeNull());

    post.mockClear();
    await opts.action.onClick();
    expect(post).toHaveBeenCalledWith("/v1/saved-jobs/move", { saved_job_ids: ["1"], collection_id: "c1" });
    expect(post).toHaveBeenCalledWith("/v1/saved-jobs/move", { saved_job_ids: ["2"], collection_id: null });
  });

  it("Pick all picks every job shown; jobs already there aren't sent", async () => {
    post.mockResolvedValue({ moved: 2 });
    const user = userEvent.setup();
    wrap(<PhoneJobList />, "/jobs?select=1");
    await screen.findByRole("checkbox", { name: /Field Technician/ });
    await user.click(screen.getByRole("button", { name: "Pick all 3" }));
    expect(screen.getByRole("region", { name: "Picked jobs" })).toHaveTextContent("3 jobs picked");
    await user.click(screen.getByRole("button", { name: "Move to folder" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Dream jobs" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/saved-jobs/move", { saved_job_ids: ["1", "2"], collection_id: "c2" }),
    );
  });

  it("a job's folder shows on its row", async () => {
    wrap(<PhoneJobList />, "/jobs");
    const row = (await screen.findByText("Field Technician")).closest("a")!;
    expect(row).toHaveTextContent("Dream jobs");
  });

  it("on a computer: Select, pick a job, Move to folder", async () => {
    post.mockResolvedValue({ moved: 1 });
    const user = userEvent.setup();
    wrap(<SavedJobsBody />, "/jobs");
    await screen.findAllByText("IT Technician");
    await user.click(screen.getByRole("button", { name: "Select" }));
    await user.click(await screen.findByRole("checkbox", { name: /IT Technician/ }));
    await user.click(screen.getByRole("button", { name: "Move to folder" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Dream jobs" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/saved-jobs/move", { saved_job_ids: ["2"], collection_id: "c2" }),
    );
  });
});

describe("bulk moves go in batches of 500", () => {
  it("splits a big move, and its Undo, into calls of at most 500", async () => {
    expect(batches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    post.mockResolvedValue({ moved: 0 });
    const qc = new QueryClient();
    const { result } = renderHook(() => useMoveJobs(), {
      wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
    });
    const jobs = Array.from({ length: 1201 }, (_, i) => ({ id: `j${i}`, collection_id: i < 600 ? "c1" : null }));
    await act(async () => {
      expect(await result.current(jobs, { id: "c2", name: "Dream jobs" })).toBe(true);
    });
    const sizes = post.mock.calls.map(([, body]) => (body as { saved_job_ids: string[] }).saved_job_ids.length);
    expect(sizes).toEqual([500, 500, 201]);
    expect(post.mock.calls.every(([path]) => path === "/v1/saved-jobs/move")).toBe(true);

    post.mockClear();
    const [, opts] = success.mock.calls[0] as [string, { action: { onClick: () => Promise<void> } }];
    await act(async () => {
      await opts.action.onClick();
    });
    const back = post.mock.calls.map(([, b]) => b as { saved_job_ids: string[]; collection_id: string | null });
    expect(back.filter((b) => b.collection_id === "c1").map((b) => b.saved_job_ids.length)).toEqual([500, 100]);
    expect(back.filter((b) => b.collection_id === null).map((b) => b.saved_job_ids.length)).toEqual([500, 101]);
  });
});
