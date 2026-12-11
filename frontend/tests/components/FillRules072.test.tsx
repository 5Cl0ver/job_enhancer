import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const put = vi.fn();

vi.mock("@/lib/api", () => ({
  api: {
    get: (...a: unknown[]) => get(...a),
    put: (...a: unknown[]) => put(...a),
  },
  ApiError: class extends Error {},
}));

import { FillRulesCard, statsSay } from "@/components/admin/FillRulesCard";

const VIEW = {
  version: "2026.12.11-1",
  etag: '"abc"',
  shipped_enabled: true,
  enabled: true,
  serving: true,
  disabled_ids: [],
  blocked_votes: [],
  votes: [
    {
      key: `${"a".repeat(64)}::github_url`,
      system: "ashby",
      label_sha: "a".repeat(64),
      options_sha: "",
      kind: "text",
      meaning: "github_url",
      yes: 4,
      no: 0,
      promoted: true,
      why: "",
    },
    {
      key: `${"b".repeat(64)}::city`,
      system: "generic",
      label_sha: "b".repeat(64),
      options_sha: "",
      kind: "text",
      meaning: "city",
      yes: 2,
      no: 0,
      promoted: false,
      why: "too_few",
    },
  ],
  rules: [
    {
      id: "acme-code",
      system: "acme_ats",
      meaning: "github_url",
      label: "where is your code",
      kind: "text",
      override: false,
      disabled: false,
      stats: { verified: 3, changed_by_user: 1 },
    },
  ],
};

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <FillRulesCard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  put.mockReset();
});

describe("Job Catcher rules (072 D1)", () => {
  it("shows the version, each rule and how its fills went", async () => {
    get.mockResolvedValue(VIEW);
    renderCard();
    expect(await screen.findByText("where is your code")).toBeInTheDocument();
    expect(screen.getByText(/Version 2026\.12\.11-1/)).toBeInTheDocument();
    expect(screen.getByText(/acme_ats · text → github_url · 3 filled right · 1 changed by the user/)).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith("/v1/admin/fill-rules");
  });

  it("turns one rule off, keeping the map on", async () => {
    get.mockResolvedValue(VIEW);
    put.mockResolvedValue({ ...VIEW, disabled_ids: ["acme-code"] });
    renderCard();
    fireEvent.click(await screen.findByRole("switch", { name: 'Use the rule "where is your code"' }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith("/v1/admin/fill-rules", { enabled: true, disabled_ids: ["acme-code"] }),
    );
  });

  it("turns the whole map off", async () => {
    get.mockResolvedValue(VIEW);
    put.mockResolvedValue({ ...VIEW, enabled: false, serving: false });
    renderCard();
    fireEvent.click(await screen.findByRole("switch", { name: "Use shared rules" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith("/v1/admin/fill-rules", { enabled: false, disabled_ids: [] }));
  });

  it("shows meaning votes as hashes and counts, and blocks one (072 D4)", async () => {
    get.mockResolvedValue(VIEW);
    put.mockResolvedValue(VIEW);
    renderCard();
    expect(await screen.findByText("ashby · text → github_url")).toBeInTheDocument();
    expect(screen.getByText(/Served · 4 yes, 0 changed/)).toBeInTheDocument();
    expect(screen.getByText(/Waiting for 3 people · 2 yes, 0 changed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Allow the vote aaaaaaaaaaaa → github_url" }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith("/v1/admin/fill-rules", {
        enabled: true,
        disabled_ids: [],
        blocked_votes: [`${"a".repeat(64)}::github_url`],
      }),
    );
  });

  it("says a rule never used yet", () => {
    expect(statsSay({})).toBe("Not used yet");
    expect(statsSay({ verified: 2, did_not_stick: 1 })).toBe("2 filled right · 1 didn't take");
  });
});
