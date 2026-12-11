/**
 * Résumés and settings that stick (spec 050 B): one main-résumé label, any
 * résumé can be made main or sent, the main one can be deleted (the confirm
 * names the next one), the only one is replaced instead; one upload is one
 * request; every save in Me says how it went.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const put = vi.fn();
const patch = vi.fn();
const del = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    put: (...a: unknown[]) => put(...a),
    patch: (...a: unknown[]) => patch(...a),
    delete: (...a: unknown[]) => del(...a),
    getBlob: vi.fn(),
  },
  ApiError: class extends Error {},
  // The upload's deadline (spec 055) is ResumeUpload055.test.tsx's.
  withDeadline: (work: (signal: AbortSignal) => Promise<unknown>) => work(new AbortController().signal),
  uploadTimeoutMs: () => 60_000,
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
);
vi.mock("sonner", () => ({ toast }));

import { ResumesCard } from "@/components/settings/ResumesCard";
import { ResumeUpload, UNREACHED } from "@/components/ai/ResumeUpload";
import { DataExportCard, FollowUpDaysCard } from "@/components/settings/AccountCards";
import { SmartBoostCard } from "@/components/settings/SmartBoostCard";
import { deletePlan, mainResume, successor } from "@/lib/resumeChoice";
import type { ResumeRecord } from "@/hooks/useAI";

const r = (id: string, filename: string, extra: Partial<ResumeRecord> = {}): ResumeRecord => ({
  id,
  user_id: "u",
  filename,
  mime_type: "application/pdf",
  file_size_bytes: 1,
  is_active: false,
  is_master: false,
  document_id: null,
  created_at: "2026-11-01T10:00:00Z",
  ...extra,
});

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

let resumes: ResumeRecord[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  resumes = [];
  get.mockImplementation((path: string) =>
    Promise.resolve(path === "/v1/profile-facts" ? [] : resumes),
  );
  put.mockResolvedValue({});
  del.mockResolvedValue(null);
});

describe("which résumé is which (pure)", () => {
  const sent = r("a", "sent.pdf", { is_active: true, created_at: "2026-11-03T00:00:00Z" });
  const older = r("b", "older.pdf", { created_at: "2026-11-01T00:00:00Z" });
  const newer = r("c", "newer.pdf", { created_at: "2026-11-02T00:00:00Z" });
  const onJob = r("d", "for-one-job.pdf", { uploaded_for_job: true, created_at: "2026-11-04T00:00:00Z" });

  it("none picked: the sent one is main", () => {
    expect(mainResume([sent, older])?.id).toBe("a");
  });

  it("the newest Settings upload takes over", () => {
    expect(successor([sent, older, newer, onJob], sent)?.id).toBe("c");
    expect(successor([sent, onJob], sent)?.id).toBe("d");
  });

  it("the confirm names who takes over; the only one is blocked", () => {
    expect(deletePlan([sent, older, newer], sent).text).toBe(
      "Delete sent.pdf? newer.pdf becomes your main résumé.",
    );
    expect(deletePlan([sent], sent)).toEqual({
      blocked: true,
      text: "This is your only résumé. Upload a new one to replace it.",
    });
    const full = r("f", "full.pdf", { is_master: true });
    expect(deletePlan([sent, full], full).text).toBe("Delete full.pdf? sent.pdf becomes your main résumé.");
    expect(deletePlan([sent, full], sent).text).toBe("Delete sent.pdf? full.pdf is sent with applications instead.");
  });

  it("a main one with nothing sent names the same successor the server picks", () => {
    const main = r("m", "main.pdf", { is_master: true, created_at: "2026-11-05T00:00:00Z" });
    expect(deletePlan([main, older, newer, onJob], main).text).toBe(
      "Delete main.pdf? newer.pdf becomes your main résumé.",
    );
    expect(deletePlan([main], main).blocked).toBe(true);
  });
});

describe("Me › Résumés", () => {
  it("the main résumé can be deleted after a confirm naming the next one", async () => {
    resumes = [
      r("a", "new.pdf", { is_active: true, created_at: "2026-11-02T00:00:00Z" }),
      r("b", "old.docx", { created_at: "2026-11-01T00:00:00Z" }),
    ];
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    wrap(<ResumesCard />);
    await userEvent.click(await screen.findByRole("button", { name: "Delete new.pdf" }));
    expect(confirm).toHaveBeenCalledWith("Delete new.pdf? old.docx becomes your main résumé.");
    await waitFor(() => expect(del).toHaveBeenCalledWith("/v1/ai/resumes/a"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Deleted new.pdf"));
  });

  it("a résumé an application is using: the server's words in the toast", async () => {
    resumes = [r("a", "sent.pdf", { is_active: true }), r("b", "other.pdf")];
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { ApiError } = await import("@/lib/api");
    del.mockRejectedValue(new ApiError("An application is using this résumé. Finish or stop it first."));
    wrap(<ResumesCard />);
    await userEvent.click(await screen.findByRole("button", { name: "Delete sent.pdf" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("An application is using this résumé. Finish or stop it first."),
    );
  });

  it("the only résumé offers Replace instead of Delete", async () => {
    resumes = [r("a", "only.pdf", { is_active: true })];
    wrap(<ResumesCard />);
    expect(await screen.findByLabelText("Replace only.pdf")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete only.pdf" })).toBeNull();
    post.mockResolvedValue(r("n", "new.pdf", { is_active: true }));
    const file = new File(["%PDF-1.4"], "new.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByTestId("replace-a"), { target: { files: [file] } });
    await waitFor(() => expect(del).toHaveBeenCalledWith("/v1/ai/resumes/a"));
  });

  it("main and sent split: both labels, one line why, a button for each", async () => {
    resumes = [r("a", "sent.pdf", { is_active: true }), r("b", "full.pdf", { is_master: true }), r("c", "other.pdf")];
    wrap(<ResumesCard />);
    expect(await screen.findByText("Sent with applications")).toBeInTheDocument();
    expect(screen.getByText(/Job Catcher attaches the one marked/)).toBeInTheDocument();
    expect(screen.getAllByText("Main résumé")).toHaveLength(1);
    const sends = screen.getAllByRole("button", { name: /Send this one/ });
    await userEvent.click(sends[sends.length - 1]);
    await waitFor(() => expect(put).toHaveBeenCalledWith("/v1/ai/resumes/c/usual", {}));
    const mains = screen.getAllByRole("button", { name: /Make main/ });
    await userEvent.click(mains[mains.length - 1]);
    await waitFor(() => expect(put).toHaveBeenCalledWith("/v1/ai/resumes/c/master", {}));
  });

  it("a failed change says so", async () => {
    resumes = [r("a", "sent.pdf", { is_active: true }), r("b", "other.pdf")];
    put.mockRejectedValue(new Error("down"));
    wrap(<ResumesCard />);
    await userEvent.click(await screen.findByRole("button", { name: /Make main/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't change your main résumé"));
  });
});

describe("Résumé upload", () => {
  it("one pick is one upload, even if the file comes twice", async () => {
    let finish: (v: unknown) => void = () => {};
    post.mockReturnValue(new Promise((res) => (finish = res)));
    wrap(<ResumeUpload />);
    const input = screen.getByTestId("resume-file");
    const file = new File(["%PDF-1.4"], "cv.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.change(input, { target: { files: [file] } });
    finish(r("a", "cv.pdf", { is_active: true }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Résumé added", { description: "cv.pdf" }));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("the same file again says you already have it", async () => {
    post.mockResolvedValue(r("a", "cv.pdf", { is_active: true, already_had: true }));
    wrap(<ResumeUpload />);
    const file = new File(["%PDF-1.4"], "cv.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByTestId("resume-file"), { target: { files: [file] } });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("You already have this résumé", { description: "cv.pdf" }),
    );
  });

  it("asks before moving a main résumé picked apart", async () => {
    post.mockResolvedValue(r("a", "cv.pdf", { is_active: true, ask_master: true }));
    wrap(<ResumeUpload />);
    const file = new File(["%PDF-1.4"], "cv.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByTestId("resume-file"), { target: { files: [file] } });
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Make it your main résumé too?", expect.anything()));
  });

  it("the drop zone is the file box's own label: a click reaches the box, and Tab does too (spec 054)", async () => {
    wrap(<ResumeUpload />);
    const box = screen.getByLabelText("Upload résumé");
    expect(box).toHaveAttribute("type", "file");
    expect(box.closest("label")).toHaveTextContent("Drop your résumé here or click to browse");
    const opened = vi.fn((e: Event) => e.preventDefault()); // jsdom has no picker
    box.addEventListener("click", opened);
    await userEvent.click(screen.getByText("Drop your résumé here or click to browse"));
    expect(opened).toHaveBeenCalledTimes(1);
    box.blur();
    await userEvent.tab();
    expect(box).toHaveFocus();
  });

  it("a file it can't take says why, in a toast and under the box (spec 054)", async () => {
    wrap(<ResumeUpload />);
    const file = new File(["hello"], "notes.txt", { type: "text/plain" });
    fireEvent.change(screen.getByTestId("resume-file"), { target: { files: [file] } });
    expect(toast.error).toHaveBeenCalledWith("notes.txt isn't a PDF or Word (.docx) file.");
    expect(screen.getByRole("alert")).toHaveTextContent("notes.txt isn't a PDF or Word (.docx) file.");
    expect(post).not.toHaveBeenCalled();
  });

  it("a PDF the browser gives no type for still uploads (spec 054)", async () => {
    post.mockResolvedValue(r("a", "cv.pdf", { is_active: true }));
    wrap(<ResumeUpload />);
    const file = new File(["%PDF-1.4"], "cv.pdf", { type: "" });
    fireEvent.change(screen.getByTestId("resume-file"), { target: { files: [file] } });
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  });

  it("a second file while one is uploading says to wait (spec 054)", async () => {
    post.mockReturnValue(new Promise(() => {}));
    wrap(<ResumeUpload />);
    const input = screen.getByTestId("resume-file");
    fireEvent.change(input, { target: { files: [new File(["%PDF-1.4"], "a.pdf", { type: "application/pdf" })] } });
    fireEvent.change(input, { target: { files: [new File(["%PDF-1.5"], "b.pdf", { type: "application/pdf" })] } });
    expect(toast).toHaveBeenCalledWith("Still uploading your last file", expect.anything());
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  });

  it("an upload the server turns down says why (spec 054)", async () => {
    post.mockRejectedValue(new Error("boom"));
    wrap(<ResumeUpload />);
    fireEvent.change(screen.getByTestId("resume-file"), { target: { files: [new File(["%PDF-1.4"], "cv.pdf", { type: "application/pdf" })] } });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(UNREACHED));
    expect(screen.getByRole("alert")).toHaveTextContent(UNREACHED);
    // ... with Try again (spec 070 C).
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("no '(active)' banner; the main one is named only where asked", async () => {
    resumes = [r("a", "cv.pdf", { is_active: true })];
    wrap(<ResumeUpload showMain />);
    expect(await screen.findByText("Main résumé")).toBeInTheDocument();
    expect(screen.queryByText("(active)")).toBeNull();
  });
});

describe("Me › Account saves", () => {
  it("follow-up days: a choice that saves at once, says Saved, and is still there after a reload", async () => {
    let stored = 7;
    get.mockImplementation(() => Promise.resolve({ id: "u", email: "pat@example.com", follow_up_days: stored }));
    patch.mockImplementation((_p: string, body: { follow_up_days: number }) => {
      stored = body.follow_up_days;
      return Promise.resolve({ id: "u", email: "pat@example.com", follow_up_days: stored });
    });
    const first = wrap(<FollowUpDaysCard />);
    const box = await screen.findByLabelText("Follow up after");
    await waitFor(() => expect(box).toHaveValue("7"));
    await userEvent.selectOptions(box, "5");
    expect(patch).toHaveBeenCalledWith("/v1/users/me", { follow_up_days: 5 });
    expect(await screen.findByRole("status")).toHaveTextContent("Saved");
    first.unmount();
    // A reload: a new query client reading the server again.
    wrap(<FollowUpDaysCard />);
    await waitFor(() => expect(screen.getByLabelText("Follow up after")).toHaveValue("5"));
  });

  it("follow-up days: a failed save says so and goes back", async () => {
    get.mockResolvedValue({ id: "u", email: "pat@example.com", follow_up_days: 7 });
    patch.mockRejectedValue(new Error("down"));
    wrap(<FollowUpDaysCard />);
    const box = await screen.findByLabelText("Follow up after");
    await waitFor(() => expect(box).toHaveValue("7"));
    await userEvent.selectOptions(box, "5");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't save follow-up days. Try again."));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save");
    expect(box).toHaveValue("7");
  });

  it("export: a failure is never silent", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    wrap(<DataExportCard />);
    await userEvent.click(screen.getByRole("button", { name: /Export data/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't export your data. Try again."));
    vi.unstubAllGlobals();
  });

  it("Smart boost: a skeleton while loading, then a way to retry an error", async () => {
    get.mockReturnValue(new Promise(() => {}));
    const view = wrap(<SmartBoostCard />);
    expect(screen.getByLabelText("Loading Smart boost")).toBeInTheDocument();
    view.unmount();
    get.mockRejectedValue(new Error("down"));
    wrap(<SmartBoostCard />);
    expect(await screen.findByText("Couldn't load Smart boost.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
