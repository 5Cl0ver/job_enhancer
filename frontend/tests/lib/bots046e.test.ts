import { describe, expect, it } from "vitest";
import {
  type Bot,
  type BotRun,
  botSummary,
  checklist,
  dropFix,
  dropGroups,
  dropsKeptLine,
  freshness,
  healthDots,
  lastRunLine,
  receipt,
  statusPill,
  undoOf,
  whyChips,
} from "@/lib/bots";

const base: Pick<Bot, "titles" | "place" | "radius" | "radius_unit" | "remote" | "schedule"> = {
  titles: ["IT Support"],
  place: { text: "Maplecrest, TX" },
  radius: 25,
  radius_unit: "mi",
  remote: "no",
  schedule: { mode: "weekdays", time: "08:00", tz: "UTC" },
};

function run(over: Partial<BotRun> = {}): BotRun {
  return {
    id: "r1",
    bot_id: "b1",
    name: "IT near home",
    status: "running",
    note: null,
    started_at: "2026-12-01T08:00:00Z",
    finished_at: null,
    found: 42,
    opened: 10,
    kept: 5,
    great: 2,
    dropped: [{ reason: "too_senior", label: "Too senior", count: 6 }],
    by_source: {},
    orders: [],
    needs_you: [],
    ...over,
  };
}

describe("the plain-English bot", () => {
  it("says what it hunts, where and when", () => {
    expect(botSummary(base)).toBe(
      "IT Support within 25 mi of Maplecrest, TX, on-site only, every weekday at 8:00",
    );
    expect(botSummary({ ...base, remote: "any", titles: [] }, "Nursing")).toBe(
      "Nursing within 25 mi of Maplecrest, TX or remote, every weekday at 8:00",
    );
    expect(
      botSummary({ ...base, remote: "only", schedule: { mode: "off" } }),
    ).toBe("IT Support remote only, when you press Start");
  });

  it("shows a status pill and the last run", () => {
    const now = new Date("2026-12-01T06:00:00");
    const at = new Date("2026-12-01T08:00:00").toISOString();
    expect(statusPill({ status: "sleeping", next_run_at: at }, now).label).toBe(
      "Next: 8:00",
    );
    // A board waiting for its check never turns the bot red (spec 082):
    // with the boards on the run is still going; off, the usual pill.
    expect(statusPill({ status: "needs_you", next_run_at: null }, now, true)).toEqual({
      label: "Working",
      tone: "blue",
    });
    expect(statusPill({ status: "needs_you", next_run_at: null }, now)).toEqual({
      label: "Ready",
      tone: "grey",
    });
    expect(statusPill({ status: "needs_you", next_run_at: at }, now).label).toBe("Next: 8:00");
    expect(statusPill({ status: "working", next_run_at: null }).label).toBe("Working");
    expect(statusPill({ status: "paused", next_run_at: null }).label).toBe("Paused");
    expect(
      lastRunLine({
        id: "r",
        status: "done",
        started_at: null,
        finished_at: null,
        found: 40,
        kept: 14,
        great: 3,
        note: null,
      }),
    ).toBe("3 best");
    // Spec 082 C: Best + Possible, never "kept" (it has long shots).
    expect(
      lastRunLine({
        id: "r1",
        status: "done",
        started_at: null,
        finished_at: null,
        found: 40,
        kept: 14,
        for_you: 6,
        great: 2,
        note: null,
      }),
    ).toBe("6 for you · 2 best");
  });
});

describe("site health dots", () => {
  it("one per source on, worst of its sites, with a plain reason", () => {
    const dots = healthDots(
      { feeds: true, apis: true, indeed: true, ziprecruiter: false, linkedin: false },
      [
        { site: "lever", status: "ok", last_ok_at: null, last_problem_at: null, problem: null, failures_in_row: 0, waiting_since: null },
        { site: "jsearch", status: "limit_reached", last_ok_at: null, last_problem_at: null, problem: null, failures_in_row: 0, waiting_since: null },
        { site: "indeed", status: "needs_you", last_ok_at: null, last_problem_at: null, problem: null, failures_in_row: 0, waiting_since: null },
      ],
    );
    expect(dots.map((d) => [d.key, d.tone])).toEqual([
      ["feeds", "green"],
      ["apis", "yellow"],
      ["indeed", "red"],
    ]);
    expect(dots[1].reason).toMatch(/JSearch: Daily limit reached/);
    expect(dots[2].reason).toBe("Wants you to confirm it's you");
  });
});

describe("the live run", () => {
  it("lists each source with its progress", () => {
    const steps = checklist(
      run({
        by_source: {
          "greenhouse:acme": { found: 42, kept: 5 },
          jsearch: { skipped: "this month's free searches are used" },
          adzuna: { error: "timed out" },
        },
        orders: [
          { id: "o1", site: "indeed", title: "IT Support", status: "working", why: null, counts: { pages: 1 }, limits: { page_limit: 3 } },
          { id: "o2", site: "ziprecruiter", title: "", status: "waiting", why: null },
          { id: "o3", site: "linkedin", title: "", status: "queued", why: null },
        ],
      }),
    );
    expect(steps.map((s) => [s.label, s.state, s.text])).toEqual([
      ["Greenhouse · acme", "done", "42 read · 5 new"],
      ["JSearch", "skipped", "Skipped: this month's free searches are used"],
      ["Adzuna", "error", "Couldn't read it (timed out); moved on"],
      ["Indeed · IT Support", "working", "Page 2 of 3"],
      [
        "ZipRecruiter",
        "needs_you",
        "ZipRecruiter wants you to confirm it's you — open it, then press Continue",
      ],
      ["LinkedIn", "waiting", "Waiting its turn — needs Chrome open with Job Catcher"],
    ]);
  });

  it("says it's starting before any source reports", () => {
    expect(checklist(run()).map((s) => s.state)).toEqual(["working"]);
  });

  it("ends with a receipt: what it read, pace and limits", () => {
    const lines = receipt(
      run({
        status: "done",
        finished_at: "2026-12-01T08:00:40Z",
        by_source: { lever: { found: 42 } },
        orders: [
          { id: "o", site: "indeed", title: "", status: "done", why: null, counts: { pages: 3 }, limits: { min_wait_ms_page: 8000 } },
        ],
      }),
      { limits: { indeed: { postings_per_day: 40 } } },
    );
    expect(lines).toEqual([
      "Read 42 jobs from 2 sources; opened 10; kept 5 (2 great).",
      "Filtered out 6, each with its reason.",
      "Took 40 s.",
      "In your browser: 3 pages read at least 8 s apart.",
      "Daily limits: Indeed 40/day.",
    ]);
  });
});

describe("results", () => {
  it("why chips: plus and minus, flags as minus", () => {
    expect(
      whyChips({
        why_fit: "Title matches IT Support; Has 6 of 8 key skills: Windows; Level is above yours (\"Lead\")",
        gaps: "",
        flags: [{ text: "Asks 8+ years; you have 5" }],
      }),
    ).toEqual([
      { text: "Title matches IT Support", plus: true },
      { text: "Has 6 of 8 key skills: Windows", plus: true },
      { text: 'Level is above yours ("Lead")', plus: false },
      { text: "Asks 8+ years; you have 5", plus: false },
    ]);
  });

  it("freshness: hours for today, the company's site first", () => {
    const now = new Date("2026-12-01T10:00:00Z");
    expect(
      freshness({ posted: "today", found_at: "2026-12-01T08:00:00Z", source: "greenhouse" }, now),
    ).toEqual([
      "Posted today · found 2 hours ago",
      "On the company's site — may not be on LinkedIn yet",
    ]);
    expect(freshness({ posted: "3 days ago", found_at: "x", source: "adzuna" }, now)).toEqual([
      "Posted 3 days ago",
    ]);
  });
});

describe("the Filtered-out bin", () => {
  const bot = {
    min_pay: { amount: 50000, currency: "USD", period: "year" as const },
    radius: 25,
    radius_unit: "mi" as const,
    remote: "no" as const,
  };

  it("offers the one tap that would have kept a job", () => {
    expect(dropFix({ reason: "too_senior", detail: { word: "Lead" }, title: "" }, bot, "IT Support")).toEqual({
      label: "Allow “Lead” titles for IT Support",
      rule: { kind: "allow_level_word", value: "Lead" },
    });
    const pay = dropFix({ reason: "pay_too_low", detail: { yearly_top: 41600 }, title: "" }, bot);
    expect(pay?.rule).toEqual({ kind: "min_pay", amount: 41600 });
    expect(pay?.label).toMatch(/^Lower minimum pay to \$41,600 a year$/);
    expect(
      dropFix(
        { reason: "pay_too_low", detail: { yearly_top: 41600 }, title: "" },
        { ...bot, min_pay: { amount: 25, currency: "USD", period: "hour" } },
      )?.rule,
    ).toEqual({ kind: "min_pay", amount: 20 });
    expect(dropFix({ reason: "too_far", title: "" }, bot)?.rule).toEqual({ kind: "radius", amount: 50 });
    expect(dropFix({ reason: "excluded", detail: { word: "contract" }, title: "" }, bot)?.rule).toEqual({
      kind: "unexclude_word",
      value: "contract",
    });
    expect(dropFix({ reason: "repeat", title: "" }, bot)).toBeNull();
  });

  it("groups by the run's counts, biggest first; empty ones left out", () => {
    const r = (reason: string, count: number) => ({ reason, label: reason, count, stored: count });
    expect(dropGroups([r("a", 1), r("b", 2), r("c", 0)]).map((g) => [g.reason, g.count])).toEqual([
      ["b", 2],
      ["a", 1],
    ]);
  });

  it("says when fewer are kept than were counted (050 C)", () => {
    expect(dropsKeptLine({ count: 5, stored: 5 })).toBeNull();
    expect(dropsKeptLine({ count: 5 })).toBeNull();
    expect(dropsKeptLine({ count: 400, stored: 300 })).toBe("Showing 300 of 400: the rest were only counted.");
    expect(dropsKeptLine({ count: 7, stored: 0 })).toBe("7 counted: they're no longer kept to look at.");
  });
});

describe("undo after a one-tap rule change", () => {
  const bot = {
    min_pay: { amount: 50000, currency: "USD", period: "year" as const },
    radius: null,
    remote: "no" as const,
    titles: [],
    rules: { exclude: ["contract"], skip_companies: [], dismissed: [] },
  };
  const track = {
    level_words: { too_senior: ["Lead"], fine: [] },
    skip_rules: { degree_only: false, max_years: null, exclude: ["Contract", "Intern"] },
  };

  it("puts back the previous values", () => {
    expect(undoOf({ kind: "min_pay", amount: 40000 }, bot)).toEqual({
      rule: { kind: "min_pay", amount: 50000 },
    });
    expect(undoOf({ kind: "min_pay", amount: 0 }, { ...bot, min_pay: null })).toEqual({
      rule: { kind: "min_pay", amount: 0 },
    });
    expect(undoOf({ kind: "radius", amount: 50 }, bot)).toEqual({
      rule: { kind: "radius", amount: 25 },
    });
    expect(undoOf({ kind: "remote", value: "any" }, bot)).toEqual({
      rule: { kind: "remote", value: "no" },
    });
    expect(undoOf({ kind: "add_title", value: "Help Desk" }, bot)).toEqual({
      bot: { titles: [] },
    });
    expect(undoOf({ kind: "allow_level_word", value: "Lead" }, bot, track)).toEqual({
      track: { level_words: { too_senior: ["Lead"], fine: [] } },
    });
    expect(undoOf({ kind: "unexclude_word", value: "contract" }, bot, track)).toEqual({
      rule: { kind: "exclude_word", value: "contract" },
      track: { skip_rules: track.skip_rules },
    });
    expect(undoOf({ kind: "allow_level_word", value: "Lead" }, bot, null)).toBeNull();
  });
});
