/**
 * Spec 061 PR D, review fixes (#183): Smart boost only turned on where its
 * consent is, blanks of any length, the résumé types link, Languages' Save
 * bar, follow-up days beyond the quick choices, and the bug section guess.
 * Invented data only.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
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
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut: vi.fn() } }) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import MePage from "@/routes/MePage";
import { SaveScope } from "@/components/kit";
import { LanguagesCard } from "@/components/autofill/LanguagesCard";
import { FollowUpDaysCard } from "@/components/settings/AccountCards";
import { JobResumeType } from "@/components/scout/JobResumeType";
import { hasBlanks } from "@/hooks/useCoverLetters";
import { sectionForPath } from "@/lib/bugs";

let boost = { on: false, consented_at: null as string | null, caps_left: {}, available: true };
let profile: Record<string, unknown> = { languages: [], sensitive_answers: {} };
let followUp = 7;

beforeEach(() => {
  for (const f of [get, post, patch, put]) f.mockReset();
  boost = { on: false, consented_at: null, caps_left: {}, available: true };
  profile = { languages: [], sensitive_answers: {} };
  followUp = 7;
  get.mockImplementation((path: string) => {
    if (path === "/v1/me/smart-boost") return Promise.resolve(boost);
    if (path === "/v1/users/me/application-profile") return Promise.resolve(profile);
    if (path === "/v1/users/me") return Promise.resolve({ id: "u1", email: "kai@example.com", role: "user", follow_up_days: followUp });
    if (path.startsWith("/v1/saved-jobs")) return Promise.resolve([{ id: "sj1", job_listing_id: "l1", track_id: null, job_listing: { id: "l1", title: "Help Desk Analyst", company: "Northwind Labs" } }]);
    return Promise.resolve([]);
  });
});

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Smart boost in Me: on only where its consent is", () => {
  it("off: the row says Off and opens Smart boost's page, with no switch to turn it on", async () => {
    wrap(<MePage />);
    const row = await screen.findByRole("link", { name: /^Smart boost/ });
    await waitFor(() => expect(row).toHaveTextContent("Off"));
    expect(row).toHaveAttribute("href", "/me/boost");
    expect(screen.queryByRole("switch", { name: "Smart boost" })).toBeNull();
  });

  it("on: the switch here turns it off", async () => {
    boost = { ...boost, on: true, consented_at: "2026-12-01T10:00:00Z" };
    patch.mockResolvedValue({ ...boost, on: false });
    wrap(<MePage />);
    await userEvent.click(await screen.findByRole("switch", { name: "Turn off Smart boost" }));
    expect(patch).toHaveBeenCalledWith("/v1/me/smart-boost", { on: false });
  });
});

describe("blanks of any length", () => {
  it("a long [blank] still counts", () => {
    expect(hasBlanks(`Hello,\n\n[${"one or two lines on why this job ".repeat(3)}]`)).toBe(true);
    expect(hasBlanks("Hello Northwind Labs team")).toBe(false);
  });
});

describe("résumé types link", () => {
  it("goes to Pieces, types & skills", async () => {
    wrap(<JobResumeType jobListingId="l1" />);
    expect(await screen.findByRole("link", { name: "Set up résumé types" })).toHaveAttribute(
      "href",
      "/me/resumes/skills#types",
    );
  });
});

describe("Languages on a page with a Save bar", () => {
  it("an empty added row doesn't leave the bar stuck after Save", async () => {
    put.mockResolvedValue({});
    patch.mockImplementation((_p: string, body: object) => Promise.resolve({ ...profile, ...body }));
    wrap(
      <SaveScope>
        <LanguagesCard />
      </SaveScope>,
    );
    await userEvent.click(await screen.findByRole("button", { name: /Add a language/ }));
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).toBeNull();
  });
});

describe("follow-up days beyond the quick choices", () => {
  it("Other… takes any whole number from 1 to 90, and won't save 0", async () => {
    patch.mockImplementation((_p: string, body: { follow_up_days: number }) => {
      followUp = body.follow_up_days;
      return Promise.resolve({ id: "u1", email: "kai@example.com", follow_up_days: followUp });
    });
    wrap(<FollowUpDaysCard />);
    const box = await screen.findByLabelText("Follow up after");
    await waitFor(() => expect(box).toHaveValue("7"));
    await userEvent.selectOptions(box, "other");
    const days = screen.getByLabelText("Days");
    await userEvent.type(days, "0");
    expect(screen.getByRole("alert")).toHaveTextContent("A number from 1 to 90.");
    const save = within(days.closest("form")!).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await userEvent.clear(days);
    await userEvent.type(days, "45");
    await userEvent.click(save);
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/v1/users/me", { follow_up_days: 45 }));
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it("a saved number outside the quick choices shows as itself", async () => {
    followUp = 45;
    wrap(<FollowUpDaysCard />);
    await waitFor(() => expect(screen.getByLabelText("Follow up after")).toHaveValue("45"));
  });
});

describe("bug report section guess", () => {
  it("My answers is a Job Catcher page", () => {
    expect(sectionForPath("/me/answers")).toBe("job_catcher");
  });
});
