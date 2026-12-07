/**
 * Every résumé pick ends in words that stay (spec 055): a line under the box
 * says "Uploading …", then "Added …", "You already have …" or why it failed,
 * and is still there a minute later (a toast fades). An upload the server
 * never answers ends in a plain error instead of spinning forever.
 * Invented files throughout.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    api: {
      get: (...a: unknown[]) => get(...a),
      post: (...a: unknown[]) => post(...a),
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
      getBlob: vi.fn(),
    },
    ApiError: actual.ApiError,
    withDeadline: actual.withDeadline,
    uploadTimeoutMs: actual.uploadTimeoutMs,
    getAccessToken: vi.fn().mockResolvedValue("token"),
    API_BASE: "http://localhost:8000",
  };
});

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { ResumeUpload } from "@/components/ai/ResumeUpload";
import { ResumesCard } from "@/components/settings/ResumesCard";
import { uploadTimeoutMs } from "@/lib/api";
import type { ResumeRecord } from "@/hooks/useAI";

const saved = (filename: string, extra: Partial<ResumeRecord> = {}): ResumeRecord => ({
  id: "r1",
  user_id: "u",
  filename,
  mime_type: "application/pdf",
  file_size_bytes: 10,
  is_active: true,
  is_master: false,
  document_id: null,
  created_at: "2026-12-06T10:00:00Z",
  ...extra,
});

const pdf = (name: string) => new File(["%PDF-1.4 pat"], name, { type: "application/pdf" });

function pick(file: File) {
  fireEvent.change(screen.getByTestId("resume-file"), { target: { files: [file] } });
}

function wrap(ui: React.ReactNode = <ResumeUpload />) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      {ui}
    </QueryClientProvider>,
  );
}

/** Let a minute go by (a toast is long gone by then). */
async function aMinuteLater() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(61_000);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  get.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

describe("Résumé upload: what happened stays under the box (spec 055)", () => {
  it("says it's uploading the file it was given, by name", () => {
    post.mockReturnValue(new Promise(() => {}));
    wrap();
    pick(pdf("Pat_Example_Resume.pdf"));
    expect(screen.getByRole("status")).toHaveTextContent("Uploading Pat_Example_Resume.pdf…");
  });

  it("a new file: 'Added <name>' is still there a minute later", async () => {
    post.mockResolvedValue(saved("Pat_Example_Resume.pdf"));
    wrap();
    pick(pdf("Pat_Example_Resume.pdf"));
    expect(await screen.findByText("Added Pat_Example_Resume.pdf")).toBeInTheDocument();
    get.mockResolvedValue([saved("Pat_Example_Resume.pdf")]);
    await aMinuteLater();
    expect(screen.getByRole("status")).toHaveTextContent("Added Pat_Example_Resume.pdf");
  });

  it("the same file again: 'You already have <name>' stays", async () => {
    post.mockResolvedValue(saved("Pat_Example_Resume.pdf", { already_had: true }));
    wrap();
    pick(pdf("Pat_Example_Resume.pdf"));
    expect(await screen.findByText("You already have Pat_Example_Resume.pdf")).toBeInTheDocument();
    await aMinuteLater();
    expect(screen.getByRole("status")).toHaveTextContent("You already have Pat_Example_Resume.pdf");
  });

  it("a refused file: the server's reason stays", async () => {
    const { ApiError } = await import("@/lib/api");
    post.mockRejectedValue(new ApiError(400, "Couldn't open that file. Try another copy."));
    wrap();
    pick(pdf("Pat_Broken.pdf"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't open that file. Try another copy.");
    await aMinuteLater();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't open that file. Try another copy.");
  });

  it("an upload the server never answers ends in a plain error, and the box works again", async () => {
    post.mockReturnValue(new Promise(() => {}));
    wrap();
    pick(pdf("Pat_Example_Resume.pdf"));
    expect(screen.getByText("Uploading…")).toBeInTheDocument();
    await aMinuteLater();
    expect(screen.getByRole("alert")).toHaveTextContent("The upload took too long. Try again.");
    expect(screen.getByText("Drop your résumé here or click to browse")).toBeInTheDocument();
    expect(screen.getByTestId("resume-file")).toBeEnabled();
  });

  it("the next pick replaces the last line", async () => {
    post.mockResolvedValueOnce(saved("One.pdf")).mockResolvedValueOnce(saved("Two.pdf", { id: "r2" }));
    wrap();
    pick(pdf("One.pdf"));
    expect(await screen.findByText("Added One.pdf")).toBeInTheDocument();
    pick(pdf("Two.pdf"));
    expect(await screen.findByText("Added Two.pdf")).toBeInTheDocument();
    expect(screen.queryByText("Added One.pdf")).not.toBeInTheDocument();
  });

  it("a big file gets longer before it counts as stuck", () => {
    expect(uploadTimeoutMs(0)).toBe(60_000);
    expect(uploadTimeoutMs(5_000_000)).toBe(160_000);
  });

  it("Replace (your only résumé) leaves the same lasting line", async () => {
    get.mockImplementation((path: string) =>
      Promise.resolve(path === "/v1/ai/resumes" ? [saved("Only.pdf", { id: "a" })] : []),
    );
    post.mockResolvedValue(saved("Only.pdf", { id: "a", already_had: true }));
    wrap(<ResumesCard />);
    await screen.findByLabelText("Replace Only.pdf");
    fireEvent.change(screen.getByTestId("replace-a"), { target: { files: [pdf("Only.pdf")] } });
    expect(await screen.findByText("You already have Only.pdf")).toBeInTheDocument();
    await aMinuteLater();
    expect(screen.getByText("You already have Only.pdf")).toBeInTheDocument();
  });
});
