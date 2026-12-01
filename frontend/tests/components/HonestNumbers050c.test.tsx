import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.fn();
const put = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: vi.fn().mockResolvedValue(undefined),
    post: (...a: unknown[]) => post(...a),
    put: (...a: unknown[]) => put(...a),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

vi.mock("@/components/common/PdfViewer", () => ({
  PdfViewer: ({ filename }: { filename: string }) => <div data-testid="pdf">{filename}</div>,
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signInWithPassword: vi.fn(), signUp: vi.fn(), signInWithOAuth: vi.fn() } }),
}));

import { ResumeBuilderSheet } from "@/components/jobs/ResumeBuilderSheet";
import type { BuildPreview } from "@/hooks/useResumeBuilder";

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function preview(over: Partial<BuildPreview> = {}): BuildPreview {
  return {
    markdown: "# Quinn Harlow",
    pdf_base64: btoa("%PDF-1.4"),
    pages: 1,
    before: { score: 67, matched: ["sql"], missing: ["terraform", "go"] },
    after: { score: 67, matched: ["sql"], missing: ["terraform", "go"] },
    groups: [],
    picks: [],
    file_name: "Quinn Harlow - Platform Engineer Résumé.pdf",
    layout_problem: "",
    notes: [],
    ask: [],
    added: [],
    left_out: [],
    answered: [
      { skill: "terraform", label: "Terraform", level: "some", added: false },
      { skill: "go", label: "Go", level: "no", added: false },
    ],
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  put.mockResolvedValue({});
});

describe("Résumé builder: skills you already answered (050 C)", () => {
  it("shows each answer; an “A little” one can be added anyway, a “No” can't", async () => {
    post.mockResolvedValue(preview());
    wrap(<ResumeBuilderSheet savedJobId="sj1" jobTitle="Platform Engineer" open onClose={vi.fn()} />);
    const box = await screen.findByRole("region", { name: "Skills you answered" });
    expect(box).toHaveTextContent("Terraform · You said a little");
    expect(box).toHaveTextContent("Go · You said no");
    expect(within(box).getAllByRole("button", { name: "Add anyway" })).toHaveLength(1);
    await userEvent.click(within(box).getByRole("button", { name: "Add anyway" }));
    await waitFor(() =>
      expect(post).toHaveBeenLastCalledWith("/v1/saved-jobs/sj1/resume/build", {
        on: {},
        order: [],
        skills_on: ["terraform"],
      }),
    );
  });

  it("changing an answer saves it for every job", async () => {
    post.mockResolvedValue(preview());
    wrap(<ResumeBuilderSheet savedJobId="sj1" jobTitle="Platform Engineer" open onClose={vi.fn()} />);
    const box = await screen.findByRole("region", { name: "Skills you answered" });
    const go = within(box).getAllByRole("listitem")[1];
    await userEvent.click(within(go).getByRole("button", { name: "Change answer" }));
    await userEvent.click(within(go).getByRole("button", { name: "Have it" }));
    expect(put).toHaveBeenCalledWith("/v1/skill-inventory", { skill: "go", level: "have" });
  });

  it("says what to do when the résumé has no skills line", async () => {
    post.mockResolvedValue(preview({ no_skills_row: true, answered: [] }));
    wrap(<ResumeBuilderSheet savedJobId="sj1" jobTitle="Platform Engineer" open onClose={vi.fn()} />);
    expect(await screen.findByText(/Your résumé has no skills line/)).toHaveTextContent("Me → Résumés");
  });
});

describe("Sign in (050 C)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("hides GitHub unless it's turned on", async () => {
    vi.stubEnv("VITE_AUTH_GITHUB", "");
    vi.resetModules();
    const { Login } = await import("@/routes/Login");
    wrap(<Login />);
    expect(screen.getByRole("button", { name: /Sign in/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue with GitHub" })).not.toBeInTheDocument();
  });

  it("shows GitHub when VITE_AUTH_GITHUB is true", async () => {
    vi.stubEnv("VITE_AUTH_GITHUB", "true");
    vi.resetModules();
    const { Login } = await import("@/routes/Login");
    wrap(<Login />);
    expect(screen.getByRole("button", { name: "Continue with GitHub" })).toBeInTheDocument();
  });
});
