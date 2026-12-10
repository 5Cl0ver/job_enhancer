import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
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
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

vi.mock("@/components/common/PdfViewer", () => ({
  PdfViewer: ({ filename }: { filename: string }) => <div data-testid="pdf">{filename}</div>,
}));

import { LetterBuilderSheet } from "@/components/jobs/LetterBuilderSheet";
import { ResumeBuilderSheet } from "@/components/jobs/ResumeBuilderSheet";
import { SkillCards } from "@/components/jobs/SkillCards";
import { LetterPiecesCard } from "@/components/settings/LetterPiecesCard";
import { SkillsCard } from "@/components/settings/SkillsCard";
import type { LetterPreview } from "@/hooks/useLetterBuilder";
import type { BuildPreview } from "@/hooks/useResumeBuilder";

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  put.mockResolvedValue({});
  del.mockResolvedValue(undefined);
});

describe("SkillCards", () => {
  it("asks once: an answer is saved and the card is marked in its place", async () => {
    const skills = [
      { skill: "kubernetes", label: "Kubernetes" },
      { skill: "go", label: "Go" },
    ];
    const { rerender } = wrap(<SkillCards skills={skills} />);
    await userEvent.click(screen.getByRole("button", { name: "Kubernetes: Have it" }));
    expect(put).toHaveBeenCalledWith("/v1/skill-inventory", { skill: "kubernetes", level: "have" });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Kubernetes: Have it" })).not.toBeInTheDocument(),
    );
    const rows = () => within(screen.getByLabelText("Skills this job asks for")).getAllByRole("listitem");
    // Still there, first, marked: nothing below it moved up.
    expect(rows()[0]).toHaveTextContent("Kubernetes");
    expect(rows()[0]).toHaveAttribute("data-answered", "true");
    expect(within(rows()[0]).getByRole("status")).toHaveTextContent("Have it");
    // The server's list drops it: it keeps its place.
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <SkillCards skills={[skills[1]]} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toHaveTextContent("Kubernetes");
    expect(rows()[1]).toHaveTextContent(/^Go/);
    await userEvent.click(screen.getByRole("button", { name: "Go: No" }));
    expect(put).toHaveBeenLastCalledWith("/v1/skill-inventory", { skill: "go", level: "no" });
    await waitFor(() => expect(rows()[1]).toHaveAttribute("data-answered", "true"));
  });

  it("nothing looks picked before a tap: every answer button is the same", () => {
    wrap(<SkillCards skills={[{ skill: "docker", label: "Docker" }]} />);
    const classes = ["Have it", "A little", "No"].map(
      (l) => screen.getByRole("button", { name: `Docker: ${l}` }).className,
    );
    expect(new Set(classes).size).toBe(1);
    expect(classes[0]).toContain("border"); // outline, not filled
  });

  it("shows nothing with nothing to ask", () => {
    const { container } = wrap(<SkillCards skills={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

function buildPreview(over: Partial<BuildPreview> = {}): BuildPreview {
  return {
    markdown: "# Jordan Vale",
    pdf_base64: btoa("%PDF-1.4"),
    pages: 1,
    before: { score: 50, matched: ["sql"], missing: ["kubernetes", "go"] },
    after: { score: 75, matched: ["sql", "kubernetes"], missing: ["go"] },
    groups: [{ key: "g1", title: "Platform Engineer · Northwind Labs" }],
    picks: [
      {
        hash: "b1",
        kind: "bullet",
        text: "Wrote SQL reports.",
        group: "g1",
        on: true,
        choosable: true,
        reason: "Picked: shows SQL.",
        skills: ["SQL"],
        user_set: false,
      },
    ],
    file_name: "Jordan Vale - Platform Engineer Résumé.pdf",
    layout_problem: "",
    notes: [],
    ask: [{ skill: "go", label: "Go" }],
    added: [{ skill: "kubernetes", label: "Kubernetes" }],
    left_out: [],
    ...over,
  };
}

describe("ResumeBuilderSheet with skills you have", () => {
  it("shows the cards and lets you leave an added skill out", async () => {
    post.mockResolvedValue(buildPreview());
    wrap(<ResumeBuilderSheet savedJobId="sj1" jobTitle="Platform Engineer" open onClose={vi.fn()} />);
    expect(await screen.findByText("Do you have these?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go: Have it" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Leave out Kubernetes" }));
    await waitFor(() =>
      expect(post).toHaveBeenLastCalledWith("/v1/saved-jobs/sj1/resume/build", {
        on: {},
        order: [],
        skills_off: ["kubernetes"],
      }),
    );
  });
});

function letterPreview(over: Partial<LetterPreview> = {}): LetterPreview {
  const hook = { id: "h1", title: "", text: "I build reports people trust.", tags: ["sql"], shows: ["SQL"] };
  const story = { id: "s1", title: "The move", text: "I moved 40 services.", tags: [], shows: [] };
  const story2 = { id: "s2", title: "Accounts", text: "I cleaned up 300 accounts.", tags: [], shows: [] };
  return {
    text: "Hello Tailspin Clinics team,\n\nI build reports people trust.\n\nI moved 40 services.\n\nBest,\nQuinn Harlow",
    words: 17,
    greeting: "Hello Tailspin Clinics team,",
    signature: "Best,\nQuinn Harlow",
    parts: { hook: "h1", story: "s1", close: null },
    options: { hook: [hook], story: [story, story2], close: [] },
    warnings: [{ code: "short", text: "It's quite short. Add a story, or a longer hook." }],
    company: "Tailspin Clinics",
    job_title: "IT Support Specialist",
    ...over,
  };
}

describe("LetterBuilderSheet", () => {
  it("shows the letter, its words and warnings; swaps a part; approves", async () => {
    post.mockImplementation((path: string) =>
      Promise.resolve(path.endsWith("/approve") ? { id: "d1", words: 17 } : letterPreview()),
    );
    wrap(<LetterBuilderSheet savedJobId="sj1" open onClose={vi.fn()} />);
    const letter = await screen.findByLabelText("Your letter");
    expect(letter).toHaveTextContent("Hello Tailspin Clinics team,");
    expect(letter).toHaveTextContent("Quinn Harlow");
    expect(screen.getByText("17 words")).toBeInTheDocument();
    expect(screen.getByText(/quite short/)).toBeInTheDocument();
    expect(screen.getByText("Shows SQL.")).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Story" }), "s2");
    await waitFor(() =>
      expect(post).toHaveBeenLastCalledWith("/v1/saved-jobs/sj1/letter/build", { story: "s2" }),
    );
    await userEvent.click(screen.getByRole("button", { name: /Approve/ }));
    await waitFor(() =>
      expect(post).toHaveBeenLastCalledWith("/v1/saved-jobs/sj1/letter/build/approve", { story: "s2" }),
    );
    expect(await screen.findByText("It's this job's cover letter now.")).toBeInTheDocument();
  });

  it("says when Approve replaces the job's letter", async () => {
    post.mockResolvedValue(letterPreview());
    const { unmount } = wrap(<LetterBuilderSheet savedJobId="sj1" open onClose={vi.fn()} />);
    await screen.findByLabelText("Your letter");
    expect(screen.queryByText("This replaces the job's current letter.")).not.toBeInTheDocument();
    unmount();
    wrap(<LetterBuilderSheet savedJobId="sj1" open replaces onClose={vi.fn()} />);
    expect(await screen.findByText("This replaces the job's current letter.")).toBeInTheDocument();
  });

  it("with no stories yet, offers a draft without them, or adding them", async () => {
    post.mockResolvedValue(
      letterPreview({
        text: "",
        words: 0,
        parts: { hook: null, story: null, close: null },
        options: { hook: [], story: [], close: [] },
        warnings: [],
      }),
    );
    wrap(<LetterBuilderSheet savedJobId="sj1" open onClose={vi.fn()} />);
    expect(await screen.findByRole("link", { name: "Add my stories" })).toHaveAttribute(
      "href",
      "/me/letters#stories",
    );
    expect(screen.getByRole("link", { name: "Write a draft" })).toHaveAttribute("href", "/me/letters?draft=sj1#letters");
  });
});

describe("LetterPiecesCard", () => {
  it("lists your pieces by kind and adds one", async () => {
    get.mockResolvedValue([
      { id: "s1", kind: "story", title: "The move", text: "I moved 40 services.", tags: ["kubernetes"], position: 0 },
    ]);
    post.mockResolvedValue([]);
    wrap(<LetterPiecesCard />);
    const stories = await screen.findByRole("region", { name: "Stories" });
    expect(within(stories).getByText("The move")).toBeInTheDocument();
    expect(within(stories).getByText("kubernetes")).toBeInTheDocument();

    const hooks = screen.getByRole("region", { name: "Hooks" });
    await userEvent.click(within(hooks).getByRole("button", { name: "Add a hook" }));
    await userEvent.type(within(hooks).getByLabelText("Hook text"), "I like small teams.");
    await userEvent.click(within(hooks).getByRole("button", { name: "Save" }));
    expect(post).toHaveBeenCalledWith("/v1/letter-blocks", { kind: "hook", title: "", text: "I like small teams." });
  });

  it("moves and deletes a piece", async () => {
    get.mockResolvedValue([
      { id: "a", kind: "close", title: "", text: "Glad to talk.", tags: [], position: 0 },
      { id: "b", kind: "close", title: "Short", text: "Thanks.", tags: [], position: 1 },
    ]);
    // A change answers with the whole list, which replaces the shown one.
    patch.mockImplementation(() => get());
    wrap(<LetterPiecesCard />);
    await userEvent.click(await screen.findByRole("button", { name: "Move up: Short" }));
    expect(patch).toHaveBeenCalledWith("/v1/letter-blocks/b", { move: "up" });
    await userEvent.click(screen.getByRole("button", { name: "Delete Glad to talk." }));
    expect(del).toHaveBeenCalledWith("/v1/letter-blocks/a");
  });
});

describe("SkillsCard", () => {
  it("changes, removes and adds skills", async () => {
    get.mockResolvedValue([{ skill: "kubernetes", label: "Kubernetes", level: "have", updated_at: null }]);
    wrap(<SkillsCard />);
    await userEvent.selectOptions(await screen.findByLabelText("Do you have Kubernetes?"), "some");
    expect(put).toHaveBeenCalledWith("/v1/skill-inventory", { skill: "kubernetes", level: "some" });
    await userEvent.click(screen.getByRole("button", { name: "Remove Kubernetes" }));
    expect(del).toHaveBeenCalledWith("/v1/skill-inventory?skill=kubernetes");
    await userEvent.type(screen.getByLabelText("Add a skill"), "Terraform");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(put).toHaveBeenLastCalledWith("/v1/skill-inventory", { skill: "Terraform", level: "have" });
  });
});
