/**
 * Spec 069 B: AI writing with no hangs, limits shown before they're hit,
 * copy that matches what happens, and Claude named only for Claude users.
 * Invented people, places and companies only.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();

const { FakeApiError } = vi.hoisted(() => ({
  FakeApiError: class extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  },
}));

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    patch: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    getBlob: vi.fn(),
  },
  ApiError: FakeApiError,
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
  AI_WRITING_TIMEOUT_MS: 90_000,
  uploadTimeoutMs: () => 60_000,
  withDeadline: (work: (s: AbortSignal) => Promise<unknown>) => work(new AbortController().signal),
  readableError: (t: string) => t,
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut: vi.fn() } }) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import { LetterAllowanceNote } from "@/components/common/LetterAllowanceNote";
import { SmartBoostCard } from "@/components/settings/SmartBoostCard";
import { MeBoostPage } from "@/routes/MeSectionPage";
import AIApplyPage from "@/routes/AiApplyPage";
import { LetterBuilderSheet } from "@/components/jobs/LetterBuilderSheet";

const CAPS = { titles: 5, look: 10, answer: 20, reword: 30, suggest: 60, letter: 3 };
let boost: Record<string, unknown>;
let routes: Record<string, unknown>;

function renderIt(ui: React.ReactNode, path = "/") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  boost = {
    on: true,
    consented_at: "2026-12-01T10:00:00Z",
    caps_left: { ...CAPS, letter: 2 },
    caps: CAPS,
    exempt: false,
    writing_on: true,
    available: true,
  };
  routes = {
    "/v1/usage": {
      exempt: false,
      resets_at: "2026-12-11T08:00:00Z",
      kinds: {
        ai_document: { used: 1, limit: 10, left: 9, on: true },
        ai_read: { used: 0, limit: 5, left: 5, on: false },
        ai_autofill: { used: 0, limit: 100, left: 100, on: true },
        live_search: { used: 0, limit: 5, left: 5, on: true },
      },
      shared: {},
    },
    "/v1/onboarding": { items: [] },
    "/v1/users/me": { id: "u1", email: "wren@example.com", name: "Wren Calloway", role: "user" },
    "/v1/ai/resumes": [{ id: "r1", filename: "Wren_Calloway.pdf", is_active: true, document_id: null }],
  };
  get.mockImplementation((path: string) =>
    Promise.resolve(path === "/v1/me/smart-boost" ? boost : (routes[path] ?? [])),
  );
});

describe("the letter limit, shown before it's hit", () => {
  it("says how many AI letters are left today", async () => {
    renderIt(<LetterAllowanceNote />);
    expect(await screen.findByText("2 of 3 AI letters left today")).toBeInTheDocument();
  });

  it("says a letter to fill in comes once today's are used", async () => {
    boost = { ...boost, caps_left: { ...CAPS, letter: 0 } };
    renderIt(<LetterAllowanceNote />);
    expect(
      await screen.findByText("No AI letters left today: you get a letter to fill in. More tomorrow."),
    ).toBeInTheDocument();
  });

  it("with Smart boost off, says a letter to fill in comes", async () => {
    boost = { ...boost, on: false };
    renderIt(<LetterAllowanceNote />);
    expect(await screen.findByText("Smart boost is off: you get a letter to fill in.")).toBeInTheDocument();
  });

  it("says nothing for the owner, who is never stopped", async () => {
    boost = { ...boost, exempt: true };
    renderIt(<LetterAllowanceNote />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/me/smart-boost"));
    expect(screen.queryByTestId("letter-allowance")).toBeNull();
  });
});

describe("the Smart boost page", () => {
  it("leads with what Smart boost does and today's limits", async () => {
    renderIt(<SmartBoostCard />);
    expect(await screen.findByText(/a first cover letter draft, a résumé and letter written for one job/)).toBeInTheDocument();
    const limits = await screen.findByRole("list", { name: "Daily limits" });
    expect(limits).toHaveTextContent("2 of 3 AI letter drafts");
    expect(limits).toHaveTextContent("9 of 10 tailored résumés and letters");
    expect(screen.getByText(/sent to NVIDIA/)).toBeInTheDocument();
  });

  it("off, it says what a day holds", async () => {
    boost = { ...boost, on: false };
    renderIt(<SmartBoostCard />);
    const limits = await screen.findByRole("list", { name: "Daily limits" });
    expect(limits).toHaveTextContent("3 AI letter drafts");
    expect(screen.getByText("A day, once it's on")).toBeInTheDocument();
  });

  it("folds Connect Claude into its own section, opened by a #connect link", async () => {
    const { unmount } = renderIt(<MeBoostPage />, "/me/boost");
    const connect = (await screen.findByText("Connect Claude or another AI")).closest("details")!;
    expect(connect).not.toHaveAttribute("open");
    unmount();
    renderIt(<MeBoostPage />, "/me/boost#connect");
    const opened = (await screen.findByText("Connect Claude or another AI")).closest("details")!;
    expect(opened).toHaveAttribute("open");
  });
});

describe("Tailored résumé and letter never waits forever", () => {
  it("says what it's writing while it works", async () => {
    post.mockImplementation(() => new Promise(() => {}));
    renderIt(<AIApplyPage />, "/ai-apply");
    const tailor = await screen.findByRole("button", { name: /Tailor résumé/ });
    await waitFor(() => expect(tailor).toBeEnabled());
    await userEvent.click(tailor);
    expect(await screen.findByText("Writing your tailored résumé… this takes up to a minute.")).toBeInTheDocument();
  });

  it("a failure says so plainly, with Try again", async () => {
    post.mockRejectedValueOnce(
      new FakeApiError(0, "That took too long, so we stopped waiting. Try again."),
    );
    const doc = { id: "d1", document_type: "resume", content: "Wren Calloway", edited_content: null };
    post.mockResolvedValueOnce(doc);
    routes["/v1/ai/documents/d1"] = doc;
    renderIt(<AIApplyPage />, "/ai-apply");
    const tailor = await screen.findByRole("button", { name: /Tailor résumé/ });
    await waitFor(() => expect(tailor).toBeEnabled());
    await userEvent.click(tailor);
    expect(
      await screen.findByText(/Couldn't write your tailored résumé\. That took too long, so we stopped waiting/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[1][1]).toMatchObject({ document_type: "resume" });
    expect(await screen.findByDisplayValue("Wren Calloway")).toBeInTheDocument();
  });

  it("names what its counter counts", async () => {
    renderIt(<AIApplyPage />, "/ai-apply");
    expect(await screen.findByText(/9 of 10 tailored résumés and letters left today/)).toBeInTheDocument();
  });
});

describe("Build my letter says what will happen", () => {
  const empty = {
    text: "",
    words: 0,
    greeting: "",
    signature: "",
    parts: { hook: null, story: null, close: null },
    options: { hook: [], story: [], close: [] },
    warnings: [],
    company: "Tailspin Clinics",
    job_title: "IT Support Specialist",
  };

  it("no stories, Smart boost on: new words are written by Smart boost", async () => {
    post.mockResolvedValue(empty);
    renderIt(<LetterBuilderSheet savedJobId="sj1" open onClose={vi.fn()} />);
    expect(
      await screen.findByText("No stories yet. Smart boost can write a new draft from this job and your Main résumé."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Nothing new is written/)).toBeNull();
    expect(await screen.findByText("2 of 3 AI letters left today")).toBeInTheDocument();
  });

  it("no stories, Smart boost off: a letter to fill in", async () => {
    boost = { ...boost, on: false };
    post.mockResolvedValue(empty);
    renderIt(<LetterBuilderSheet savedJobId="sj1" open onClose={vi.fn()} />);
    expect(
      await screen.findByText("No stories yet. Start from a letter to fill in, with this job already in it."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Nothing new is written/)).toBeNull();
  });
});
