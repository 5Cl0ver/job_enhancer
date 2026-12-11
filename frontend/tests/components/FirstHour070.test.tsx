/**
 * Spec 070 C: the first hour's tester reports. Invented data only.
 * - The Welcome's first résumé upload "did nothing for ~6 s": every press now
 *   says Uploading… at once, Waking the server… when the server is slow,
 *   and ends in a result or a plain error with Try again.
 * - "Get Job Catcher" ticks once this browser has Job Catcher.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
  withDeadline: (work: (s: AbortSignal) => Promise<unknown>) => work(new AbortController().signal),
  uploadTimeoutMs: () => 60_000,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), toast) }));
vi.mock("@/hooks/useServerReady", () => ({ useServerReady: () => ({ ready: true, failed: false }) }));

import { ResumeStep } from "@/components/onboarding/ResumeStep";
import { UNREACHED, WAKE_NOTE_MS } from "@/components/ai/ResumeUpload";
import { type Onboarding, withJobCatcherHere } from "@/hooks/useOnboarding";

const RESUME = {
  id: "r1",
  filename: "riley_example.pdf",
  is_active: true,
  already_had: false,
  ask_master: false,
};

function routes(path: string) {
  if (path === "/v1/ai/resumes") return Promise.resolve([]);
  if (path === "/v1/users/me/application-profile") return Promise.resolve({ first_name: null });
  if (path.endsWith("/details"))
    return Promise.resolve({ resume_id: "r1", filename: RESUME.filename, read: true, work: [], education: [], skills: [], certifications: [], websites: [] });
  return Promise.reject(new Error(`unexpected GET ${path}`));
}

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ResumeStep onDone={vi.fn()} onLater={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const pdf = () => new File(["%PDF-1.4 invented"], "riley_example.pdf", { type: "application/pdf" });

async function pick() {
  const box = await screen.findByLabelText("Résumé file");
  fireEvent.change(box, { target: { files: [pdf()] } });
}

beforeEach(() => {
  get.mockReset().mockImplementation(routes);
  post.mockReset();
  toast.error.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the Welcome's résumé upload is never silent", () => {
  it("is a real file box whose press says Uploading… at once", async () => {
    post.mockImplementation(() => new Promise(() => {})); // the server hasn't answered yet
    wrap();
    // The press opens the chooser natively: the box sits inside its label.
    const box = await screen.findByLabelText("Résumé file");
    expect(box.closest("label")).not.toBeNull();
    await pick();
    expect(await screen.findByText("Uploading…")).toBeInTheDocument();
    expect(screen.getByText(/Uploading riley_example\.pdf/)).toBeInTheDocument();
  });

  it("a slow server says it's waking, then the résumé is read", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let answer: (r: typeof RESUME) => void = () => {};
    post.mockImplementation((path: string) => {
      if (path === "/v1/ai/resumes") return new Promise((res) => (answer = res));
      return new Promise(() => {}); // reading takes its time
    });
    wrap();
    await pick();
    await act(async () => {
      vi.advanceTimersByTime(WAKE_NOTE_MS + 100);
    });
    expect(await screen.findByText(/Waking the server, this can take up to a minute/)).toBeInTheDocument();
    expect(screen.getByText("Waking the server…")).toBeInTheDocument();
    await act(async () => answer(RESUME));
    expect(await screen.findByText("Reading your résumé…")).toBeInTheDocument();
    expect(screen.queryByText(/Waking the server/)).toBeNull();
  });

  it("a failed first try says so, and Try again sends the same file", async () => {
    post
      .mockImplementationOnce(() => Promise.reject(new TypeError("Failed to fetch")))
      .mockImplementation((path: string) =>
        path === "/v1/ai/resumes" ? Promise.resolve(RESUME) : new Promise(() => {}),
      );
    wrap();
    await pick();
    expect(await screen.findByRole("alert")).toHaveTextContent(UNREACHED);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Reading your résumé…")).toBeInTheDocument();
    const uploads = post.mock.calls.filter(([p]) => p === "/v1/ai/resumes");
    expect(uploads).toHaveLength(2);
    expect((uploads[1][1] as FormData).get("file")).toMatchObject({ name: "riley_example.pdf" });
  });
});

describe("Getting started knows this browser has Job Catcher", () => {
  const base: Onboarding = {
    welcome: { step: 3, done: true },
    checklist_hidden: false,
    items: [
      { key: "resume", done: true, required: true },
      { key: "job_catcher", done: false, required: true },
      { key: "email", done: false, required: false },
    ],
    required_done: 1,
    required_total: 2,
  };

  it("ticks Get Job Catcher when it's here, even signed in elsewhere", () => {
    const out = withJobCatcherHere(base, true);
    expect(out.items.find((i) => i.key === "job_catcher")).toMatchObject({ done: true, here: true });
    expect(out.required_done).toBe(2);
  });

  it("changes nothing when it isn't here or is already ticked", () => {
    expect(withJobCatcherHere(base, false)).toBe(base);
    const ticked = withJobCatcherHere(base, true);
    expect(withJobCatcherHere(ticked, true)).toBe(ticked);
  });
});

