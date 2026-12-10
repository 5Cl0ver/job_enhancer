/**
 * Titles and Smart boost you can find (spec 050 F): "Titles you'd be good
 * at" on Find and in Me → Résumés with a plain reason when there are none,
 * AI title chips even with no résumé titles, a Second look button, and draft
 * answers from the Ask bar and a job's page. Everything works with Smart
 * boost off; a private question is never drafted. Invented people and jobs.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const put = vi.fn();
const patch = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    put: (...a: unknown[]) => put(...a),
    patch: (...a: unknown[]) => patch(...a),
    delete: vi.fn(),
  },
  ApiError: class extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

import { toast } from "sonner";
import { AskBar } from "@/components/ask/AskBar";
import { JobDraftBox } from "@/components/answers/JobDraftBox";
import { SecondLookButton } from "@/components/bots/SecondLookButton";
import { TitleIdeas } from "@/components/bots/TitleIdeas";
import { TitlesCard } from "@/components/bots/TitlesCard";
import { chipParts, parse, type AskData } from "@/lib/ask";
import type { BotSetup } from "@/lib/bots";
import {
  aiTitleReason,
  isAppQuestion,
  lookIds,
  lookText,
  newBotLink,
  questionKey,
  savedFor,
  titleReason,
  titlesFromLink,
} from "@/lib/boostWords";

const boost = (on: boolean) => ({
  on,
  consented_at: on ? "2026-12-01T10:00:00Z" : null,
  caps_left: { titles: 5, look: 10, answer: 20, reword: 30 },
  available: true,
});

const SETUP: BotSetup = {
  titles: [
    {
      title: "Registered Nurse",
      why: "You were a Registered Nurse",
      occupation: "29-1141.00",
    },
    {
      title: "Charge Nurse",
      why: "Same work as your Registered Nurse",
      occupation: "29-1141.00",
    },
  ],
  place: { text: null, city: null, region: null, country: null },
  currency: null,
  resume: { id: "r1", filename: "dana.pdf", master: true },
  years: 6,
  reason: null,
};
const NO_TITLES: BotSetup = { ...SETUP, titles: [], reason: "no_titles" };
const ANSWERS = [
  {
    question_key: "why do you want to work here",
    question_text: "Why do you want to work here?",
    answer: "I like caring for people in my own town.",
  },
];

let on = false;
let gets: Record<string, unknown> = {};
let posts: Record<string, unknown> = {};

function serve(
  boostOn: boolean,
  g: Record<string, unknown> = {},
  p: Record<string, unknown> = {},
) {
  on = boostOn;
  gets = g;
  posts = p;
}

beforeEach(() => {
  vi.clearAllMocks();
  serve(false);
  get.mockImplementation((path: string) => {
    if (path === "/v1/me/smart-boost") return Promise.resolve(boost(on));
    const bare = path.split("?")[0];
    // Anything not served is an empty list (the Ask bar's jobs, bots…).
    return Promise.resolve(bare in gets ? gets[bare] : []);
  });
  post.mockImplementation((path: string) => {
    const out = posts[path];
    return out instanceof Error ? Promise.reject(out) : Promise.resolve(out);
  });
  put.mockResolvedValue([]);
  patch.mockResolvedValue({});
});

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

const posted = (path: string) => post.mock.calls.filter(([p]) => p === path);

// --------------------------------------------------------------------------- //
// The pure parts
// --------------------------------------------------------------------------- //
describe("boostWords", () => {
  it("says why there are no title ideas, with where to fix it", () => {
    expect(titleReason(null, true)).toBeNull();
    expect(titleReason("no_resume", false)?.link.label).toBe("Add résumé");
    const noTitles = titleReason("no_titles", true)!;
    expect(noTitles.text).toBe(
      "I couldn't read job titles from your main résumé — check Résumé pieces.",
    );
    expect(noTitles.link.to).toBe("/me/resumes/skills#pieces");
    expect(titleReason("no_ideas", true)?.link.to).toBe("/me/resumes/skills#skills");
  });

  it("only says why the AI has no titles when it's worth saying", () => {
    expect(aiTitleReason("nothing_read")).toMatch(/nothing to read/);
    expect(aiTitleReason("none_new")).toMatch(/no titles beyond/);
    expect(aiTitleReason("unavailable")).toBeNull();
    expect(aiTitleReason("off")).toBeNull();
  });

  it("a Second look asks about the top ones without a note, never long shots", () => {
    const items = [
      { id: "a", band: "best", ai_note: "Fits." },
      { id: "b", band: "best" },
      { id: "c", band: "long_shot" },
      { id: "d", band: "possible", ai_note: null },
    ];
    expect(lookIds(items)).toEqual(["b", "d"]);
    expect(
      lookIds(
        Array.from({ length: 15 }, (_, i) => ({ id: `${i}`, band: "best" })),
      ),
    ).toHaveLength(5);
    // The server never looks under its bar less 2: neither is it asked to.
    expect(
      lookIds([
        { id: "near", band: "possible", fit: 4, min_fit: 6 },
        { id: "far", band: "possible", fit: 3, min_fit: 6 },
      ]),
    ).toEqual(["near"]);
  });

  it("says what a Second look did", () => {
    expect(lookText({ available: true, noted: 3, reason: null })).toEqual({
      ok: true,
      text: 'Second look on 3 jobs. Open one to read "AI says".',
    });
    expect(
      lookText({ available: true, noted: 0, reason: "all_noted" }),
    ).toEqual({
      ok: true,
      text: "Nothing left to look at: the top results already have a second look.",
    });
    expect(lookText({ available: true, noted: 3, reason: "more" }).text).toBe(
      "Did 3 — press again for more.",
    );
    expect(
      lookText({ available: false, noted: 0, reason: "unavailable" }).ok,
    ).toBe(false);
    expect(
      lookText({ available: false, noted: 0, reason: "off" }).text,
    ).toMatch(/Smart boost/);
    expect(
      lookText({ available: true, noted: 2, reason: "unavailable" }).text,
    ).toMatch(/limit/);
  });

  it("makes the same question key as Job Catcher and the server", () => {
    expect(questionKey("Why do you want to work here? (required)")).toBe(
      "why do you want to work here",
    );
    expect(questionKey("  What's your GREATEST strength?! ")).toBe(
      "what s your greatest strength",
    );
  });

  it.each([
    "Why do you want to work here?",
    "why do you want to work here",
    "Tell me about yourself",
    "What's your greatest weakness",
    "Describe a time you handled a hard patient",
    "Are you comfortable working weekends?",
  ])("reads %j as an application question", (q) => {
    expect(isAppQuestion(q)).toBe(true);
  });

  it.each([
    "find nurse jobs",
    "hello",
    "make me a sandwich",
    "why?",
    // A question, but not one asked of you: never taken for one.
    "is the clinic hiring?",
    "can I see my bots?",
    "did you save my job?",
  ])("%j is not one", (q) => {
    expect(isAppQuestion(q)).toBe(false);
  });

  it("finds saved answers that fit the question", () => {
    const more = [
      ...ANSWERS,
      {
        question_key: "salary",
        question_text: "Desired salary",
        answer: "Open",
      },
      {
        question_key: "why do you want to work at our clinic",
        question_text: "Why do you want to work at our clinic?",
        answer: "Close to home.",
      },
    ];
    const got = savedFor("Why do you want to work here?", more).map(
      (a) => a.answer,
    );
    expect(got[0]).toBe("I like caring for people in my own town.");
    expect(got).not.toContain("Open");
    expect(savedFor("Tell me about yourself", more)).toEqual([]);
  });

  it("a new bot link carries the picked titles there and back", () => {
    const link = newBotLink(["Registered Nurse", "Case Manager"]);
    expect(link).toBe("/bots/new?titles=Registered%20Nurse%7CCase%20Manager");
    const value = new URLSearchParams(link.split("?")[1]).get("titles");
    expect(titlesFromLink(value)).toEqual(["Registered Nurse", "Case Manager"]);
    expect(titlesFromLink("a| A |b")).toEqual(["a", "b"]);
    expect(newBotLink([])).toBe("/bots/new");
  });
});

// --------------------------------------------------------------------------- //
// Titles you'd be good at
// --------------------------------------------------------------------------- //
describe("Titles you'd be good at", () => {
  it("no titles read: says why and links to Résumé pieces", async () => {
    wrap(<TitleIdeas setup={NO_TITLES} chosen={[]} onToggle={vi.fn()} />);
    const line = screen.getByTestId("titles-reason");
    expect(line).toHaveTextContent(
      "I couldn't read job titles from your main résumé — check Résumé pieces.",
    );
    expect(
      within(line).getByRole("link", { name: "Check Résumé pieces" }),
    ).toHaveAttribute("href", "/me/resumes/skills#pieces");
  });

  it("Smart boost on: AI chips show even with no résumé titles", async () => {
    serve(
      true,
      {},
      {
        "/v1/boost/titles": {
          available: true,
          titles: [{ title: "Case Manager", why: "Care plans" }],
        },
      },
    );
    const onToggle = vi.fn();
    wrap(<TitleIdeas setup={NO_TITLES} chosen={[]} onToggle={onToggle} />);
    await userEvent.click(
      await screen.findByRole("button", { name: /Case Manager/ }),
    );
    expect(onToggle).toHaveBeenCalledWith("Case Manager");
    expect(screen.getByText(/Suggested by AI/)).toBeInTheDocument();
  });

  it("Smart boost on with nothing to read: says so", async () => {
    serve(
      true,
      {},
      {
        "/v1/boost/titles": {
          available: false,
          titles: [],
          reason: "nothing_read",
        },
      },
    );
    wrap(<TitleIdeas setup={NO_TITLES} chosen={[]} onToggle={vi.fn()} />);
    expect(await screen.findByTestId("ai-titles-reason")).toHaveTextContent(
      /nothing to read/,
    );
  });

  it("Smart boost off: no AI call, the résumé's ideas still work", async () => {
    serve(
      false,
      {},
      {
        "/v1/boost/titles": {
          available: true,
          titles: [{ title: "Case Manager", why: "" }],
        },
      },
    );
    wrap(<TitleIdeas setup={SETUP} chosen={[]} onToggle={vi.fn()} />);
    expect(
      screen.getByRole("button", { name: /Charge Nurse/ }),
    ).toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/me/smart-boost"));
    expect(posted("/v1/boost/titles")).toHaveLength(0);
  });

  it("the card (Find, Me → Résumés): pick titles, make a bot or add them to one", async () => {
    serve(false, {
      "/v1/bots/title-suggestions": SETUP,
      "/v1/bots": [
        { id: "b1", name: "Night shifts", resume_track_id: "t1", titles: [] },
      ],
      "/v1/scout/tracks": [
        { id: "t1", name: "Nursing", target_titles: ["Staff Nurse"] },
      ],
    });
    const user = userEvent.setup();
    wrap(<TitlesCard />);
    const card = await screen.findByRole("region", {
      name: "Titles you'd be good at",
    });
    // Nothing picked: no bot buttons yet (Find's header has New bot).
    await within(card).findByRole("button", { name: /Charge Nurse/ });
    expect(
      within(card).queryByRole("link", { name: /Make a bot/ }),
    ).not.toBeInTheDocument();
    await user.click(
      within(card).getByRole("button", { name: /Charge Nurse/ }),
    );
    expect(
      within(card).getByRole("link", { name: /Make a bot with these \(1\)/ }),
    ).toHaveAttribute("href", newBotLink(["Charge Nurse"]));
    await user.selectOptions(
      await within(card).findByLabelText("Add to which bot"),
      "b1",
    );
    await user.click(within(card).getByRole("button", { name: "Add" }));
    // A bot with no titles of its own keeps its résumé type's.
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/v1/bots/b1", {
        titles: ["Staff Nurse", "Charge Nurse"],
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("Added to Night shifts");
  });

  it("the card with no résumé says where to add one", async () => {
    serve(false, {
      "/v1/bots/title-suggestions": {
        ...SETUP,
        titles: [],
        resume: null,
        reason: "no_resume",
      },
    });
    wrap(<TitlesCard />);
    expect(
      await screen.findByRole("link", { name: "Add résumé" }),
    ).toHaveAttribute("href", "/me/resumes");
    expect(
      screen.queryByRole("link", { name: /Make a bot/ }),
    ).not.toBeInTheDocument();
  });

  it("on the résumé page itself, no résumé: no card (no link to the same page)", async () => {
    serve(false, {
      "/v1/bots/title-suggestions": {
        ...SETUP,
        titles: [],
        resume: null,
        reason: "no_resume",
      },
    });
    wrap(<TitlesCard hideWithoutResume />);
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith("/v1/bots/title-suggestions"),
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(
      screen.queryByRole("region", { name: "Titles you'd be good at" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add résumé" })).toBeNull();
  });
});

// --------------------------------------------------------------------------- //
// Second look
// --------------------------------------------------------------------------- //
describe("Second look", () => {
  it("Smart boost off: no button", async () => {
    serve(false);
    wrap(<SecondLookButton ids={["f1"]} />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/me/smart-boost"));
    expect(
      screen.queryByRole("button", { name: /Second look/ }),
    ).not.toBeInTheDocument();
  });

  it("on: one press asks about the ones on screen and says what it did", async () => {
    serve(
      true,
      {},
      { "/v1/boost/look": { available: true, noted: 2, reason: null } },
    );
    wrap(<SecondLookButton ids={["f1", "f2"]} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Second look (2)" }),
    );
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/boost/look", {
        finding_ids: ["f1", "f2"],
      }),
    );
    expect(toast.success).toHaveBeenCalledWith(
      'Second look on 2 jobs. Open one to read "AI says".',
    );
  });

  it("a cap or a failure says so plainly", async () => {
    serve(
      true,
      {},
      {
        "/v1/boost/look": { available: false, noted: 0, reason: "unavailable" },
      },
    );
    wrap(<SecondLookButton ids={["f1"]} />);
    await userEvent.click(
      await screen.findByRole("button", { name: /Second look/ }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringMatching(/No second look right now/),
      ),
    );
  });

  it("nothing to look at: no button", async () => {
    serve(true);
    wrap(<SecondLookButton ids={[]} />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/me/smart-boost"));
    expect(
      screen.queryByRole("button", { name: /Second look/ }),
    ).not.toBeInTheDocument();
  });
});

// --------------------------------------------------------------------------- //
// Draft answers: the Ask bar and a job's page
// --------------------------------------------------------------------------- //
const DATA: AskData = {
  jobs: [
    {
      savedJobId: "s1",
      listingId: "l1",
      title: "Charge Nurse",
      company: "Maple Clinic",
      applied: false,
      canApply: true,
    },
  ],
  bots: [{ id: "b1", name: "Night shifts", working: false, runId: null }],
  tracks: ["Nursing"],
  places: ["Springfield, IL"],
  currentListingId: null,
};

describe("Ask bar: application questions", () => {
  it.each([
    "Why do you want to work here?",
    "Tell me about yourself",
    "What's your greatest strength?",
    "draft an answer to why nursing?",
  ])("%j drafts an answer (not 'Not sure what you mean')", (text) => {
    const got = parse(text, DATA);
    expect(got.message).toBeUndefined();
    expect(got.command?.kind).toBe("draft_answer");
  });

  it("anything else: Not sure, with Draft an answer to this as one choice", () => {
    const got = parse("is the clinic hiring?", DATA);
    expect(got.command).toBeUndefined();
    expect(got.message).toMatch(/Not sure what you mean/);
    const last = got.choices[got.choices.length - 1];
    expect(last).toEqual({
      kind: "draft_answer",
      question: "is the clinic hiring?",
    });
    expect(chipParts(last).main).toBe("Draft an answer to this");
  });

  it("commands still win over the question rule", () => {
    expect(parse("what needs me?", DATA).command?.kind).toBe("needs_me");
    expect(parse("how did my bots do?", DATA).command?.kind).toBe(
      "bots_report",
    );
  });

  it("on a job's page the draft is for that job", () => {
    const got = parse("Why do you want to work here?", {
      ...DATA,
      currentListingId: "l1",
    });
    expect(got.command).toEqual({
      kind: "draft_answer",
      question: "Why do you want to work here?",
      jobId: "s1",
    });
  });

  async function ask(text: string) {
    const user = userEvent.setup();
    wrap(<AskBar />);
    const box = screen.getByRole("combobox", { name: "Ask" });
    await user.type(box, `${text}{Enter}`);
    return { user, preview: await screen.findByLabelText("What will happen") };
  }

  it("Smart boost off: says where to turn it on and shows the saved answer", async () => {
    serve(
      false,
      { "/v1/users/me/custom-answers": ANSWERS },
      { "/v1/boost/answer": { available: true, draft: "x" } },
    );
    const { preview } = await ask("Why do you want to work here?");
    expect(within(preview).getByTestId("boost-off")).toHaveTextContent(
      "Turn on Smart boost in Me to draft answers.",
    );
    expect(
      within(preview).getByRole("link", { name: "Open Smart boost" }),
    ).toHaveAttribute("href", "/me/boost#boost");
    expect(
      await within(preview).findByText(
        "I like caring for people in my own town.",
      ),
    ).toBeInTheDocument();
    expect(posted("/v1/boost/answer")).toHaveLength(0);
  });

  it("Smart boost on: a draft to change, Copy, or Save as answer (on your press)", async () => {
    serve(
      true,
      { "/v1/users/me/custom-answers": [] },
      {
        "/v1/boost/answer": {
          available: true,
          draft: "I want to grow in patient care.",
          why: "Six years nursing",
          reason: null,
          from_profile: false,
        },
      },
    );
    const { user, preview } = await ask(
      "What makes you a good fit for this team?",
    );
    // The preview alone never asks the AI: only a press on Draft does.
    const press = await within(preview).findByRole("button", {
      name: "Draft",
    });
    expect(posted("/v1/boost/answer")).toHaveLength(0);
    await user.click(press);
    const draft = await within(preview).findByRole("textbox", {
      name: "Draft",
    });
    expect(draft).toHaveValue("I want to grow in patient care.");
    expect(post).toHaveBeenCalledWith("/v1/boost/answer", {
      question: "What makes you a good fit for this team?",
      choices: [],
    });
    expect(put).not.toHaveBeenCalled();
    await user.clear(draft);
    await user.type(draft, "I love team nursing.");
    await user.click(
      within(preview).getByRole("button", { name: "Save as answer" }),
    );
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith("/v1/users/me/custom-answers", {
        answers: [
          {
            question_key: "what makes you a good fit for this team",
            question_text: "What makes you a good fit for this team?",
            answer: "I love team nursing.",
          },
        ],
      }),
    );
    expect(
      await within(preview).findByRole("button", { name: "Saved" }),
    ).toBeDisabled();
  });

  it.each([
    "Are you legally authorized to work in the US?",
    "What are your salary expectations?",
  ])("never drafts %j itself", async (q) => {
    serve(
      true,
      { "/v1/users/me/custom-answers": [] },
      {
        "/v1/boost/answer": {
          available: false,
          draft: "",
          why: "",
          reason: "private",
          from_profile: false,
        },
      },
    );
    const { user, preview } = await ask(q);
    await user.click(
      await within(preview).findByRole("button", { name: "Draft" }),
    );
    expect(await within(preview).findByTestId("no-draft")).toHaveTextContent(
      /yours to answer/,
    );
    expect(
      within(preview).queryByRole("textbox", { name: "Draft" }),
    ).not.toBeInTheDocument();
    expect(
      within(preview).queryByRole("button", { name: "Save as answer" }),
    ).not.toBeInTheDocument();
  });
});

describe("Draft an answer on a job's page", () => {
  it("asks only on Draft, for this job", async () => {
    serve(
      true,
      { "/v1/users/me/custom-answers": [] },
      {
        "/v1/boost/answer": {
          available: true,
          draft: "The clinic serves my town.",
          why: "",
          reason: null,
          from_profile: false,
        },
      },
    );
    const user = userEvent.setup();
    wrap(<JobDraftBox savedJobId="s1" />);
    await user.type(
      screen.getByRole("textbox", { name: "Application question" }),
      "Why this clinic?",
    );
    expect(posted("/v1/boost/answer")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Draft" }));
    expect(await screen.findByRole("textbox", { name: "Draft" })).toHaveValue(
      "The clinic serves my town.",
    );
    expect(post).toHaveBeenCalledWith("/v1/boost/answer", {
      question: "Why this clinic?",
      choices: [],
      job_id: "s1",
    });
  });
});
