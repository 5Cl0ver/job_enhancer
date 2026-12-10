import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signOut: vi.fn().mockResolvedValue({}) } }),
}));
// The Ask tab asks what waits for the user's OK (spec 048 B).
const pending = vi.fn().mockResolvedValue([]);
vi.mock("@/lib/api", () => ({
  api: { get: (...a: unknown[]) => pending(...a), post: vi.fn() },
  ApiError: class extends Error {},
  API_BASE: "http://localhost:8000",
}));

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TabBar, TopBar } from "@/components/layout/PhoneNav";

function renderBar(
  props: { emailCount?: number; scoutCount?: number; isAdmin?: boolean; bugsCount?: number } = {},
  path = "/jobs",
) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <TopBar />
        <TabBar
          emailCount={props.emailCount ?? 0}
          scoutCount={props.scoutCount}
          isAdmin={props.isAdmin ?? false}
          bugsCount={props.bugsCount}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const bar = () => screen.getByRole("navigation", { name: "Main" });

describe("phone tab bar (spec 049 F, 061)", () => {
  it("is Today · Jobs · Find · Inbox · Me, in that order", () => {
    renderBar();
    const slots = [...bar().querySelectorAll("a, button")].map((el) => el.textContent);
    expect(slots).toEqual(["Today", "Jobs", "Find", "Inbox", "Me"]);
    expect(within(bar()).getByRole("link", { name: "Today" })).toHaveAttribute("href", "/today");
    expect(within(bar()).getByRole("link", { name: "Jobs" })).toHaveAttribute("href", "/jobs");
    expect(within(bar()).getByRole("link", { name: "Find" })).toHaveAttribute("href", "/find");
    expect(within(bar()).getByRole("link", { name: "Inbox" })).toHaveAttribute("href", "/email-updates");
    expect(within(bar()).getByRole("link", { name: "Me" })).toHaveAttribute("href", "/me");
  });

  it("every tab is at least 44px tall (min-h-14)", () => {
    renderBar();
    for (const el of bar().querySelectorAll("a, button")) expect(el.className).toContain("min-h-14");
  });

  it("badges: new finds on Find, email updates on Inbox; nothing at zero", () => {
    const { unmount } = renderBar({ emailCount: 4, scoutCount: 3 });
    expect(within(bar()).getByRole("link", { name: /Inbox/ })).toHaveTextContent("4");
    expect(within(bar()).getByRole("link", { name: /Find/ })).toHaveTextContent("3");
    unmount();
    renderBar();
    expect(within(bar()).getByRole("link", { name: /Inbox/ })).toHaveTextContent(/^Inbox$/);
    expect(within(bar()).getByRole("link", { name: /Find/ })).toHaveTextContent(/^Find$/);
  });

  it("waiting OKs show on Ask", async () => {
    const later = new Date(Date.now() + 3_600_000).toISOString();
    pending.mockImplementation((path: string) =>
      Promise.resolve(
        path === "/v1/actions/pending"
          ? [
              { id: "p1", expires_at: later },
              { id: "p2", expires_at: later },
            ]
          : [],
      ),
    );
    renderBar();
    // Ask sits in the top bar now (spec 061), on every page.
    const ask = await within(screen.getByRole("banner")).findByRole("button", { name: "Ask (2 waiting for your OK)" });
    expect(ask).toHaveTextContent("2");
    pending.mockReset();
    pending.mockResolvedValue([]);
  });

  it("the owner's new bugs show on Me; never for anyone else", () => {
    const { unmount } = renderBar({ isAdmin: true, bugsCount: 3 });
    expect(within(bar()).getByRole("link", { name: /Me/ })).toHaveTextContent("3");
    unmount();
    renderBar({ isAdmin: false, bugsCount: 3 });
    expect(within(bar()).getByRole("link", { name: /Me/ })).toHaveTextContent(/^Me$/);
  });

  it("Me stays lit on its parts and on Admin", () => {
    const { unmount } = renderBar({}, "/me/account");
    expect(within(bar()).getByRole("link", { name: "Me" })).toHaveClass("text-foreground");
    unmount();
    renderBar({ isAdmin: true }, "/admin");
    expect(within(bar()).getByRole("link", { name: "Me" })).toHaveClass("text-foreground");
  });

  it("no More: nothing is hidden behind it", () => {
    renderBar();
    expect(within(bar()).queryByRole("button", { name: "More" })).toBeNull();
  });
});

describe("phone top bar", () => {
  it("names the page: Today, My Jobs, Inbox", () => {
    const { unmount } = renderBar({}, "/email-updates");
    expect(screen.getByRole("banner")).toHaveTextContent("Inbox");
    unmount();
    const again = renderBar({}, "/today");
    expect(screen.getByRole("banner")).toHaveTextContent("Today");
    again.unmount();
    renderBar({}, "/jobs");
    expect(screen.getByRole("banner")).toHaveTextContent("My Jobs");
  });

  it("Find's views are top level; a bot's pages have a way back (spec 049)", () => {
    const { unmount } = renderBar({}, "/find/results");
    expect(screen.getByRole("banner")).toHaveTextContent("Find");
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
    unmount();
    renderBar({}, "/bots/new");
    expect(screen.getByRole("banner")).toHaveTextContent("New bot");
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  });

  it("a part of Me is named, with a way back to Me", () => {
    renderBar({}, "/me/account");
    expect(screen.getByRole("banner")).toHaveTextContent("Account");
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  });

  it("Folders is named, with a way back", () => {
    renderBar({}, "/jobs/folders");
    expect(screen.getByRole("banner")).toHaveTextContent("Folders");
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  });

  it("offers a way back from a job's own page", () => {
    renderBar({}, "/jobs/123");
    expect(screen.getByRole("banner")).toHaveTextContent("Job");
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  });

  it("names Bugs & ideas, with a way back to Admin", () => {
    renderBar({ isAdmin: true }, "/admin/bugs");
    expect(screen.getByRole("banner")).toHaveTextContent("Bugs & ideas");
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  });

  it("has no back arrow on a top-level page", () => {
    renderBar({}, "/me");
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
  });
});
