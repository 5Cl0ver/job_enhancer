import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { mockApp } from "./mockApp";

/**
 * The look sweep (spec 061): the main pages at phone (390px) and computer
 * (1280px) width, in light and dark, with invented data. Each page must load
 * without a crash; a full-page picture of each lands in LOOK_SHOTS (or
 * test-results/look) to compare against the mockups.
 *
 * Run: npx playwright test -c playwright.mock.config.ts look-sweep
 */

const OUT = process.env.LOOK_SHOTS || join("test-results", "look");
mkdirSync(OUT, { recursive: true });

const USER = "00000000-0000-4000-8000-000000000001";
const now = new Date().toISOString();
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

const STAGES = ["Interested", "Applied", "Phone Screen", "Interview", "Offer", "Rejected"].map((name, i) => ({
  id: `00000000-0000-4000-8000-0000000005${String(i).padStart(2, "0")}`,
  name,
  color: null,
  sort_order: i,
  is_default: i === 0,
}));

function listing(n: number, title: string, company: string, location: string) {
  return {
    id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`,
    external_id: `x${n}`,
    source: "manual",
    title,
    company,
    location,
    is_remote: false,
    description:
      "You'll be the first call for staff across two clinics: setting up laptops, fixing printers and phones, and keeping accounts tidy.",
    salary_min: 26,
    salary_max: 30,
    salary_period: "hour",
    currency: "USD",
    job_type: null,
    apply_url: `https://jobs.example.com/${n}`,
    posted_at: day(3),
    is_expired: false,
    created_at: day(5),
  };
}

function saved(n: number, stage: number, l: ReturnType<typeof listing>) {
  return {
    id: `00000000-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`,
    user_id: USER,
    job_listing_id: l.id,
    collection_id: null,
    pipeline_stage_id: STAGES[stage].id,
    track_id: null,
    resume_id: null,
    cover_letter_id: null,
    notes: null,
    applied_at: stage >= 1 ? day(2) : null,
    last_stage_change: day(n),
    is_archived: false,
    flagged_for_research: false,
    emailed_at: null,
    created_at: day(6),
    updated_at: day(n),
    job_listing: l,
  };
}

const LISTINGS = [
  listing(1, "IT Support Specialist", "Brightline Health", "Portland, OR"),
  listing(2, "Frontend Developer", "Northwind Labs", "Remote"),
  listing(3, "Help Desk Analyst", "Summit County", "Salem, OR"),
];
const SAVED = [saved(1, 1, LISTINGS[0]), saved(2, 3, LISTINGS[1]), saved(3, 0, LISTINGS[2])];

async function seed(page: Page, theme: "light" | "dark", welcomeDone = true) {
  await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
  const api = await mockApp(page);
  api.on("GET", /^\/v1\/users\/me$/, (r) =>
    r.fulfill({ json: { id: USER, email: "pat.example@example.com", name: "Pat Example", role: "user", follow_up_days: 7 } }),
  );
  api.on("GET", /^\/v1\/onboarding$/, (r) =>
    r.fulfill({
      json: {
        welcome: { step: welcomeDone ? 3 : 0, done: welcomeDone },
        checklist_hidden: false,
        items: [
          { key: "resume", done: true, required: true },
          { key: "profile", done: true, required: true },
          { key: "job_catcher", done: false, required: true },
          { key: "email", done: false, required: false },
        ],
        required_done: 2,
        required_total: 3,
      },
    }),
  );
  api.on("GET", /^\/v1\/attention$/, (r) =>
    r.fulfill({ json: { tasks_open: 0, tasks_overdue: 0, email_review: 1, scout_review: 2, bugs_new: 0 } }),
  );
  api.on("GET", /^\/v1\/notify\/today$/, (r) =>
    r.fulfill({
      json: {
        headline: "2 new jobs",
        counts: { new: 2, great: 1, filtered: 0, to_review: 2 },
        needs_you: [],
        top: [
          {
            id: "f1",
            title: "Desktop Support Technician",
            company: "Cascade Medical",
            fit: 92,
            band: "great",
            source: "indeed",
            why: ["Asks for Windows and ticketing, both on your Main résumé"],
            location: "Portland, OR",
            url: "https://jobs.example.com/f1",
          },
          {
            id: "f2",
            title: "IT Support Specialist II",
            company: "Harbor Credit Union",
            fit: 87,
            band: "good",
            source: "linkedin",
            why: ["Pays above your minimum"],
            location: "Remote",
            url: "https://jobs.example.com/f2",
          },
        ],
      },
    }),
  );
  api.on("GET", /^\/v1\/actions\/needs-you$/, (r) =>
    r.fulfill({
      json: {
        count: 1,
        items: [{ kind: "email", title: "1 email update", detail: "Northwind Labs invited you to interview.", count: 1 }],
      },
    }),
  );
  api.on("GET", /^\/v1\/pipeline-stages\/$/, (r) => r.fulfill({ json: STAGES }));
  api.on("GET", /^\/v1\/saved-jobs\/$/, (r) => r.fulfill({ json: SAVED }));
  for (const l of LISTINGS) api.on("GET", new RegExp(`^/v1/jobs/${l.id}$`), (r) => r.fulfill({ json: l }));
  api.on("GET", /^\/v1\/email\/account$/, (r) => r.fulfill({ json: null }));
  api.on("GET", /^\/v1\/apply\/runs\/open$/, (r) => r.fulfill({ json: null }));
  api.on("GET", /^\/v1\/email\/scan-runs\/latest$/, (r) => r.fulfill({ json: null }));
  api.on("GET", /^\/v1\/email\/updates$/, (r) =>
    r.fulfill({ json: { state: "new", group: "scan", new_count: 0, groups: [], has_more: false } }),
  );
  api.on("GET", /^\/v1\/extension\/latest$/, (r) =>
    r.fulfill({
      json: { version: "0.65.0", notes: "", published_at: now, sha256: null, download_url: "https://example.com/jc.zip" },
    }),
  );
  api.on("GET", /^\/v1\/extension\/installs$/, (r) =>
    r.fulfill({ json: [{ install_id: "i1", version: "0.65.0", browser: "Chrome", last_seen_at: now }] }),
  );
  return api;
}

const PAGES: { name: string; path: string; welcome?: boolean }[] = [
  { name: "today", path: "/today" },
  { name: "jobs", path: "/jobs" },
  { name: "job", path: `/jobs/${LISTINGS[0].id}` },
  { name: "find", path: "/find" },
  { name: "inbox", path: "/email-updates" },
  { name: "me", path: "/me" },
  { name: "welcome", path: "/welcome", welcome: false },
  { name: "kit", path: "/kit" },
];

for (const theme of ["light", "dark"] as const) {
  for (const width of [1280, 390]) {
    for (const p of PAGES) {
      test(`${p.name} @${width} ${theme}`, async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        const logged: string[] = [];
        page.on("console", (m) => m.type() === "error" && logged.push(m.text()));
        await page.setViewportSize({ width, height: width > 800 ? 900 : 844 });
        await seed(page, theme, p.welcome ?? true);
        await page.goto(p.path);
        // The page is in; then let queries settle and the serif load.
        await expect(page.locator("#root *").first()).toBeAttached();
        await page.waitForLoadState("networkidle");
        // A crash says why (what the page logged).
        await expect(page.getByText("Something went wrong"), logged.join("\n")).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^(?!.*dark)/);
        await page.screenshot({ path: join(OUT, `${p.name}-${width}-${theme}.png`), fullPage: true });
        expect(errors).toEqual([]);
      });
    }
  }
}
