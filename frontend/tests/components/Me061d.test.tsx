/**
 * Spec 061 PR D: Me like phone settings, short pages, one way to save, and a
 * cover letter on day one. Invented people, places and companies only.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, RouterProvider, Routes, createMemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
const put = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    patch: (...a: unknown[]) => patch(...a),
    put: (...a: unknown[]) => put(...a),
    delete: vi.fn(),
    getBlob: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
  AI_WRITING_TIMEOUT_MS: 90_000,
  withDeadline: (work: (s: AbortSignal) => Promise<unknown>) => work(new AbortController().signal),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut: vi.fn() } }) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import MePage from "@/routes/MePage";
import ResumesPage from "@/routes/ResumesPage";
import { MeProfilePage, MeWantsPage } from "@/routes/MeSectionPage";
import { LetterStartCard } from "@/components/settings/LetterStartCard";

const TODAY = new Date();
const at = (h: number, m: number) => {
  const d = new Date(TODAY);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};

const LOOKING_FOR = {
  min_pay: { amount: 25, currency: "USD", period: "hour" },
  search_place: { text: "Maplecrest, TX", country: "US" },
  search_radius: 25,
  search_radius_unit: "mi",
  remote_rule: "any",
  avoid_words: [],
  skip_companies: [],
  address_place: null,
  place: { text: "Maplecrest, TX", country: "US" },
  pay_words: "$25+/hr",
  where_words: "Maplecrest, TX",
  skills: [],
};

const ROUTES: Record<string, unknown> = {
  "/v1/users/me": { id: "u1", email: "wren@example.com", name: "Wren Calloway", role: "user", follow_up_days: 7 },
  "/v1/users/me/application-profile": {
    first_name: "Wren",
    last_name: "Calloway",
    phone: null,
    city: "Maplecrest",
    state: "TX",
    linkedin_url: null,
    github_url: null,
    authorized_to_work: true,
    requires_sponsorship: false,
    willing_to_relocate: null,
    desired_salary: null,
    languages: [],
    sensitive_answers: {},
  },
  "/v1/users/me/looking-for": LOOKING_FOR,
  "/v1/users/me/custom-answers": [
    { question_key: "a", answer: "Yes" },
    { question_key: "b", answer: "Evenings" },
  ],
  "/v1/ai/resumes": [
    { id: "r1", filename: "Main.pdf", is_active: true, is_master: true },
    { id: "r2", filename: "Retail.pdf", is_active: false },
    { id: "r3", filename: "Warehouse.pdf", is_active: false },
  ],
  "/v1/ai/cover-letters": [{ id: "c1" }, { id: "c2" }, { id: "c3" }],
  "/v1/extension/installs": [{ version: "0.65.0", browser: "Chrome", last_seen_at: at(8, 0) }],
  "/v1/email/account": {
    id: "e1",
    email_address: "wren@yahoo.example",
    provider: "yahoo",
    status: "connected",
    last_scan_at: at(9, 14),
  },
  "/v1/me/smart-boost": { on: false, consented_at: null, caps_left: {}, available: true },
  "/v1/onboarding": { welcome: { step: 5, done: true }, checklist_hidden: false, items: [], required_done: 0, required_total: 0 },
};

beforeEach(() => {
  for (const f of [get, post, patch, put]) f.mockReset();
  get.mockImplementation((path: string) => Promise.resolve(path in ROUTES ? ROUTES[path] : []));
});

function Where() {
  const { pathname, search, hash } = useLocation();
  return <p data-testid="where">{`${pathname}${search}${hash}`}</p>;
}

function wrap(ui: React.ReactNode, path = "/") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

// ---------------------------------------------------------------- Me

describe("Me like phone settings (US6)", () => {
  it("shows who you are and what each row is set to now", async () => {
    wrap(<MePage />, "/me");
    expect(await screen.findByRole("heading", { level: 1, name: "Wren Calloway" })).toBeInTheDocument();
    expect(await screen.findByText(/Profile \d+% done/)).toBeInTheDocument();
    const link = (name: RegExp) => screen.getByRole("link", { name });
    await waitFor(() => expect(link(/^Profile/)).toHaveTextContent("Maplecrest, TX"));
    await waitFor(() => expect(link(/^What I want/)).toHaveTextContent("Maplecrest, TX · $25+/hr"));
    await waitFor(() => expect(link(/^My answers/)).toHaveTextContent("2 kept"));
    await waitFor(() => expect(link(/^Résumés/)).toHaveTextContent("Main + 2"));
    await waitFor(() => expect(link(/^Cover letters/)).toHaveTextContent("3"));
    await waitFor(() => expect(link(/^Job Catcher/)).toHaveTextContent("On · 0.65.0"));
    await waitFor(() => expect(link(/^Email/)).toHaveTextContent(/Yahoo · checked 9:14/));
  });

  it("Smart boost on: the switch in Me turns it off, and turns back when it can't save", async () => {
    get.mockImplementation((path: string) =>
      Promise.resolve(
        path === "/v1/me/smart-boost"
          ? { on: true, consented_at: "2026-12-01T10:00:00Z", caps_left: {}, available: true }
          : path in ROUTES
            ? ROUTES[path]
            : [],
      ),
    );
    patch.mockRejectedValueOnce(new Error("down"));
    wrap(<MePage />, "/me");
    const sw = await screen.findByRole("switch", { name: "Turn off Smart boost" });
    await userEvent.click(sw);
    expect(patch).toHaveBeenCalledWith("/v1/me/smart-boost", { on: false });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save");
    expect(sw).toHaveAttribute("aria-checked", "true");
  });

  it.each([
    ["phone", "/me/profile#contact"],
    ["follow", "/me/account#follow-up"],
    ["dark", "/me/account#appearance"],
    ["sponsorship", "/me/answers#screening"],
  ])("Find a setting: %s jumps to %s", async (word, to) => {
    wrap(
      <Routes>
        <Route path="/me" element={<MePage />} />
        <Route path="*" element={<Where />} />
      </Routes>,
      "/me",
    );
    const box = screen.getByRole("searchbox", { name: "Find a setting" });
    await userEvent.type(box, word);
    const found = screen.getByRole("navigation", { name: "Settings found" });
    expect(within(found).getAllByRole("link")[0]).toHaveAttribute("href", to);
    await userEvent.type(box, "{Enter}");
    expect(screen.getByTestId("where")).toHaveTextContent(to);
  });

  it("Find a setting says so when nothing matches", async () => {
    wrap(<MePage />, "/me");
    await userEvent.type(screen.getByRole("searchbox", { name: "Find a setting" }), "zzzz");
    expect(screen.getByText("No setting called that. Try another word.")).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- Old links

describe("old links still land on the right short page (FR-011)", () => {
  it.each([
    ["/me/profile#answers", "/me/answers#answers"],
    ["/me/profile#looking-for", "/me/wants#looking-for"],
    ["/me/profile?q=shift", "/me/answers?q=shift#answers"],
    ["/me/resumes#types", "/me/resumes/skills#types"],
    ["/me/resumes#skills", "/me/resumes/skills#skills"],
  ])("%s goes to %s", (from, to) => {
    wrap(
      <Routes>
        <Route path="/me/profile" element={<MeProfilePage />} />
        <Route path="/me/resumes" element={<ResumesPage />} />
        <Route path="*" element={<Where />} />
      </Routes>,
      from,
    );
    expect(screen.getByTestId("where")).toHaveTextContent(to);
  });
});

// ---------------------------------------------------------------- Saving one way

function appAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: "/me/wants",
        element: (
          <>
            <Link to="/today">Today</Link>
            <MeWantsPage />
          </>
        ),
      },
      { path: "/today", element: <p>Today page</p> },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

describe("typed fields: one Save bar per page (051 FR-012)", () => {
  it("appears only after a change; Discard puts it back", async () => {
    appAt("/me/wants");
    const place = await screen.findByLabelText("Place");
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).toBeNull();
    // No Save button of the card's own: the page's bar saves it.
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await userEvent.clear(place);
    await userEvent.type(place, "Brookfield, TX");
    const bar = screen.getByRole("region", { name: "Unsaved changes" });
    await userEvent.click(within(bar).getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).toBeNull();
    expect(place).toHaveValue("Maplecrest, TX");
  });

  it("Save sends it once, the bar goes, and it says Saved", async () => {
    put.mockImplementation((_p: string, body: object) => Promise.resolve({ ...LOOKING_FOR, ...body, search_place: { text: "Brookfield, TX", country: "US" } }));
    appAt("/me/wants");
    const place = await screen.findByLabelText("Place");
    await userEvent.clear(place);
    await userEvent.type(place, "Brookfield, TX");
    await userEvent.click(within(screen.getByRole("region", { name: "Unsaved changes" })).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put.mock.calls[0][1]).toMatchObject({ search_place: { text: "Brookfield, TX", country: "US" } });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Unsaved changes" })).toBeNull());
    expect(await screen.findByRole("status")).toHaveTextContent("Saved");
  });

  it("a failed save says so and keeps what was typed", async () => {
    put.mockRejectedValue(new Error("down"));
    appAt("/me/wants");
    const place = await screen.findByLabelText("Place");
    await userEvent.clear(place);
    await userEvent.type(place, "Brookfield, TX");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const bar = await screen.findByRole("region", { name: "Unsaved changes" });
    await waitFor(() => expect(bar).toHaveTextContent("Couldn't save"));
    expect(place).toHaveValue("Brookfield, TX");
  });

  it("leaving with changes asks first: Stay keeps them, Leave goes", async () => {
    const router = appAt("/me/wants");
    const place = await screen.findByLabelText("Place");
    await userEvent.type(place, " North");
    await userEvent.click(screen.getByRole("link", { name: "Today" }));
    const ask = await screen.findByRole("dialog", { name: "Leave without saving?" });
    await userEvent.click(within(ask).getByRole("button", { name: "Stay" }));
    expect(router.state.location.pathname).toBe("/me/wants");
    expect(place).toHaveValue("Maplecrest, TX North");
    await userEvent.click(screen.getByRole("link", { name: "Today" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/today"));
  });

  it("nothing changed: leaving doesn't ask", async () => {
    const router = appAt("/me/wants");
    await screen.findByLabelText("Place");
    await userEvent.click(screen.getByRole("link", { name: "Today" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/today"));
  });
});

// ---------------------------------------------------------------- Cover letters

describe("a cover letter from the first day (US9)", () => {
  it("uploads your own letter file", async () => {
    post.mockResolvedValue({ id: "c9", file_name: "My letter.pdf" });
    wrap(<LetterStartCard />);
    const file = new File(["%PDF-1.4 letter"], "My letter.pdf", { type: "application/pdf" });
    await userEvent.upload(screen.getByLabelText("Upload a cover letter"), file);
    await waitFor(() => expect(post).toHaveBeenCalledWith("/v1/cover-letters/upload", expect.any(FormData)));
    expect((post.mock.calls[0][1] as FormData).get("file")).toBe(file);
  });

  it("with no Smart boost, a template to fill in: kept only once no [blank] is left", async () => {
    post.mockImplementation((path: string) =>
      Promise.resolve(
        path === "/v1/cover-letters/draft"
          ? {
              how: "template",
              note: "Smart boost is off, so here's a letter to fill in.",
              text: "Hello Northwind Labs team,\n\n[A short story.]\n\nWren Calloway",
            }
          : { id: "c10" },
      ),
    );
    wrap(<LetterStartCard />);
    await userEvent.click(screen.getByRole("button", { name: "Write a draft" }));
    await userEvent.click(screen.getByRole("button", { name: "Write my draft" }));
    expect(post).toHaveBeenCalledWith("/v1/cover-letters/draft", {}, expect.objectContaining({ signal: expect.anything() }));
    expect(await screen.findByText("Smart boost is off, so here's a letter to fill in.")).toBeInTheDocument();
    const keep = screen.getByRole("button", { name: "Keep this letter" });
    expect(keep).toBeDisabled();
    const box = screen.getByLabelText("Your letter");
    await userEvent.clear(box);
    await userEvent.type(box, "Hello Northwind Labs team, I fixed 40 laptops a week. Wren");
    expect(keep).toBeEnabled();
    await userEvent.click(keep);
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/cover-letters", {
        text: "Hello Northwind Labs team, I fixed 40 laptops a week. Wren",
      }),
    );
  });

  it("opened from a job, that job is picked and drafted from", async () => {
    get.mockImplementation((path: string) =>
      Promise.resolve(
        path.startsWith("/v1/saved-jobs")
          ? [{ id: "sj1", is_archived: false, job_listing: { title: "Help Desk Analyst", company: "Northwind Labs" } }]
          : [],
      ),
    );
    post.mockResolvedValue({ how: "smart_boost", note: "Smart boost wrote this.", text: "Hi Northwind Labs team" });
    wrap(<LetterStartCard startJob="sj1" />);
    await screen.findByRole("option", { name: "Help Desk Analyst · Northwind Labs" });
    await userEvent.click(screen.getByRole("button", { name: "Write my draft" }));
    expect(post).toHaveBeenCalledWith("/v1/cover-letters/draft", { saved_job_id: "sj1" }, expect.anything());
    expect(await screen.findByText("Smart boost wrote this.")).toBeInTheDocument();
  });
});
