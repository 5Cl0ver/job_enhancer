/**
 * Smart boost helpers (spec 049 J): AI title chips, the second look's note,
 * answer drafts in Needs you and "Reword" in the résumé builder. Each one:
 * off = no call and nothing shown; on = a suggestion the person taps;
 * nothing from the AI = nothing shown. Invented people and jobs.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    patch: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));
vi.mock("@/components/common/PdfViewer", () => ({
  PdfViewer: ({ filename }: { filename: string }) => <div data-testid="pdf">{filename}</div>,
}));

import { AiNote } from "@/components/bots/AiNote";
import { TitleIdeas } from "@/components/bots/TitleIdeas";
import { AppNeeds } from "@/components/apply/AppNeeds";
import { ResumeBuilderSheet, RewordLine } from "@/components/jobs/ResumeBuilderSheet";
import { newTitles } from "@/hooks/useBoost";
import type { ApplyRun } from "@/lib/apply";
import type { BotSetup } from "@/lib/bots";
import type { BuildPick, BuildPreview } from "@/hooks/useResumeBuilder";

const boost = (on: boolean) => ({
  on,
  consented_at: on ? "2026-12-01T10:00:00Z" : null,
  caps_left: { titles: 5, look: 10, answer: 20, reword: 30 },
  available: true,
});

let routes: Record<string, unknown> = {};

function serve(on: boolean, posts: Record<string, unknown>) {
  get.mockImplementation((path: string) => Promise.resolve(path === "/v1/me/smart-boost" ? boost(on) : undefined));
  routes = posts;
  post.mockImplementation((path: string) => {
    const out = routes[path];
    if (out instanceof Error) return Promise.reject(out);
    return Promise.resolve(typeof out === "function" ? out() : out);
  });
}

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const posted = (path: string) => post.mock.calls.filter(([p]) => p === path);

beforeEach(() => {
  vi.clearAllMocks();
});

// --------------------------------------------------------------------------- //
// 1. Titles
// --------------------------------------------------------------------------- //
const SETUP: BotSetup = {
  titles: [
    { title: "Registered Nurse", why: "You were a Registered Nurse", occupation: "29-1141.00" },
    { title: "Charge Nurse", why: "Same work as your Registered Nurse", occupation: "29-1141.00" },
  ],
  place: { text: null, city: null, region: null, country: null },
  currency: null,
  resume: { id: "r1", filename: "dana.pdf", master: true },
  years: 6,
};
const AI_TITLES = {
  available: true,
  titles: [
    { title: "Case Manager", why: "Care plans and patient education" },
    { title: "charge nurse", why: "Already shown" },
  ],
};

describe("Titles I'd be good at: Suggested by AI", () => {
  it("off: no call and nothing extra", async () => {
    serve(false, { "/v1/boost/titles": AI_TITLES });
    wrap(<TitleIdeas setup={SETUP} chosen={[]} onToggle={vi.fn()} trackId="t1" />);
    expect(await screen.findByText("Charge Nurse")).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/me/smart-boost"));
    expect(posted("/v1/boost/titles")).toHaveLength(0);
    expect(screen.queryByText(/Suggested by AI/)).not.toBeInTheDocument();
  });

  it("on: new AI titles after the rule ones, tap to add", async () => {
    serve(true, { "/v1/boost/titles": AI_TITLES });
    const onToggle = vi.fn();
    wrap(<TitleIdeas setup={SETUP} chosen={[]} onToggle={onToggle} trackId="t1" />);
    const chip = await screen.findByRole("button", { name: /Case Manager/ });
    expect(screen.getByText(/Suggested by AI/)).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith("/v1/boost/titles", { resume_type_id: "t1" });
    // "charge nurse" is already a rule idea: shown once.
    expect(screen.getAllByText(/charge nurse/i)).toHaveLength(1);
    await userEvent.click(chip);
    expect(onToggle).toHaveBeenCalledWith("Case Manager");
  });

  it("nothing from the AI: nothing shown", async () => {
    serve(true, { "/v1/boost/titles": { available: false, titles: [] } });
    wrap(<TitleIdeas setup={SETUP} chosen={[]} onToggle={vi.fn()} />);
    await waitFor(() => expect(posted("/v1/boost/titles")).toHaveLength(1));
    expect(screen.queryByText(/Suggested by AI/)).not.toBeInTheDocument();
  });

  it("a failed call: nothing shown", async () => {
    serve(true, { "/v1/boost/titles": new Error("500") });
    wrap(<TitleIdeas setup={SETUP} chosen={[]} onToggle={vi.fn()} />);
    await waitFor(() => expect(posted("/v1/boost/titles")).toHaveLength(1));
    expect(screen.queryByText(/Suggested by AI/)).not.toBeInTheDocument();
  });

  it("newTitles drops repeats in any case", () => {
    expect(newTitles(AI_TITLES.titles, ["Charge Nurse"]).map((t) => t.title)).toEqual(["Case Manager"]);
  });
});

// --------------------------------------------------------------------------- //
// 2. Second look
// --------------------------------------------------------------------------- //
describe("Second look note", () => {
  it("shows the AI's note, labelled", () => {
    render(<AiNote note="Fits: Epic, telemetry. Asks for ACLS." />);
    expect(screen.getByTestId("ai-note")).toHaveTextContent("AI says: Fits: Epic, telemetry. Asks for ACLS.");
  });
  it("no note: nothing", () => {
    const { container } = render(<AiNote note={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

// --------------------------------------------------------------------------- //
// 3. Answer drafts
// --------------------------------------------------------------------------- //
const RUN = {
  id: "r1",
  status: "needs_you",
  help: { kind: "question", what: "1 box on Questions needs you.", at: "", done_at: null },
  needs: [{ step: "s-q", q: "Years of telemetry experience?", k: 1 }],
} as unknown as ApplyRun;
const DRAFT = { available: true, draft: "4 years", why: "Registered Nurse since 2019", reason: null, from_profile: false };

describe("Needs you: Suggested by AI", () => {
  it("off: no call and no suggestion", async () => {
    serve(false, { "/v1/boost/answer": DRAFT });
    wrap(<AppNeeds run={RUN} />);
    expect(await screen.findByText("Years of telemetry experience?")).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/me/smart-boost"));
    expect(posted("/v1/boost/answer")).toHaveLength(0);
    expect(screen.queryByText("Suggested by AI")).not.toBeInTheDocument();
  });

  it("on: Use it sends the fix, kept per Save for next time", async () => {
    serve(true, { "/v1/boost/answer": DRAFT, "/v1/apply/runs/r1/step-fixes": { ...RUN, status: "filling" } });
    wrap(<AppNeeds run={RUN} />);
    expect(await screen.findByText("4 years")).toBeInTheDocument();
    expect(screen.getByText("Suggested by AI")).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith("/v1/boost/answer", {
      question: "Years of telemetry experience?",
      choices: [],
      run_id: "r1",
    });
    await userEvent.click(screen.getByRole("switch", { name: "Save for next time" }));
    await userEvent.click(screen.getByRole("button", { name: "Use it" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/apply/runs/r1/step-fixes", {
        fixes: [{ step: "s-q", q: "Years of telemetry experience?", k: 1, to: "4 years", keep: false }],
      }),
    );
    expect(screen.queryByText("Suggested by AI")).not.toBeInTheDocument();
  });

  it("Edit puts it in the box; No hides it", async () => {
    serve(true, { "/v1/boost/answer": DRAFT });
    wrap(<AppNeeds run={RUN} />);
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(screen.getByRole("textbox", { name: "Years of telemetry experience?" })).toHaveValue("4 years");
    expect(screen.queryByText("Suggested by AI")).not.toBeInTheDocument();
    expect(posted("/v1/apply/runs/r1/step-fixes")).toHaveLength(0);
  });

  it("No: gone, nothing sent", async () => {
    serve(true, { "/v1/boost/answer": DRAFT });
    wrap(<AppNeeds run={RUN} />);
    await userEvent.click(await screen.findByRole("button", { name: "No" }));
    expect(screen.queryByText("4 years")).not.toBeInTheDocument();
    expect(posted("/v1/apply/runs/r1/step-fixes")).toHaveLength(0);
  });

  it("a private question (refused): nothing shown", async () => {
    serve(true, {
      "/v1/boost/answer": { available: false, draft: "", why: "", reason: "private", from_profile: false },
    });
    wrap(<AppNeeds run={RUN} />);
    await waitFor(() => expect(posted("/v1/boost/answer")).toHaveLength(1));
    expect(screen.queryByText("Suggested by AI")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use it" })).not.toBeInTheDocument();
  });

  it("the profile's own answer is labelled as the profile's", async () => {
    serve(true, {
      "/v1/boost/answer": { available: true, draft: "Yes", why: "From your profile.", reason: null, from_profile: true },
    });
    wrap(<AppNeeds run={RUN} />);
    expect(await screen.findByText("From your profile")).toBeInTheDocument();
    expect(screen.queryByText("Suggested by AI")).not.toBeInTheDocument();
  });
});

// --------------------------------------------------------------------------- //
// 4. Reword this bullet
// --------------------------------------------------------------------------- //
const BULLET: BuildPick = {
  hash: "b1",
  kind: "bullet",
  text: "Moved 300 accounts into Active Directory groups.",
  group: "g1",
  on: true,
  choosable: true,
  reason: "",
  skills: [],
  user_set: false,
};

describe("Reword this bullet", () => {
  const reword = () => ({ savedJobId: "sj1", accept: vi.fn(), undo: vi.fn() });

  it("Reword asks, Use it accepts for this résumé", async () => {
    serve(true, {
      "/v1/boost/reword": { available: true, text: "Migrated 300 accounts into Active Directory groups.", reason: null },
    });
    const r = reword();
    wrap(<RewordLine pick={BULLET} reword={r} busy={false} />);
    await userEvent.click(screen.getByRole("button", { name: "Reword" }));
    expect(post).toHaveBeenCalledWith("/v1/boost/reword", { job_id: "sj1", piece_id: "b1" });
    expect(await screen.findByText("Migrated 300 accounts into Active Directory groups.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Use it" }));
    expect(r.accept).toHaveBeenCalledWith("b1", "Migrated 300 accounts into Active Directory groups.");
  });

  it("nothing safe: Not available right now", async () => {
    serve(true, { "/v1/boost/reword": { available: false, text: "", reason: "unavailable" } });
    wrap(<RewordLine pick={BULLET} reword={reword()} busy={false} />);
    await userEvent.click(screen.getByRole("button", { name: "Reword" }));
    expect(await screen.findByText("Not available right now.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use it" })).not.toBeInTheDocument();
  });

  it("a reworded bullet can go back", async () => {
    serve(true, {});
    const r = reword();
    wrap(<RewordLine pick={{ ...BULLET, reworded: true }} reword={r} busy={false} />);
    expect(screen.getByText("Reworded for this job")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(r.undo).toHaveBeenCalledWith("b1");
  });

  const PREVIEW: BuildPreview = {
    markdown: "# Jordan Vale",
    pdf_base64: btoa("%PDF-1.4"),
    pages: 1,
    before: { score: 50, matched: [], missing: [] },
    after: { score: 50, matched: [], missing: [] },
    groups: [{ key: "g1", title: "Systems Administrator · Northwind Labs" }],
    picks: [BULLET],
    file_name: "Résumé.pdf",
    layout_problem: "",
    notes: [],
  };

  it("in the builder: off = no Reword at all", async () => {
    serve(false, { "/v1/saved-jobs/sj1/resume/build": PREVIEW });
    wrap(<ResumeBuilderSheet savedJobId="sj1" jobTitle="IT Support" open onClose={vi.fn()} />);
    expect(await screen.findByText(BULLET.text)).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/me/smart-boost"));
    expect(screen.queryByRole("button", { name: "Reword" })).not.toBeInTheDocument();
  });

  it("in the builder: an accepted rewording goes in the next build", async () => {
    const text = "Migrated 300 accounts into Active Directory groups.";
    serve(true, {
      "/v1/saved-jobs/sj1/resume/build": PREVIEW,
      "/v1/boost/reword": { available: true, text, reason: null },
    });
    wrap(<ResumeBuilderSheet savedJobId="sj1" jobTitle="IT Support" open onClose={vi.fn()} />);
    await userEvent.click(await screen.findByRole("button", { name: "Reword" }));
    await userEvent.click(await screen.findByRole("button", { name: "Use it" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/saved-jobs/sj1/resume/build", {
        on: {},
        order: [],
        reworded: { b1: text },
      }),
    );
  });
});
