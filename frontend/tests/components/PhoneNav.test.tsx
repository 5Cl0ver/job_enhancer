import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signOut: vi.fn().mockResolvedValue({}) } }),
}));
// The Ask tab asks what waits for the user's OK (spec 048 B): nothing here.
vi.mock("@/lib/api", () => ({
  api: { get: vi.fn().mockResolvedValue([]), post: vi.fn() },
  ApiError: class extends Error {},
  API_BASE: "http://localhost:8000",
}));

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TabBar, TopBar } from "@/components/layout/PhoneNav";

function renderBar(
  props: { emailCount?: number; isAdmin?: boolean; bugsCount?: number } = {},
  path = "/jobs",
) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <TopBar />
        <TabBar emailCount={props.emailCount ?? 0} isAdmin={props.isAdmin ?? false} bugsCount={props.bugsCount} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("phone tab bar", () => {
  it("has My Jobs, Inbox, Find, Ask and More, in that order", () => {
    renderBar();
    const bar = screen.getByRole("navigation", { name: "Main" });
    const slots = [...bar.querySelectorAll("a, button")].map((el) => el.textContent);
    expect(slots).toEqual(["My Jobs", "Inbox", "Find", "Ask", "More"]);
    expect(within(bar).getByRole("link", { name: "Inbox" })).toHaveAttribute(
      "href",
      "/email-updates",
    );
    expect(within(bar).getByRole("link", { name: "Find" })).toHaveAttribute("href", "/find");
  });

  it("shows how many email updates wait, and nothing at zero", () => {
    const { unmount } = renderBar({ emailCount: 4 });
    expect(screen.getByRole("link", { name: /Inbox/ })).toHaveTextContent("4");
    unmount();
    renderBar({ emailCount: 0 });
    expect(screen.getByRole("link", { name: /Inbox/ })).toHaveTextContent(/^Inbox$/);
  });

  it("More opens a sheet with the other pages and Sign out", async () => {
    const user = userEvent.setup();
    renderBar();
    await user.click(screen.getByRole("button", { name: "More" }));

    const sheet = await screen.findByRole("dialog");
    const pages = within(sheet)
      .getAllByRole("link")
      .map((el) => el.textContent);
    expect(pages).toEqual([
      "Me",
      "Autofill memory",
      "Résumés",
      "Job Catcher",
      "AI Apply",
      "Analytics",
      "Settings",
    ]);
    expect(within(sheet).getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });

  it("lists Admin only for an admin", async () => {
    const user = userEvent.setup();
    renderBar({ isAdmin: true });
    await user.click(screen.getByRole("button", { name: "More" }));
    expect(within(await screen.findByRole("dialog")).getByRole("link", { name: "Admin" })).toBeInTheDocument();
  });

  it("shows the owner's new bugs on More and on Admin (spec 032)", async () => {
    const user = userEvent.setup();
    renderBar({ isAdmin: true, bugsCount: 3 });
    expect(screen.getByRole("button", { name: /More/ })).toHaveTextContent("3");
    await user.click(screen.getByRole("button", { name: /More/ }));
    expect(within(await screen.findByRole("dialog")).getByRole("link", { name: /Admin/ })).toHaveTextContent("3");
  });

  it("never shows the bugs count to anyone else", () => {
    renderBar({ isAdmin: false, bugsCount: 3 });
    expect(screen.getByRole("button", { name: "More" })).toHaveTextContent(/^More$/);
  });

  it("marks More as the current tab on a page that lives in it", () => {
    renderBar({}, "/settings");
    expect(screen.getByRole("button", { name: "More" })).toHaveClass("text-primary");
  });
});

describe("phone top bar", () => {
  it("names the page", () => {
    renderBar({}, "/email-updates");
    expect(screen.getByRole("banner")).toHaveTextContent("Inbox");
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

  it("offers a way back from a job's own page", () => {
    renderBar({}, "/jobs/123");
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  });

  it("names Bugs & ideas, with a way back to Admin", () => {
    renderBar({ isAdmin: true }, "/admin/bugs");
    expect(screen.getByRole("banner")).toHaveTextContent("Bugs & ideas");
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  });

  it("has no back arrow on a top-level page", () => {
    renderBar({}, "/jobs");
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
  });
});
