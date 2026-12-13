import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Spec 061 PR C: Find saves in one tap (US4); sign-up asks for a name and
// lands on "Check your inbox" (US5). Invented data only.
const get = vi.fn();
const post = vi.fn();
const del = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...a),
    put: vi.fn(),
    patch: vi.fn(),
    delete: (...a: unknown[]) => del(...a),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

const toasts = vi.hoisted(() => {
  const t = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() });
  return t;
});
vi.mock("sonner", () => ({ toast: toasts }));

const signUp = vi.fn();
const resend = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { signUp: (...a: unknown[]) => signUp(...a), resend: (...a: unknown[]) => resend(...a), signInWithPassword: vi.fn() },
  }),
}));

import { SearchResults } from "@/components/jobs/SearchResults";
import { Login } from "@/routes/Login";

function job(n: number, title: string) {
  return {
    id: `00000000-0000-4000-8000-00000000010${n}`,
    external_id: `x${n}`,
    source: "adzuna",
    title,
    company: "Harbor Credit Union",
    location: "Portland, OR",
    is_remote: false,
    workplace: "hybrid",
    description: "Help staff with laptops.",
    salary_min: 28,
    salary_max: 32,
    salary_period: "hourly",
    currency: "USD",
    job_type: null,
    apply_url: `https://jobs.example.com/${n}`,
    posted_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    is_expired: false,
    created_at: new Date().toISOString(),
  };
}

const JOBS = [job(1, "IT Support Specialist II"), job(2, "Desktop Support Technician I"), job(3, "Help Desk Analyst")];
let saved: { id: string; job_listing_id: string; job_listing: ReturnType<typeof job> }[];

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  saved = [];
  toasts.mockReset();
  toasts.error.mockReset();
  get.mockReset().mockImplementation((path: string) => {
    if (path.startsWith("/v1/jobs/"))
      return Promise.resolve({ results: JOBS, meta: { page: 1, page_size: 20, total: 12, total_pages: 1 } });
    if (path.startsWith("/v1/saved-jobs")) return Promise.resolve(saved);
    if (path === "/v1/usage")
      return Promise.resolve({
        exempt: false,
        resets_at: "",
        kinds: { live_search: { used: 1, limit: 5, left: 4, on: true } },
        shared: { jsearch_month: { used: 0, cap: 200, reserve: 0 } },
      });
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
  post.mockReset().mockImplementation((_p: string, body: { job_listing_id: string }) => {
    const listing = JOBS.find((j) => j.id === body.job_listing_id)!;
    const sj = { id: `sj-${body.job_listing_id.slice(-1)}`, job_listing_id: body.job_listing_id, job_listing: listing };
    saved = [...saved, sj];
    return Promise.resolve(sj);
  });
  del.mockReset().mockImplementation((path: string) => {
    saved = saved.filter((s) => !path.endsWith(s.id));
    return Promise.resolve(null);
  });
  signUp.mockReset();
  resend.mockReset();
});

describe("Find › Search: Save on every result (US4)", () => {
  it("each result is a row with its details line, Details and Save", async () => {
    wrap(<SearchResults searchParams={{ q: "it support" }} />);
    const rows = await screen.findAllByRole("listitem");
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(within(row).getByRole("link", { name: /^Details/ })).toBeInTheDocument();
      expect(within(row).getByRole("button", { name: /^Save / })).toBeInTheDocument();
    }
    expect(within(rows[0]).getByText(/Harbor Credit Union · Portland, OR · Hybrid · .*28.*32.* · 2 days ago/)).toBeInTheDocument();
  });

  it("says how many are in the app and what asking the job sites costs", async () => {
    wrap(<SearchResults searchParams={{ q: "it support" }} />);
    const line = await screen.findByTestId("live-line");
    await waitFor(() =>
      expect(line).toHaveTextContent(
        "12 jobs already in the app. A live search asks the job sites for new ones right now, and is given back if it finds nothing.",
      ),
    );
    expect(await screen.findByRole("button", { name: /Search the job sites live/ })).toHaveTextContent("(free, 4 left today)");
  });

  it("saves 3 results without opening any of them", async () => {
    wrap(<SearchResults searchParams={{ q: "it support" }} />);
    for (const j of JOBS) await userEvent.click(await screen.findByRole("button", { name: `Save ${j.title}` }));
    await waitFor(() => expect(screen.getAllByTestId("saved-mark")).toHaveLength(3));
    expect(post).toHaveBeenCalledTimes(3);
    for (const j of JOBS) expect(post).toHaveBeenCalledWith("/v1/saved-jobs/", { job_listing_id: j.id, from_find: true });
    expect(screen.queryByRole("button", { name: /^Save / })).not.toBeInTheDocument();
    expect(toasts).toHaveBeenCalledWith("Saved to My Jobs", expect.objectContaining({ description: JOBS[0].title }));
  });

  it("Undo in the toast takes the save back", async () => {
    wrap(<SearchResults searchParams={{ q: "it support" }} />);
    await userEvent.click(await screen.findByRole("button", { name: `Save ${JOBS[1].title}` }));
    await waitFor(() => expect(screen.getAllByTestId("saved-mark")).toHaveLength(1));
    const [, opts] = toasts.mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect(opts.action.label).toBe("Undo");
    opts.action.onClick();
    await waitFor(() => expect(del).toHaveBeenCalledWith("/v1/saved-jobs/sj-2"));
    expect(await screen.findByRole("button", { name: `Save ${JOBS[1].title}` })).toBeInTheDocument();
    expect(screen.queryByTestId("saved-mark")).not.toBeInTheDocument();
  });

  it("a job already in My Jobs shows Saved, not Save", async () => {
    saved = [{ id: "sj-1", job_listing_id: JOBS[0].id, job_listing: JOBS[0] }];
    wrap(<SearchResults searchParams={{ q: "it support" }} />);
    const row = await screen.findByRole("listitem", { name: JOBS[0].title });
    expect(await within(row).findByTestId("saved-mark")).toHaveTextContent("Saved");
    expect(within(row).queryByRole("button", { name: /^Save / })).not.toBeInTheDocument();
  });

  it("a job the server already has (archived, or the list not loaded yet) shows Saved, no error", async () => {
    post.mockReset().mockRejectedValue(Object.assign(new Error("Job already saved"), { status: 409 }));
    wrap(<SearchResults searchParams={{ q: "it support" }} />);
    await userEvent.click(await screen.findByRole("button", { name: `Save ${JOBS[0].title}` }));
    const row = await screen.findByRole("listitem", { name: JOBS[0].title });
    expect(await within(row).findByTestId("saved-mark")).toHaveTextContent("Saved");
    expect(toasts.error).not.toHaveBeenCalled();
    expect(toasts).toHaveBeenCalledWith("Already in My Jobs", expect.anything());
  });
});

describe("Sign-up (US5)", () => {
  async function signUpAs(name: string) {
    wrap(<Login />);
    await userEvent.click(screen.getByRole("button", { name: "Sign up" }));
    await userEvent.type(screen.getByLabelText("Your name"), name);
    await userEvent.type(screen.getByLabelText("Email"), "wren.tester@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "a-long-password");
    await userEvent.click(screen.getByRole("button", { name: "Sign up" }));
  }

  it("asks for a name only when signing up", async () => {
    wrap(<Login />);
    expect(screen.queryByLabelText("Your name")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Sign up" }));
    expect(screen.getByLabelText("Your name")).toBeRequired();
  });

  it("sends the name with the sign-up and lands on Check your inbox", async () => {
    signUp.mockResolvedValue({ data: { session: null, user: { id: "u1" } }, error: null });
    await signUpAs("Wren Tester");
    expect(signUp).toHaveBeenCalledWith({
      email: "wren.tester@example.com",
      password: "a-long-password",
      options: { data: { full_name: "Wren Tester" } },
    });
    expect(await screen.findByRole("heading", { name: "Check your inbox" })).toBeInTheDocument();
    expect(screen.getByText("wren.tester@example.com")).toBeInTheDocument();
    // Not bounced back to the sign-in form.
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  });

  it("Send it again resends the confirmation", async () => {
    signUp.mockResolvedValue({ data: { session: null, user: { id: "u1" } }, error: null });
    resend.mockResolvedValue({ data: {}, error: null });
    await signUpAs("Wren Tester");
    await userEvent.click(await screen.findByRole("button", { name: "Send it again" }));
    expect(resend).toHaveBeenCalledWith({ type: "signup", email: "wren.tester@example.com" });
    expect(await screen.findByText("Sent again.")).toBeInTheDocument();
  });

  it("an email that already has an account says so instead of Check your inbox", async () => {
    signUp.mockResolvedValue({ data: { session: null, user: { id: "u1", identities: [] } }, error: null });
    await signUpAs("Wren Tester");
    expect(await screen.findByText(/already has an account/)).toBeInTheDocument();
    expect(screen.queryByText(/Check your inbox/)).not.toBeInTheDocument();
  });

  it("Confirmed? Sign in goes back to the sign-in form", async () => {
    signUp.mockResolvedValue({ data: { session: null, user: { id: "u1" } }, error: null });
    await signUpAs("Wren Tester");
    await userEvent.click(await screen.findByRole("button", { name: "Confirmed? Sign in" }));
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveValue("wren.tester@example.com");
  });
});
