/** Connect any email the simple way (spec 051 US5): a picker from the
 * server's one list, each provider's own numbered steps, and an honest line
 * for Outlook and Proton instead of a form that would fail. Invented data. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    patch: vi.fn(),
    delete: vi.fn(),
  },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { EmailConnectCard } from "@/components/settings/EmailConnectCard";

const steps = (who: string) => [`Step one for ${who}.`, `Step two for ${who}.`, `Step three for ${who}.`];
const PROVIDERS = [
  {
    provider: "gmail",
    name: "Gmail",
    connect_method: "app_password",
    imap_host: "imap.gmail.com",
    imap_port: 993,
    order: 1,
    steps: steps("Gmail"),
    app_password_url: "https://myaccount.google.com/apppasswords",
    link_text: "Open Google App passwords",
    note: "Work or school Gmail may block app passwords.",
  },
  {
    provider: "yahoo",
    name: "Yahoo / AOL",
    connect_method: "app_password",
    imap_host: "imap.mail.yahoo.com",
    imap_port: 993,
    order: 2,
    steps: steps("Yahoo"),
    app_password_url: "https://login.yahoo.com/account/security",
  },
  {
    provider: "icloud",
    name: "iCloud",
    connect_method: "app_password",
    imap_host: "imap.mail.me.com",
    imap_port: 993,
    order: 3,
    steps: steps("iCloud"),
    app_password_url: "https://account.apple.com/account/manage",
  },
  { provider: "imap", name: "Other email", connect_method: "app_password", imap_host: "", imap_port: 993, order: 4, steps: steps("Other"), needs_host: true },
  {
    provider: "outlook",
    name: "Outlook / Hotmail",
    connect_method: "not_yet",
    imap_host: "",
    imap_port: 993,
    order: 5,
    steps: [],
    note: "Not yet: Microsoft needs a sign-in we haven't added. Forward job emails to a Gmail or Yahoo you connect.",
  },
  {
    provider: "proton",
    name: "Proton",
    connect_method: "forward",
    imap_host: "",
    imap_port: 993,
    order: 6,
    steps: [],
    note: "Proton can't be read from a server. Forward job emails to a Gmail or Yahoo you connect.",
  },
];

function renderCard() {
  get.mockImplementation((path: string) => {
    if (path === "/v1/email/account") return Promise.resolve(null);
    if (path === "/v1/email/providers") return Promise.resolve(PROVIDERS);
    return Promise.resolve(null);
  });
  post.mockResolvedValue({ id: "a1", email_address: "casey@example.org", provider: "gmail", status: "connected" });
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
});

describe("email picker (051 US5)", () => {
  it("lists the providers from the server, in order", async () => {
    renderCard();
    const list = await screen.findByRole("list", { name: "Email providers" });
    expect(within(list).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "GGmail",
      "YYahoo / AOL",
      "iiCloud",
      "OOther email",
      "OOutlook / HotmailNot yet",
      "PProtonForward to an email you connect",
    ]);
  });

  it.each(["Gmail", "Yahoo / AOL", "iCloud"])("%s shows its own numbered steps, link and fields", async (name) => {
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole("button", { name: new RegExp(`^${name.replace("/", "\\/")}`) }));
    const who = name.split(" ")[0];
    const list = screen.getByRole("list", { name: `${name} steps` });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual(steps(who).map((t, i) => `${i + 1}${t}`));
    const p = PROVIDERS.find((x) => x.name === name)!;
    expect(screen.getByRole("link", { name: new RegExp(p.link_text ?? "Make an app password") })).toHaveAttribute(
      "href",
      p.app_password_url,
    );
    expect(screen.getByLabelText("Email address")).toBeInTheDocument();
    expect(screen.getByLabelText("App password")).toBeInTheDocument();
    expect(screen.queryByLabelText("IMAP server")).not.toBeInTheDocument();
  });

  it("connects Gmail over the same secure path, naming the pick", async () => {
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole("button", { name: /Gmail/ }));
    expect(screen.getByText(/Work or school Gmail may block/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Email address"), "casey@example.org");
    await user.type(screen.getByLabelText("App password"), "abcd efgh ijkl mnop");
    await user.click(screen.getByRole("button", { name: "Connect" }));
    expect(post).toHaveBeenCalledWith("/v1/email/connect", {
      email_address: "casey@example.org",
      app_password: "abcd efgh ijkl mnop",
      imap_host: undefined,
      imap_port: undefined,
      provider: "gmail",
    });
  });

  it("Other email asks for the server", async () => {
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole("button", { name: /Other email/ }));
    expect(screen.getByLabelText("IMAP server")).toBeInTheDocument();
    expect(screen.getByLabelText("Port")).toBeInTheDocument();
  });

  it.each([
    ["Outlook / Hotmail", /Microsoft needs a sign-in we haven't added/],
    ["Proton", /Forward job emails to a Gmail or Yahoo you connect/],
  ])("%s is honest: one line and the alternative, no form", async (name, line) => {
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole("button", { name: new RegExp(`^${name.replace("/", "\\/")}`) }));
    const region = screen.getByRole("region", { name });
    expect(within(region).getByText(line)).toBeInTheDocument();
    expect(screen.queryByLabelText("App password")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Pick another email/ }));
    expect(await screen.findByRole("list", { name: "Email providers" })).toBeInTheDocument();
  });
});
