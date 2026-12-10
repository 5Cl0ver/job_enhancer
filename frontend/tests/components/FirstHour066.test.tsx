/**
 * Spec 066 C: a new user's first hour and the Me pages. Nothing picked in the
 * Welcome is lost, and no Getting started item is stuck. Invented data only.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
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
    getBlob: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

const signIn = vi.fn();
const resend = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      signInWithPassword: (...a: unknown[]) => signIn(...a),
      signUp: vi.fn(),
      resend: (...a: unknown[]) => resend(...a),
      signOut: vi.fn(),
    },
  }),
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), toast) }));
vi.mock("@/hooks/useIsPhone", () => ({ useIsPhone: () => false }));

import WelcomePage from "@/routes/WelcomePage";
import MePage from "@/routes/MePage";
import ResumesPage from "@/routes/ResumesPage";
import { Login } from "@/routes/Login";
import { MeProfilePage } from "@/routes/MeSectionPage";
import { DeleteAccountCard, GettingStartedCard } from "@/components/settings/AccountCards";
import { EmailConnectCard } from "@/components/settings/EmailConnectCard";
import { StartStrip } from "@/components/today/TodayParts";
import type { Onboarding } from "@/hooks/useOnboarding";

function state(done: string[] = []): Onboarding {
  const keys = ["resume", "profile", "first_bot", "job_catcher", "first_job", "email", "claude"] as const;
  const items = keys.map((key, i) => ({ key, done: done.includes(key), required: i < 5 }));
  return {
    welcome: { step: 1, done: false },
    checklist_hidden: false,
    items,
    required_done: items.filter((i) => i.required && i.done).length,
    required_total: 5,
  };
}

let onboarding: Onboarding;
let boostOn: boolean;

const ROUTES = (path: string): unknown => {
  if (path === "/v1/onboarding") return onboarding;
  if (path === "/v1/me/smart-boost") return { on: boostOn, consented_at: null, caps_left: {}, available: true };
  if (path === "/v1/users/me") return { id: "u1", email: "wren@example.com", name: "Wren Calloway", role: "user" };
  if (path === "/v1/ai/resumes") return [{ id: "r1", filename: "wren.pdf", is_active: true, is_master: true }];
  if (path === "/v1/users/me/application-profile")
    return { first_name: "Wren", last_name: "Calloway", phone: null, city: "Maplecrest", state: "TX", linkedin_url: null, github_url: null, portfolio_url: null, languages: [], sensitive_answers: {} };
  if (path === "/v1/users/me/looking-for")
    return { min_pay: null, search_place: null, search_radius: null, search_radius_unit: "mi", remote_rule: "any", avoid_words: [], skip_companies: [], address_place: null, place: null, pay_words: null, where_words: null, skills: [] };
  if (path.startsWith("/v1/bots/title-suggestions"))
    return { titles: [{ title: "Help Desk Analyst", why: "Your last job", occupation: null }], place: {}, currency: "USD", resume: { id: "r1", filename: "wren.pdf", master: true }, years: 2 };
  if (path === "/v1/email/account")
    return { id: "e1", email_address: "wren@yahoo.example", provider: "yahoo", status: "connected", last_scan_at: null };
  if (path.endsWith("/details"))
    return { resume_id: "r1", filename: "wren.pdf", read: true, work: [{}], education: [{}], skills: [], certifications: [], websites: [] };
  return [];
};

function Where() {
  const { pathname, search, hash } = useLocation();
  return <p data-testid="where">{`${pathname}${search}${hash}`}</p>;
}

function wrap(ui: React.ReactElement, at = "/") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path={at.split(/[?#]/)[0]} element={ui} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  onboarding = state();
  boostOn = false;
  get.mockReset().mockImplementation((path: string) => Promise.resolve(ROUTES(path)));
  post.mockReset();
  put.mockReset().mockImplementation((_p: string, body: object) => Promise.resolve(body));
  patch.mockReset().mockImplementation((_p: string, body: Record<string, unknown>) => {
    if (typeof body.welcome_step === "number") onboarding.welcome.step = body.welcome_step;
    if (body.profile_reviewed) onboarding = { ...state(["profile"]), welcome: onboarding.welcome };
    if (body.checklist_hidden !== undefined) onboarding.checklist_hidden = !!body.checklist_hidden;
    return Promise.resolve({ ...onboarding });
  });
  del.mockReset();
  signIn.mockReset();
  resend.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});

// ---------------------------------------------------------------- 1

describe("Welcome step 2: titles picked become a bot", () => {
  it("Next makes the bot from the titles, then moves on", async () => {
    post.mockImplementation((path: string, body: Record<string, unknown>) =>
      Promise.resolve(path === "/v1/scout/tracks" ? { id: "t1", ...body } : { id: "b1", ...body }),
    );
    wrap(<WelcomePage />, "/welcome?step=2");
    await userEvent.click(await screen.findByRole("button", { name: /Help Desk Analyst/ }));
    expect(screen.getByText(/Find › My bots/)).toBeInTheDocument();
    const before = get.mock.calls.filter(([p]) => p === "/v1/onboarding").length;
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/v1/scout/tracks",
        expect.objectContaining({ name: "Help Desk Analyst", target_titles: ["Help Desk Analyst"] }),
      ),
    );
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/v1/bots",
        expect.objectContaining({ titles: ["Help Desk Analyst"], resume_track_id: "t1", name: "Help Desk Analyst bot" }),
      ),
    );
    expect(await screen.findByRole("heading", { name: "Get Job Catcher" })).toBeInTheDocument();
    // "Make your first bot" ticks: the checklist is asked again.
    await waitFor(() =>
      expect(get.mock.calls.filter(([p]) => p === "/v1/onboarding").length).toBeGreaterThan(before),
    );
  });

  it("no titles picked: no bot is made", async () => {
    wrap(<WelcomePage />, "/welcome?step=2");
    await userEvent.click(await screen.findByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: "Get Job Catcher" })).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it("when the bot can't be made, says so and stays", async () => {
    post.mockRejectedValue(new Error("down"));
    wrap(<WelcomePage />, "/welcome?step=2");
    await userEvent.click(await screen.findByRole("button", { name: /Help Desk Analyst/ }));
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Couldn.t make the bot. Try again./);
    expect(screen.getByRole("heading", { name: "What you want" })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- 2

describe("Check your profile ticks with nothing to change", () => {
  it("Looks right marks the profile checked, then goes", async () => {
    wrap(<MeProfilePage />, "/me/profile");
    await userEvent.click(await screen.findByRole("button", { name: "Looks right" }));
    expect(patch).toHaveBeenCalledWith("/v1/onboarding", { profile_reviewed: true });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Looks right" })).not.toBeInTheDocument());
  });

  it("isn't there once the profile is checked", async () => {
    onboarding = state(["profile"]);
    wrap(<MeProfilePage />, "/me/profile");
    await screen.findByLabelText("First name");
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/onboarding"));
    expect(screen.queryByRole("button", { name: "Looks right" })).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- 3, 9

describe("Welcome step 1", () => {
  it("Check them opens jobs and schools in a new tab", async () => {
    post.mockResolvedValue({ profile: { first_name: "Wren" }, filled: [] });
    wrap(<WelcomePage />, "/welcome?step=1");
    const link = await screen.findByRole("link", { name: /Check them/ });
    expect(link).toHaveAttribute("href", "/me/resumes#details");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("when Looks right can't save, says so", async () => {
    patch.mockRejectedValue(new Error("down"));
    wrap(<WelcomePage />, "/welcome?step=1");
    await userEvent.click(await screen.findByRole("button", { name: "Looks right" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Couldn.t save. Try again./);
  });
});

// ---------------------------------------------------------------- 4

describe("signing in before confirming the email", () => {
  // Supabase's AuthError is an Error with a code.
  const authError = (message: string, code?: string) => Object.assign(new Error(message), { code });

  it.each([
    ["by its code", authError("Email not confirmed", "email_not_confirmed")],
    ["by its words", authError("Email not confirmed")],
  ])("shows Check your inbox with Send it again (%s)", async (_how, error) => {
    signIn.mockResolvedValue({ data: { session: null }, error });
    resend.mockResolvedValue({ data: {}, error: null });
    wrap(<Login />, "/login");
    await userEvent.type(screen.getByLabelText("Email"), "wren@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "secret-123");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Check your inbox" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /send it again/i }));
    expect(resend).toHaveBeenCalledWith({ type: "signup", email: "wren@example.com" });
  });

  it("a wrong password still says so on the form", async () => {
    signIn.mockResolvedValue({ data: { session: null }, error: authError("Invalid login credentials", "invalid_credentials") });
    wrap(<Login />, "/login");
    await userEvent.type(screen.getByLabelText("Email"), "wren@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "secret-123");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Invalid login credentials")).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- 5

describe("Tailored résumé and letter needs Smart boost", () => {
  it.each([
    ["Me", <MePage key="me" />, "/me"],
    ["Résumés", <ResumesPage key="r" />, "/me/resumes"],
  ])("%s hides it while Smart boost is off", async (_name, ui, at) => {
    wrap(ui, at);
    await waitFor(() => expect(get).toHaveBeenCalledWith("/v1/me/smart-boost"));
    await screen.findAllByRole("link");
    expect(screen.queryByRole("link", { name: /Tailored résumé and letter/ })).not.toBeInTheDocument();
  });

  it.each([
    ["Me", <MePage key="me" />, "/me"],
    ["Résumés", <ResumesPage key="r" />, "/me/resumes"],
  ])("%s shows it with Smart boost on", async (_name, ui, at) => {
    boostOn = true;
    wrap(ui, at);
    expect(await screen.findByRole("link", { name: /Tailored résumé and letter/ })).toHaveAttribute("href", "/ai-apply");
  });
});

// ---------------------------------------------------------------- 6

describe("Disconnect email asks first", () => {
  it("Cancel keeps it; Disconnect removes it; a failure says so", async () => {
    del.mockRejectedValueOnce(new Error("down"));
    wrap(<EmailConnectCard />, "/me/email");
    await userEvent.click(await screen.findByRole("button", { name: "Disconnect email" }));
    expect(screen.getByText("Disconnect? The updates found from your email are deleted too.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(del).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Disconnect email" }));
    await userEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(del).toHaveBeenCalledWith("/v1/email/account");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Couldn.t disconnect. Try again./);
  });
});

// ---------------------------------------------------------------- 7

describe("Delete account", () => {
  it("takes the email in any case and with spaces, typed like an email", async () => {
    wrap(<DeleteAccountCard email="Wren@Example.com" />, "/me/account");
    await userEvent.click(screen.getByRole("button", { name: /delete account/i }));
    const box = await screen.findByLabelText(/to confirm/);
    expect(box).toHaveAttribute("type", "email");
    expect(box).toHaveAttribute("autocapitalize", "none");
    expect(box).toHaveAttribute("autocorrect", "off");
    expect(box).toHaveAttribute("spellcheck", "false");
    const go = screen.getByRole("button", { name: "Delete my account" });
    expect(go).toBeDisabled();
    await userEvent.type(box, " wren@example.com ");
    expect(go).toBeEnabled();
  });

  it("with no email known, it can't be pressed", async () => {
    wrap(<DeleteAccountCard email="" />, "/me/account");
    await userEvent.click(screen.getByRole("button", { name: /delete account/i }));
    expect(screen.getByRole("button", { name: "Delete my account" })).toBeDisabled();
  });
});

// ---------------------------------------------------------------- 8

describe("Getting started in Account", () => {
  it("Show the welcome again only opens it", async () => {
    wrap(<GettingStartedCard />, "/me/account");
    await userEvent.click(await screen.findByRole("button", { name: "Show the welcome again" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/welcome");
    expect(patch).not.toHaveBeenCalled();
  });

  it("turned on with everything done, it doesn't claim it's back in Today", async () => {
    onboarding = { ...state(["resume", "profile", "first_bot", "job_catcher", "first_job"]), checklist_hidden: true };
    wrap(<GettingStartedCard />, "/me/account");
    await userEvent.click(await screen.findByRole("switch"));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalledWith("Getting started is back in Today");
  });

  it("turned on with things left, it's back in Today", async () => {
    onboarding = { ...state(["resume"]), checklist_hidden: true };
    wrap(<GettingStartedCard />, "/me/account");
    await userEvent.click(await screen.findByRole("switch"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Getting started is back in Today"));
  });
});

// ---------------------------------------------------------------- 10

describe("small words", () => {
  it("Today's strip names the next item in words", async () => {
    onboarding = state(["resume"]);
    wrap(<StartStrip />, "/today");
    const strip = await screen.findByTestId("start-strip");
    expect(within(strip).getByRole("button")).toHaveAccessibleName(/next: Check your profile/);
  });

  it("Fill from résumé lists what it filled by name", async () => {
    post.mockResolvedValue({
      profile: { ...(ROUTES("/v1/users/me/application-profile") as object), phone: "555-010-0199", linkedin_url: "https://example.com/in/wren" },
      filled: ["linkedin_url", "phone"],
    });
    wrap(<MeProfilePage />, "/me/profile");
    await userEvent.click(await screen.findByRole("button", { name: "Fill from résumé" }));
    expect(await screen.findByText("Filled from your résumé: LinkedIn URL, Phone")).toBeInTheDocument();
  });
});
