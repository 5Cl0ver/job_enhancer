/** Forward your job emails (spec 070): the choice in the email picker is
 * shown only when the server says forwarding is on, and gives a private
 * address with Copy, the steps for each mail app, and "Last email received".
 * Invented data only. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    patch: (...args: unknown[]) => patch(...args),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { EmailConnectCard } from "@/components/settings/EmailConnectCard";

const GMAIL = {
  provider: "gmail",
  name: "Gmail",
  connect_method: "app_password",
  imap_host: "imap.gmail.com",
  imap_port: 993,
  order: 1,
  steps: ["Step one.", "Step two."],
};
const OUTLOOK = {
  provider: "outlook",
  name: "Outlook / Hotmail",
  connect_method: "not_yet",
  imap_host: "",
  imap_port: 993,
  order: 5,
  steps: [],
  note: "Use “Forward your job emails” instead: it works with any email.",
};
const FORWARD = {
  provider: "forward",
  name: "Forward your job emails",
  connect_method: "forward_address",
  imap_host: "",
  imap_port: 0,
  order: 0,
  steps: [],
  note: "Any email, no password",
};
const ADDRESS = "jobs-k3x9q2m7pa@in.example.test";
const FWD = {
  enabled: true,
  address: ADDRESS,
  last_received_at: null,
  last_result: null,
  received_count: 0,
  inbox_connected: false,
  confirm_code: null,
  confirm_link: null,
  confirm_from: null,
  confirm_at: null,
};

function renderCard({ on, forward = null }: { on: boolean; forward?: object | null }) {
  get.mockImplementation((path: string) => {
    if (path === "/v1/email/account") return Promise.resolve(null);
    if (path === "/v1/email/providers") return Promise.resolve(on ? [FORWARD, GMAIL, OUTLOOK] : [GMAIL, OUTLOOK]);
    if (path === "/v1/email/forward") return Promise.resolve(forward ?? { ...FWD, address: null });
    return Promise.resolve(null);
  });
  post.mockImplementation((path: string) =>
    path === "/v1/email/forward" ? Promise.resolve(FWD) : Promise.resolve(null),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <EmailConnectCard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  patch.mockReset();
});

describe("forwarding off", () => {
  it("hides the choice and never asks for an address", async () => {
    renderCard({ on: false });
    const list = await screen.findByRole("list", { name: "Email providers" });
    expect(within(list).queryByText("Forward your job emails")).toBeNull();
    expect(get).not.toHaveBeenCalledWith("/v1/email/forward");
  });
});

describe("forwarding on", () => {
  it("shows the choice first, with no password", async () => {
    renderCard({ on: true });
    const list = await screen.findByRole("list", { name: "Email providers" });
    const first = within(list).getAllByRole("button")[0];
    expect(first.textContent).toContain("Forward your job emails");
    expect(first.textContent).toContain("Any email, no password");
  });

  it("makes the address, with Copy, steps for each app and the last email line", async () => {
    const user = userEvent.setup();
    renderCard({ on: true });
    await user.click((await screen.findAllByRole("button", { name: /^Forward your job emails/ }))[0]);
    await user.click(await screen.findByRole("button", { name: "Get my address" }));
    expect(post).toHaveBeenCalledWith("/v1/email/forward", {});
    expect(await screen.findByDisplayValue(ADDRESS)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
    expect(screen.getByText("No email yet. Forward one job email to try it.")).toBeInTheDocument();

    const apps = screen.getByRole("group", { name: "Your email" });
    for (const name of ["Gmail", "Outlook / Hotmail", "Yahoo", "Proton"])
      expect(within(apps).getByRole("button", { name })).toBeInTheDocument();
    expect(screen.getByLabelText("Gmail steps").textContent).toMatch(/Forwarding and POP\/IMAP/);
    await user.click(within(apps).getByRole("button", { name: "Outlook / Hotmail" }));
    expect(screen.getByLabelText("Outlook / Hotmail steps").textContent).toMatch(/Rules/);
    await user.click(within(apps).getByRole("button", { name: "Proton" }));
    expect(screen.getByLabelText("Proton steps").textContent).toMatch(/Forward/);
  });

  it("copies the address", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    renderCard({ on: true, forward: FWD });
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.click(await screen.findByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith(ADDRESS);
  });

  it("shows the address straight away once made, with the last email and a Gmail code", async () => {
    renderCard({
      on: true,
      forward: {
        ...FWD,
        last_received_at: new Date().toISOString(),
        last_result: "confirmation",
        received_count: 1,
        confirm_code: "912345678",
        confirm_link: "https://mail-settings.google.com/mail/vf-invented",
      },
    });
    expect(await screen.findByDisplayValue(ADDRESS)).toBeInTheDocument();
    expect(screen.getByText(/Last email received: Today/)).toBeInTheDocument();
    expect(screen.getByText("912345678")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open the confirm link/ })).toHaveAttribute(
      "href",
      "https://mail-settings.google.com/mail/vf-invented",
    );
  });

  it("says forwarded emails always wait, with no auto-move switch", async () => {
    renderCard({ on: true, forward: FWD });
    expect(await screen.findByText("Forwarded emails always wait for you to OK them.")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("never links a confirm page that isn't Gmail's own, but still shows the code", async () => {
    renderCard({
      on: true,
      forward: { ...FWD, confirm_code: "912345678", confirm_link: "https://sites.google.com/view/invented" },
    });
    expect(await screen.findByText("912345678")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Open the confirm link/ })).toBeNull();
  });

  it("Outlook offers forwarding instead of a dead end", async () => {
    const user = userEvent.setup();
    renderCard({ on: true });
    await user.click(await screen.findByRole("button", { name: /Outlook \/ Hotmail/ }));
    await user.click(screen.getByRole("button", { name: "Forward your job emails" }));
    expect(await screen.findByRole("button", { name: "Get my address" })).toBeInTheDocument();
  });
});
