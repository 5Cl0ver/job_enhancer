import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { mockApp } from "./mockApp";

/**
 * Spec 082 C, seen in a browser: every Find screen (For you, Search, Bots
 * with the boards on and a check waiting, the one-time note, Past runs,
 * Claude's page, New bot, Edit bot, a bot run) at 390x844 and 1440x900,
 * with no horizontal scroll. Invented data only. Pictures land in
 * LOOK_SHOTS (or test-results/find-082c).
 *
 * Run: npx playwright test -c playwright.mock.config.ts find-082c
 */

const OUT = process.env.LOOK_SHOTS || join("test-results", "find-082c");
mkdirSync(OUT, { recursive: true });

const USER = "00000000-0000-4000-8000-000000000001";
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const later = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

const TRACK = {
  id: "t1",
  name: "IT Support",
  target_titles: ["IT Support Specialist", "Help Desk Technician"],
  key_skills: ["Windows", "Active Directory"],
  skip_rules: { degree_only: false, max_years: null, exclude: [] },
  min_pay: null,
  levels: ["entry", "mid"],
  level_words: { too_senior: [], fine: [] },
  resume_id: "r1",
  resume_filename: "pat-example.pdf",
  notes: null,
  sort_order: 0,
  job_count: 3,
  created_at: ago(400),
  updated_at: ago(400),
};

const finding = (n: number, over: Record<string, unknown>) => ({
  id: `f${n}`,
  run_id: "run1",
  run_name: "Help desk near home",
  track_id: "t1",
  source: "greenhouse",
  search_title: null,
  title: "Service Desk Analyst",
  company: "Blue Harbor Credit Union",
  location: "Portland, OR",
  level: "mid",
  years_asked: null,
  posted: "2 days ago",
  salary_min: 52000,
  salary_max: 61000,
  salary_period: "yearly",
  url: `https://jobs.example.com/${n}`,
  fit: 8,
  claude_fit: null,
  band: "best",
  min_fit: 6,
  why_fit: "",
  gaps: "",
  why_list: [],
  gap_list: [],
  app_note: null,
  status: "new",
  outcome: "picked",
  facts_from: "copy",
  can_save: true,
  saved_job_id: null,
  job_listing_id: null,
  driver: "bot",
  ai_note: null,
  found_at: ago(2),
  ...over,
});

const FINDINGS = [
  finding(1, {
    why_list: ["Title matches Help Desk Technician", "Has 4 of 5 key skills: Windows, Active Directory", "Posted 2 days ago"],
    gap_list: ["Asks 3+ years; you have 2"],
  }),
  finding(2, {
    title: "Desktop Support Technician I",
    company: "Cascade Medical Group",
    location: "Hillsboro, OR",
    salary_min: null,
    salary_max: null,
    fit: 7,
    why_list: ["Title matches IT Support", "Near you: 9 mi"],
    gap_list: [],
  }),
  finding(3, {
    title: "IT Field Technician",
    company: "Willamette Schools",
    location: "Salem, OR",
    fit: 5,
    band: "possible",
    run_name: "Claude searches for me",
    driver: "claude",
    why_list: ["Same work as your Help Desk Technician"],
    gap_list: ["Your résumé covers 0 of the 2 skills", "Place unclear"],
  }),
  finding(4, { title: "Inside Sales Representative", company: "Northwind Supply", fit: 2, band: "long_shot", why_list: [], gap_list: ["No title match"] }),
];

function bot(over: Record<string, unknown> = {}) {
  return {
    id: "b1",
    name: "Help desk near home",
    resume_track_id: "t1",
    titles: ["Help Desk Technician", "IT Support Specialist"],
    place: { text: "Portland, OR" },
    radius: 25,
    radius_unit: "mi",
    remote: "any",
    min_pay: null,
    effective: undefined,
    posted_within_days: 7,
    sources: { feeds: true, apis: true, indeed: true, ziprecruiter: false, linkedin: false },
    sources_view: [
      { key: "feeds", label: "Company job lists", where: "anywhere", on: true, needs_you: false },
      { key: "apis", label: "Job APIs", where: "anywhere", on: true, needs_you: false },
      { key: "indeed", label: "Indeed", where: "computer", on: true, needs_you: true },
    ],
    limits: {},
    schedule: { mode: "weekdays", time: "08:00", tz: "America/Los_Angeles" },
    paused: false,
    rules: { exclude: [], skip_companies: [], dismissed: [] },
    status: "sleeping",
    next_run_at: later(14),
    last_run: { id: "run1", status: "done", started_at: ago(3), finished_at: ago(2), found: 40, kept: 7, for_you: 6, great: 2, note: null },
    created_at: ago(400),
    updated_at: ago(3),
    ...over,
  };
}

async function seed(page: Page, opts: { boards?: boolean; notice?: boolean; boost?: boolean } = {}) {
  await page.addInitScript(() => localStorage.setItem("theme", "light"));
  const api = await mockApp(page);
  const json = (body: unknown) => (r: { fulfill: (o: { json: unknown }) => Promise<void> }) => r.fulfill({ json: body });
  api.on("GET", /^\/v1\/users\/me$/, json({ id: USER, email: "pat.example@example.com", name: "Pat Example", role: "user", follow_up_days: 7 }));
  api.on("GET", /^\/v1\/onboarding$/, json({ welcome: { step: 3, done: true }, checklist_hidden: true, items: [], required_done: 2, required_total: 2 }));
  api.on("GET", /^\/v1\/attention$/, json({ tasks_open: 0, tasks_overdue: 0, email_review: 0, scout_review: 3, bugs_new: 0 }));
  api.on("GET", /^\/v1\/scout\/findings$/, json({
    items: FINDINGS,
    counts: { best: 2, possible: 1, long_shot: 1, new: 4, new_for_you: 3, saved: 5, passed: 2, hidden: 7 },
    next: null,
  }));
  api.on("GET", /^\/v1\/scout\/tracks$/, json([TRACK]));
  api.on("GET", /^\/v1\/bots$/, json([bot(), bot({ id: "b2", name: "Remote IT", titles: ["IT Support Specialist"], place: null, remote: "only", sources: { feeds: true, apis: true, indeed: false, ziprecruiter: false, linkedin: false }, sources_view: [
    { key: "feeds", label: "Company job lists", where: "anywhere", on: true, needs_you: false },
    { key: "apis", label: "Job APIs", where: "anywhere", on: true, needs_you: false },
  ], last_run: null, schedule: { mode: "daily", time: "07:00" } })]));
  api.on("GET", /^\/v1\/bots\/health$/, json([
    { site: "greenhouse", status: "ok", last_ok_at: ago(2), last_problem_at: null, problem: null, failures_in_row: 0, waiting_since: null },
    { site: "indeed", status: "needs_you", last_ok_at: ago(30), last_problem_at: ago(2), problem: null, failures_in_row: 1, waiting_since: ago(2) },
  ]));
  api.on("GET", /^\/v1\/bots\/b1\/offers$/, json([]));
  api.on("GET", /^\/v1\/bots\/b2\/offers$/, json([]));
  api.on("GET", /^\/v1\/me\/smart-boost$/, json({
    on: !!opts.boost,
    consented_at: null,
    caps_left: { titles: 3, look: 10, answer: 5, reword: 5, suggest: 5, letter: 3 },
    caps: { titles: 3, look: 10, answer: 5, reword: 5, suggest: 5, letter: 3 },
    exempt: false,
    writing_on: true,
    available: true,
    browser_boards: !!opts.boards,
    browser_boards_notice: !!opts.notice,
  }));
  api.on("GET", /^\/v1\/scout\/runs\/last$/, json({
    id: "cr1", driver: "claude", name: "IT Support · Portland", track_name: "IT Support", status: "done", created_at: ago(30), finished_at: ago(29),
    target: 10, counts: { picked: 1, saved: 3, skipped: 0, below_bar: 1, duplicate: 0, waiting_for_copy: 0, no_copy: 0 },
  }));
  api.on("GET", /^\/v1\/saved-searches\/matches$/, json({ total_new: 0, matches: [] }));
  api.on("GET", /^\/v1\/notify\/prefs$/, json({ time: "08:00", tz: "America/Los_Angeles", push_on: false, email_on: false, push_ready: false, email_ready: false, vapid_key: null, devices: 0 }));
  api.on("GET", /^\/v1\/usage$/, json({ exempt: false, resets_at: later(10), kinds: { live_search: { used: 1, limit: 5, left: 4, on: true } }, shared: {} }));
  api.on("GET", /^\/v1\/jobs\/$/, json({
    results: [
      { id: "j1", external_id: "x1", source: "adzuna", title: "IT Support Specialist II", company: "Harbor Credit Union", location: "Portland, OR", is_remote: false, workplace: "hybrid", description: "", salary_min: 28, salary_max: 32, salary_period: "hourly", currency: "USD", job_type: null, apply_url: "https://jobs.example.com/j1", posted_at: ago(48), is_expired: false, created_at: ago(48), place_unclear: false },
      { id: "j2", external_id: "x2", source: "jsearch", title: "Help Desk Analyst", company: "Northstar Logistics", location: "Multiple locations", is_remote: false, workplace: "onsite", description: "", salary_min: null, salary_max: null, salary_period: null, currency: "USD", job_type: null, apply_url: "https://jobs.example.com/j2", posted_at: ago(96), is_expired: false, created_at: ago(96), place_unclear: true },
    ],
    meta: { page: 1, page_size: 20, total: 2, total_pages: 1 },
    country: "US",
  }));
  api.on("GET", /^\/v1\/users\/me\/looking-for$/, json({
    min_pay: null, search_place: null, search_radius: 25, search_radius_unit: "mi", remote_rule: "any",
    avoid_words: [], skip_companies: [], address_place: { text: "Portland, OR" }, place: { text: "Portland, OR", country: "US" },
    pay_words: null, where_words: "Portland, OR (US), within 25 mi, or remote", skills: [],
  }));
  api.on("GET", /^\/v1\/bots\/title-suggestions$/, json({
    titles: [
      { title: "IT Support Specialist", why: "Your last job", occupation: null },
      { title: "Help Desk Analyst", why: "Same work, another name", occupation: null },
      { title: "Desktop Support Technician", why: "Related work at your level", occupation: null },
    ],
    place: { text: "Portland, OR" }, currency: "USD", resume: { id: "r1", filename: "pat-example.pdf", master: true }, years: 2,
  }));
  api.on("GET", /^\/v1\/bots\/runs\/run1$/, json({
    id: "run1", bot_id: "b1", name: "Help desk near home", status: "done", note: null, started_at: ago(3), finished_at: ago(2),
    found: 40, opened: 12, kept: 6, great: 2, dropped: [{ reason: "too_far", label: "Too far", count: 9, stored: 9 }],
    by_source: { greenhouse: { found: 20, kept: 4 } }, orders: [], needs_you: [],
  }));
  api.on("GET", /^\/v1\/extension\/latest$/, json({ version: "0.81.0", notes: "", published_at: ago(24), sha256: null, download_url: "https://example.com/jc.zip" }));
  return api;
}

async function shot(page: Page, name: string, width: number) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  // No sideways scroll on any width (SC-005).
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(wide, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
  await page.screenshot({ path: join(OUT, `${name}-${width}.png`), fullPage: true });
}

for (const width of [390, 1440]) {
  const size = { width, height: width > 800 ? 900 : 844 };

  test(`for you @${width}`, async ({ page }) => {
    await page.setViewportSize(size);
    await seed(page, { boost: true });
    await page.goto("/find");
    await expect(page.getByTestId("for-you-line")).toContainText("3 new");
    await expect(page.getByTestId("second-look")).toBeVisible();
    await shot(page, "1-for-you", width);
    await page.getByRole("button", { name: /^Filter/ }).click();
    await page.getByRole("button", { name: /Long shots/ }).click();
    await shot(page, "1b-for-you-filter-longshots", width);
  });

  test(`for you, one bot @${width}`, async ({ page }) => {
    await page.setViewportSize(size);
    await seed(page);
    await page.goto("/find/results?from=b1&status=new");
    await page.getByRole("button", { name: /^Filter/ }).click();
    await shot(page, "1c-for-you-one-bot", width);
  });

  test(`search @${width}`, async ({ page }) => {
    await page.setViewportSize(size);
    await seed(page);
    await page.goto("/find/boards?q=help+desk&page=1");
    await expect(page.getByTestId("search-country")).toContainText("US");
    await shot(page, "2-search", width);
  });

  test(`bots, boards on, a check waiting @${width}`, async ({ page }) => {
    await page.setViewportSize(size);
    // The computer has Job Catcher (it answers "version"); the phone doesn't.
    if (width > 800)
      await page.addInitScript(() => {
        (window as unknown as { chrome: unknown }).chrome = {
          runtime: {
            lastError: undefined,
            sendMessage: (_id: string, _msg: unknown, cb: (r: unknown) => void) =>
              setTimeout(() => cb({ version: "0.81.0", browser: "Chrome" }), 5),
          },
        };
      });
    await seed(page, { boards: true });
    await page.goto("/find/bots");
    await expect(page.getByRole("region", { name: "Job boards in your browser" })).toBeVisible();
    if (width > 800) await expect(page.getByRole("link", { name: "1 · Open Indeed" })).toBeVisible();
    else await expect(page.getByText(/Open Job Enhancer on the computer that has Job Catcher/)).toBeVisible();
    await shot(page, "3-bots-boards-on", width);
  });

  test(`bots, boards off, the note @${width}`, async ({ page }) => {
    await page.setViewportSize(size);
    await seed(page, { notice: true });
    await page.goto("/find/bots");
    await expect(page.getByRole("status", { name: "Job boards note" })).toBeVisible();
    await shot(page, "4-bots-note", width);
  });

  test(`past runs and Claude @${width}`, async ({ page }) => {
    await page.setViewportSize(size);
    await seed(page);
    await page.goto("/find/history");
    await shot(page, "5-past-runs", width);
    await page.goto("/find/claude");
    await shot(page, "6-claude", width);
  });

  test(`new bot @${width}`, async ({ page }) => {
    await page.setViewportSize(size);
    await seed(page);
    await page.goto("/bots/new");
    await page.getByRole("button", { name: /^IT Support/ }).first().click();
    await expect(page.getByRole("button", { name: "Start bot" })).toBeEnabled();
    await shot(page, "7-new-bot", width);
    await page.getByRole("button", { name: /^Where/ }).click();
    await shot(page, "7b-new-bot-where-open", width);
    await page.getByRole("button", { name: "Job boards in your browser" }).click();
    await shot(page, "7c-new-bot-boards-in-place", width);
  });

  test(`edit bot and a run @${width}`, async ({ page }) => {
    await page.setViewportSize(size);
    await seed(page, { boards: true });
    await page.goto("/bots/b1/edit");
    await expect(page.getByRole("button", { name: "Save" })).toBeVisible();
    await shot(page, "8-edit-bot", width);
    await page.goto("/bots/runs/run1?tab=results");
    await shot(page, "9-bot-run", width);
  });
}
