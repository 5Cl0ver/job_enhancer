import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
vi.mock("@/lib/api", () => ({
  api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), delete: vi.fn(), patch: vi.fn(), put: vi.fn() },
  ApiError: class ApiError extends Error {},
  getAccessToken: vi.fn().mockResolvedValue("token"),
  API_BASE: "http://localhost:8000",
}));

import { FillHistoryCard } from "@/components/jobcatcher/FillHistory";
import { fillLine, fillTally, rateLine, systemName, totalsLine, type FillRecord, type FillRollup } from "@/lib/fillHistory";

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const COUNTS = { verified: 23, did_not_stick: 1, invalid: 1, left_unsure: 0, left_for_user: 4, changed_by_user: 1 };
const record = (over: Partial<FillRecord> = {}): FillRecord => ({
  id: crypto.randomUUID(),
  created_at: "2026-12-08T15:42:00Z",
  version: "0.65.0",
  system: "workday",
  host: "acme.wd5.myworkdayjobs.example",
  step_index: 1,
  step_kind: "contact",
  trigger: "press",
  answer_known: 26,
  boxes_seen: 31,
  ...COUNTS,
  ...over,
});
const rollup = (over: Partial<FillRollup> = {}): FillRollup => ({ records: 2, answer_known: 40, boxes_seen: 60, verified_rate: 0.9, ...COUNTS, verified: 36, ...over });
const history = (records: FillRecord[], totals = rollup({ records: records.length })) => ({
  since: "2026-11-08T00:00:00Z",
  records,
  summary: { totals, by_system: [], by_version: [] },
});

beforeEach(() => {
  get.mockReset();
});

describe("fill history, in words", () => {
  it("one fill's line: filled, to check, needed you, you changed", () => {
    expect(fillTally(COUNTS)).toEqual({ filled: 23, toCheck: 2, neededYou: 4, youChanged: 1 });
    expect(fillLine(COUNTS)).toBe("23 filled · 2 to check · 4 needed you · 1 you changed");
    // Left with something to check counts as "to check" too.
    expect(fillLine({ ...COUNTS, left_unsure: 3 })).toContain("5 to check");
  });

  it("the totals for the last 30 days, and the rate only when something was written", () => {
    expect(totalsLine(rollup())).toBe("Last 30 days: 2 fills · 36 filled · 2 to check · 4 needed you · 1 you changed");
    expect(totalsLine(rollup({ records: 1 }))).toContain("1 fill ·");
    expect(totalsLine(rollup({ records: 0 }))).toBe("");
    expect(rateLine(rollup())).toBe("90% of the boxes it had an answer for held it");
    expect(rateLine(rollup({ verified_rate: null, answer_known: 0 }))).toBe("");
  });

  it("names the applicant system; a plain site has none", () => {
    expect(systemName("workday")).toBe("Workday");
    expect(systemName("icims")).toBe("iCIMS");
    expect(systemName("trinet_hire")).toBe("Trinet hire");
    expect(systemName("generic")).toBe("");
  });
});

describe("Fill history card", () => {
  it("lists recent fills newest first as the server sends them, with the totals line", async () => {
    get.mockResolvedValue(
      history([
        record({ host: "boards.greenhouse.example", system: "greenhouse", verified: 12, did_not_stick: 0, invalid: 0, left_for_user: 2, changed_by_user: 0 }),
        record(),
        record({ host: "careers.tidewell.example", system: "generic", version: "0.64.0" }),
      ]),
    );
    wrap(<FillHistoryCard />);
    const rows = await screen.findAllByTestId("fill-history-row");
    expect(get).toHaveBeenCalledWith("/v1/extension/fill-records");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText("boards.greenhouse.example")).toBeInTheDocument();
    expect(within(rows[0]).getByText("12 filled · 0 to check · 2 needed you · 0 you changed")).toBeInTheDocument();
    expect(within(rows[0]).getByText(/Greenhouse · .* · Job Catcher 0\.65\.0/)).toBeInTheDocument();
    expect(within(rows[1]).getByText("23 filled · 2 to check · 4 needed you · 1 you changed")).toBeInTheDocument();
    // A plain site: its domain, the date, the version — no system name.
    expect(within(rows[2]).getByText(/Job Catcher 0\.64\.0/).textContent).not.toMatch(/generic/i);
    const totals = screen.getByTestId("fill-history-totals");
    expect(totals).toHaveTextContent("Last 30 days: 3 fills · 36 filled · 2 to check · 4 needed you · 1 you changed");
    expect(totals).toHaveTextContent("90% of the boxes it had an answer for held it");
  });

  it("no fills yet says so, in plain words", async () => {
    get.mockResolvedValue(history([], rollup({ records: 0, verified_rate: null, answer_known: 0 })));
    wrap(<FillHistoryCard />);
    expect(await screen.findByTestId("fill-history-empty")).toHaveTextContent("No fills in the last 30 days");
    expect(screen.queryByTestId("fill-history-totals")).not.toBeInTheDocument();
  });

  it("a long list shows the first few, with one button for the rest", async () => {
    get.mockResolvedValue(history(Array.from({ length: 11 }, (_, i) => record({ host: `site${i}.example` }))));
    wrap(<FillHistoryCard />);
    expect(await screen.findAllByTestId("fill-history-row")).toHaveLength(8);
    await userEvent.click(screen.getByRole("button", { name: "Show all 11" }));
    expect(screen.getAllByTestId("fill-history-row")).toHaveLength(11);
    await userEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(screen.getAllByTestId("fill-history-row")).toHaveLength(8);
  });

  it("the app can't be reached: says so, never an empty list that looks like no fills", async () => {
    get.mockRejectedValue(new Error("offline"));
    wrap(<FillHistoryCard />);
    expect(await screen.findByText(/Couldn't load your fill history/)).toBeInTheDocument();
    expect(screen.queryByTestId("fill-history-empty")).not.toBeInTheDocument();
  });
});
