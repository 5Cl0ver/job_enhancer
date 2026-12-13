/**
 * The Ask bar, "Waiting for your OK" and the daily check-in (spec 048 B):
 * keys, previews, Confirm before changes, confirm / decline / timed out,
 * and each card's states. Invented jobs and bots; the API is mocked.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    patch: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { AskBar } from "@/components/ask/AskBar";
import { TodayCard } from "@/components/today/TodayCard";
import { PhoneAskTab } from "@/components/ask/PhoneAsk";
import { ConfirmTray } from "@/components/ask/ConfirmTray";
import { TalkToYourAICard } from "@/components/settings/TalkToYourAICard";
import { ApiError } from "@/lib/api";

const SAVED = [
  {
    id: "s1",
    job_listing_id: "l1",
    pipeline_stage_id: null,
    origin: "manual",
    applied_at: null,
    emailed_at: null,
    is_archived: false,
    last_stage_change: "2026-11-29T10:00:00Z",
    job_listing: {
      id: "l1",
      title: "Help Desk Analyst",
      company: "Acme Widgets",
      apply_url: "https://jobs.example.com/acme/1",
      location: "Springfield, IL",
    },
  },
];
const BOTS = [
  {
    id: "b1",
    name: "Morning IT",
    status: "idle",
    place: { text: "Springfield, IL" },
    last_run: null,
  },
];

let saved: unknown[] = SAVED;
let pending: unknown[] = [];
let needs: { count: number; items: unknown[] } = { count: 0, items: [] };
let today: unknown = { headline: "Quiet day", counts: { new: 0, great: 0, filtered: 0 }, needs_you: [], top: [] };

function route(path: string): unknown {
  if (path.startsWith("/v1/saved-jobs")) return saved;
  if (path === "/v1/bots") return BOTS;
  if (path === "/v1/scout/tracks") return [{ id: "t1", name: "IT Support" }];
  if (path === "/v1/actions/pending") return pending;
  if (path === "/v1/actions/needs-you") return needs;
  if (path === "/v1/notify/today") return today;
  if (path.startsWith("/v1/pipeline-stages")) return [];
  if (path.startsWith("/v1/apply/runs")) return [];
  if (path.startsWith("/v1/jobs/l1/match"))
    return { has_resume: true, has_description: true, score: 72, matched: ["Windows"], missing: ["Jira"] };
  return null;
}

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname + loc.search}</p>;
}

function renderWith(ui: React.ReactNode, path = "/jobs") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                {ui}
                <Where />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const soon = () => new Date(Date.now() + 20 * 60_000).toISOString();

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  get.mockImplementation((p: string) => Promise.resolve(route(p)));
  pending = [];
  saved = SAVED;
  needs = { count: 0, items: [] };
  today = { headline: "Quiet day", counts: { new: 0, great: 0, filtered: 0 }, needs_you: [], top: [] };
});

describe("Ask bar", () => {
  it("/ focuses it; typing shows chips; ↓ Enter picks one and shows its preview", async () => {
    const user = userEvent.setup();
    renderWith(<AskBar slashKey />);
    const box = screen.getByRole("combobox", { name: "Ask" });
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/bots"));
    await user.keyboard("/");
    expect(box).toHaveFocus();
    await user.type(box, "run m");
    const list = await screen.findByRole("listbox", { name: "Commands" });
    expect(within(list).getAllByRole("option")[0]).toHaveTextContent("run my Morning IT");
    await user.keyboard("{ArrowDown}");
    expect(within(list).getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Enter}");
    expect(box).toHaveValue("run my Morning IT");
    expect(screen.getByLabelText("What will happen")).toHaveTextContent("Run Morning IT now");
    // A change: Enter alone doesn't run it.
    await user.keyboard("{Enter}");
    expect(post).not.toHaveBeenCalled();
    // Esc steps back to the chips, then clears, then closes.
    await user.keyboard("{Escape}");
    expect(screen.queryByLabelText("What will happen")).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(box).toHaveValue("");
  });

  it("the box points at the picked chip, and at no list while a preview shows", async () => {
    const user = userEvent.setup();
    renderWith(<AskBar />);
    const box = screen.getByRole("combobox", { name: "Ask" });
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/bots"));
    await user.type(box, "run m");
    const list = await screen.findByRole("listbox");
    expect(box).toHaveAttribute("aria-controls", list.id);
    expect(box).not.toHaveAttribute("aria-activedescendant");
    await user.keyboard("{ArrowDown}");
    const first = within(list).getAllByRole("option")[0];
    expect(first.id).toBeTruthy();
    expect(box).toHaveAttribute("aria-activedescendant", first.id);
    await user.keyboard("{Enter}");
    expect(screen.getByLabelText("What will happen")).toBeInTheDocument();
    expect(box).not.toHaveAttribute("aria-controls");
    expect(box).not.toHaveAttribute("aria-activedescendant");
    expect(box).toHaveAttribute("aria-expanded", "false");
  });

  it("phone sheet: Esc steps back (preview, then text) before closing", async () => {
    const user = userEvent.setup();
    renderWith(<PhoneAskTab tabClass="" pillClass="" />);
    await user.click(screen.getByRole("button", { name: "Ask" }));
    const sheet = await screen.findByRole("dialog");
    const box = within(sheet).getByRole("combobox", { name: "Ask" });
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/bots"));
    await user.type(box, "run my morning it{Enter}");
    expect(within(sheet).getByLabelText("What will happen")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(within(sheet).queryByLabelText("What will happen")).not.toBeInTheDocument();
    expect(box).toHaveValue("run my Morning IT");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(box).toHaveValue("");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("run my bot: Confirm runs it through the bots' own route and opens the run", async () => {
    post.mockResolvedValue({ id: "run-7" });
    const user = userEvent.setup();
    renderWith(<AskBar />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/bots"));
    await user.type(screen.getByRole("combobox"), "run my morning it{Enter}");
    await user.click(await screen.findByRole("button", { name: /Confirm: run it/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/bots/b1/runs", {}));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/bots/runs/run-7"));
  });

  it("Cancel does nothing", async () => {
    const user = userEvent.setup();
    renderWith(<AskBar />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/saved-jobs/?"));
    await user.type(screen.getByRole("combobox"), "apply to acme{Enter}");
    expect(await screen.findByLabelText("What will happen")).toHaveTextContent(
      "Start Apply for me on Help Desk Analyst at Acme Widgets",
    );
    await user.click(screen.getByRole("button", { name: /Cancel/ }));
    expect(post).not.toHaveBeenCalled();
  });

  it("apply: Confirm starts Apply for me and opens it", async () => {
    post.mockResolvedValue({ id: "apply-3" });
    const user = userEvent.setup();
    renderWith(<AskBar />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/saved-jobs/?"));
    await user.type(screen.getByRole("combobox"), "apply to acme{Enter}");
    await user.click(await screen.findByRole("button", { name: /Confirm: start/ }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/apply/runs/app", { saved_job_id: "s1" }),
    );
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/apply/apply-3"));
  });

  it("a screen-only command: Enter on its preview opens it pre-filled", async () => {
    const user = userEvent.setup();
    renderWith(<AskBar />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/saved-jobs/?"));
    await user.type(screen.getByRole("combobox"), "build my résumé for acme{Enter}");
    expect(await screen.findByLabelText("What will happen")).toHaveTextContent("Nothing is saved until you approve it");
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("where")).toHaveTextContent("/jobs/l1?build=resume");
  });

  it("match answers right in the bar", async () => {
    const user = userEvent.setup();
    renderWith(<AskBar />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/saved-jobs/?"));
    await user.type(screen.getByRole("combobox"), "match acme{Enter}");
    expect(await screen.findByText("72%")).toBeInTheDocument();
    expect(screen.getByText(/Missing: Jira/)).toBeInTheDocument();
  });

  it("what needs me? lists it with one tap each", async () => {
    needs = {
      count: 1,
      items: [{ kind: "apply", title: "Your application: Help Desk Analyst at Acme Widgets", detail: "Check your files.", run_id: "r1" }],
    };
    const user = userEvent.setup();
    renderWith(<AskBar />);
    await user.type(screen.getByRole("combobox"), "what needs me?{Enter}");
    const link = await screen.findByRole("link", { name: /Continue/ });
    expect(link).toHaveAttribute("href", "/apply/r1");
  });

  it("Which one? chips keep what tells twin jobs apart in view", async () => {
    const twin = (id: string, location: string) => ({
      ...SAVED[0],
      id: `s${id}`,
      job_listing_id: `l${id}`,
      job_listing: {
        ...SAVED[0].job_listing,
        id: `l${id}`,
        title: "Desktop Support Technician I",
        company: "Brightwater Health",
        location,
      },
    });
    saved = [twin("7", "Lakeview, OR"), twin("8", "Fernhill, OR")];
    const user = userEvent.setup();
    renderWith(<AskBar />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/saved-jobs/?"));
    await user.type(screen.getByRole("combobox"), "apply to desktop support technician i{Enter}");
    expect(await screen.findByText("Which one?")).toBeInTheDocument();
    const chips = within(screen.getByRole("listbox")).getAllByRole("button");
    expect(chips).toHaveLength(2);
    // The full words for screen readers and on hover...
    expect(chips[0]).toHaveAccessibleName(/^apply to Desktop Support Technician I at Brightwater Health \(/);
    expect(chips[0]).toHaveAttribute("title", chips[0].getAttribute("aria-label"));
    // ...and the telling part in its own span that gives way last.
    const details = screen.getAllByTestId("chip-detail");
    const words = details.map((d) => d.textContent ?? "");
    expect(new Set(words).size).toBe(2);
    expect(words.join(" ")).toMatch(/Lakeview, OR/);
    expect(words.join(" ")).toMatch(/Fernhill, OR/);
    for (const d of details) expect(d).toHaveClass("shrink-[0.01]");
    for (const c of chips) expect(c).toHaveClass("max-w-full", "min-w-0");
  });

  it("Enter right after the last key keeps that key (nothing dropped)", async () => {
    const job = SAVED[0];
    saved = [
      { ...job, job_listing: { ...job.job_listing, title: "Desktop Support Technician I" } },
      {
        ...job,
        id: "s2",
        job_listing_id: "l2",
        job_listing: { ...job.job_listing, id: "l2", title: "Desktop Support Technician II" },
      },
    ];
    renderWith(<AskBar />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/saved-jobs/?"));
    const box = screen.getByRole("combobox") as HTMLInputElement;
    // Typed fast: the last key lands in the box and Enter comes at once.
    act(() => {
      fireEvent.change(box, { target: { value: "match desktop support technician ii" } });
      fireEvent.keyDown(box, { key: "Enter" });
    });
    expect(await screen.findByLabelText("What will happen")).toHaveTextContent("Desktop Support Technician II");
    expect(box.value).toBe("match Desktop Support Technician II at Acme Widgets");
  });

  it("phone sheet: the answer card and box fit a 393px screen", async () => {
    needs = {
      count: 1,
      items: [
        {
          kind: "results",
          title: "Your bot found 12 jobs to look at for IT Support Specialist near Lakeview",
          detail: "Indeed and ZipRecruiter, with Desktop Support Technician I at Brightwater Health",
        },
      ],
    };
    const user = userEvent.setup();
    renderWith(<PhoneAskTab tabClass="" pillClass="" />);
    await user.click(screen.getByRole("button", { name: "Ask" }));
    await user.type(screen.getByRole("combobox"), "what needs me?{Enter}");
    const look = await screen.findByRole("link", { name: /Look/ });
    const row = look.closest("li")!;
    // The row wraps (the button drops under the words); the words wrap.
    expect(row).toHaveClass("flex-wrap", "min-w-0");
    const title = within(row).getByText(/Your bot found 12 jobs/);
    expect(title).toHaveClass("break-words");
    expect(title).not.toHaveClass("truncate");
    expect(screen.getByLabelText("What will happen")).toHaveClass("min-w-0");
    expect(screen.getByRole("combobox")).toHaveClass("min-w-0", "w-full");
    // The sheet's scroll area: one column that may shrink to the screen.
    expect(screen.getByRole("dialog").innerHTML).toContain("max-md:grid-cols-[minmax(0,1fr)]");
  });

  it("unknown words say Try: with commands", async () => {
    const user = userEvent.setup();
    renderWith(<AskBar />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/bots"));
    await user.type(screen.getByRole("combobox"), "bake a cake{Enter}");
    expect(await screen.findByText(/Try:/)).toBeInTheDocument();
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
  });
});

describe("Waiting for your OK", () => {
  const CARD = {
    confirm_id: "c1",
    action: "mark_applied",
    summary: "Mark Help Desk Analyst at Acme Widgets as applied",
    status: "pending",
    created_at: "2026-11-30T10:00:00Z",
    confirmed_at: null,
    via: null,
  };

  it("nothing waiting", async () => {
    renderWith(<ConfirmTray />);
    expect(await screen.findByText("Nothing is waiting for your OK.")).toBeInTheDocument();
  });

  it("Confirm sends the user's OK with where it came from", async () => {
    pending = [{ ...CARD, expires_at: soon() }];
    post.mockResolvedValue({ ...CARD, status: "done" });
    const user = userEvent.setup();
    renderWith(<ConfirmTray />);
    expect(await screen.findByText("Mark Help Desk Analyst at Acme Widgets as applied?")).toBeInTheDocument();
    expect(screen.getByText(/min left/)).toBeInTheDocument();
    pending = [];
    await user.click(screen.getByRole("button", { name: /Confirm/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/actions/confirm/c1", { via: "app" }));
    await waitFor(() => expect(screen.queryByText(/Acme Widgets as applied/)).not.toBeInTheDocument());
  });

  it("Decline", async () => {
    pending = [{ ...CARD, expires_at: soon() }];
    post.mockResolvedValue({ ...CARD, status: "declined" });
    const user = userEvent.setup();
    renderWith(<ConfirmTray />);
    await user.click(await screen.findByRole("button", { name: /Decline/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/actions/decline/c1", { via: "app" }));
  });

  it("one that waited too long goes grey, with no Confirm", async () => {
    pending = [{ ...CARD, expires_at: soon() }];
    post.mockRejectedValue(new ApiError(410, "That waited too long. Ask for it again."));
    const user = userEvent.setup();
    renderWith(<ConfirmTray />);
    await user.click(await screen.findByRole("button", { name: /Confirm/ }));
    expect(await screen.findByText(/Timed out/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Confirm/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByText(/Timed out/)).not.toBeInTheDocument();
  });

  it("an already-past card shows greyed", async () => {
    pending = [{ ...CARD, expires_at: new Date(Date.now() - 1000).toISOString() }];
    renderWith(<ConfirmTray />);
    expect(await screen.findByLabelText(/^Timed out:/)).toBeInTheDocument();
  });

  it("the Settings help card explains it", async () => {
    renderWith(<TalkToYourAICard />);
    expect(screen.getByText("Talk to your AI")).toBeInTheDocument();
    expect(screen.getByText(/waits for your OK/)).toBeInTheDocument();
  });
});

describe("daily check-in (the one Today, spec 049)", () => {
  it("hidden when all is quiet", async () => {
    const { container } = renderWith(<TodayCard />);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/actions/needs-you"));
    await act(async () => {});
    expect(container.querySelector("[aria-label='Today']")).toBeNull();
  });

  it("new finds with Save, what needs you, and the OK tray", async () => {
    today = {
      headline: "2 new, 1 great",
      counts: { new: 2, great: 1, filtered: 0 },
      needs_you: [],
      top: [{ id: "f1", title: "Desktop Support", company: "Globex Example", fit: 88, band: "great", source: "feeds", why: [] }],
    };
    needs = {
      count: 2,
      items: [
        { kind: "site_check", title: "indeed needs you", detail: "A check is showing", site: "indeed" },
        { kind: "confirm", title: "Mark X as applied", detail: "Waiting for your OK.", confirm_id: "c9" },
      ],
    };
    pending = [
      {
        confirm_id: "c9",
        action: "mark_applied",
        summary: "Mark Help Desk Analyst at Acme Widgets as applied",
        status: "pending",
        created_at: "2026-11-30T10:00:00Z",
        expires_at: soon(),
        confirmed_at: null,
        via: null,
      },
    ];
    post.mockResolvedValue({});
    const user = userEvent.setup();
    renderWith(<TodayCard />);
    const card = await screen.findByRole("region", { name: "Today" });
    expect(within(card).getByText("Desktop Support")).toBeInTheDocument();
    expect(await within(card).findByText("indeed needs you")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /Open Find/ })).toHaveAttribute("href", "/find/bots");
    expect(await within(card).findByText(/Acme Widgets as applied\?/)).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Save Desktop Support" }));
    await waitFor(() => expect(within(card).getByText("Saved")).toBeInTheDocument());
  });
});
