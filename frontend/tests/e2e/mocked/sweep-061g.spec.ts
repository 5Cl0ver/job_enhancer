import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { mockApp } from "./mockApp";

/**
 * The full sweep (spec 061 PR G): every route in src/router.tsx at phone
 * (390px) and computer (1280px) width, in light and dark, with invented data.
 * Each page must load without a crash and without a sideways scroll on the
 * phone; a full-page picture of each lands in LOOK_SHOTS (or
 * test-results/sweep).
 *
 * Run: npx playwright test -c playwright.mock.config.ts sweep-061g
 */

const OUT = process.env.LOOK_SHOTS || join("test-results", "sweep");
mkdirSync(OUT, { recursive: true });

const USER = "00000000-0000-4000-8000-000000000001";
const now = new Date().toISOString();
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const uid = (block: string, n: number) => `00000000-0000-4000-8000-000000${block}${String(n).padStart(2, "0")}`;

const STAGES = ["Interested", "Applied", "Phone Screen", "Interview", "Offer", "Rejected"].map((name, i) => ({
  id: uid("0005", i),
  name,
  color: null,
  sort_order: i,
  is_default: i === 0,
}));

const FOLDERS = [
  { id: uid("0007", 1), name: "Saved", is_default: true, created_at: day(30) },
  { id: uid("0007", 2), name: "Remote West", is_default: false, created_at: day(20) },
];

function listing(n: number, title: string, company: string, location: string) {
  return {
    id: uid("0001", n),
    external_id: `x${n}`,
    source: "manual",
    title,
    company,
    location,
    is_remote: location === "Remote",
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

function saved(n: number, stage: number, folder: number | null, l: ReturnType<typeof listing>) {
  return {
    id: uid("0002", n),
    user_id: USER,
    job_listing_id: l.id,
    collection_id: folder === null ? null : FOLDERS[folder].id,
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
    origin: "manual",
    created_at: day(6),
    updated_at: day(n),
    job_listing: l,
  };
}

const LISTINGS = [
  listing(1, "IT Support Specialist", "Brightline Health", "Portland, OR"),
  listing(2, "Frontend Developer", "Northwind Labs", "Remote"),
  listing(3, "Help Desk Analyst", "Summit County", "Salem, OR"),
  listing(4, "Desktop Support Technician", "Cascade Medical", "Remote"),
];
const SAVED = [
  saved(1, 1, 1, LISTINGS[0]),
  saved(2, 3, 1, LISTINGS[1]),
  saved(3, 0, null, LISTINGS[2]),
  saved(4, 2, null, LISTINGS[3]),
];

const TRACK = {
  id: uid("0008", 1),
  name: "IT Support",
  target_titles: ["IT Support Specialist", "Help Desk Analyst"],
  related_titles: [],
  exact_titles: false,
  key_skills: ["Windows", "Ticketing"],
  skip_rules: {},
  min_pay: null,
  levels: ["entry", "mid"],
  years: 2,
  level_words: null,
  resume_id: "r1",
  resume_filename: "Pat Example - Main.pdf",
  notes: null,
  sort_order: 0,
  job_count: 4,
  created_at: day(20),
  updated_at: day(2),
};

const BOT = {
  id: uid("0009", 1),
  name: "IT Support near Portland",
  resume_track_id: TRACK.id,
  titles: ["IT Support Specialist", "Help Desk Analyst"],
  place: null,
  radius: null,
  radius_unit: "mi",
  remote: null,
  min_pay: null,
  effective: {
    min_pay: { amount: 25, currency: "USD", period: "hour" },
    min_pay_from: "profile",
    place: { text: "Portland, OR", country: "US" },
    place_from: "profile",
    radius: 25,
    radius_unit: "mi",
    radius_from: "profile",
    remote: "any",
    remote_from: "profile",
    avoid_words: ["Senior"],
    skip_companies: [],
  },
  posted_within_days: 7,
  sources: { feeds: true, apis: true, indeed: true, ziprecruiter: false, linkedin: false },
  limits: {},
  schedule: { mode: "daily", time: "08:00", tz: "America/Los_Angeles" },
  paused: false,
  rules: { exclude: ["Senior"], skip_companies: [], dismissed: [] },
  status: "sleeping",
  next_run_at: day(-1),
  last_run: {
    id: uid("0010", 1),
    status: "done",
    started_at: ago(180),
    finished_at: ago(160),
    found: 42,
    kept: 6,
    great: 2,
    note: null,
  },
  created_at: day(14),
  updated_at: day(1),
};

const RUN = {
  id: uid("0010", 1),
  bot_id: BOT.id,
  name: BOT.name,
  status: "done",
  note: null,
  started_at: ago(180),
  finished_at: ago(160),
  found: 42,
  opened: 18,
  kept: 6,
  great: 2,
  dropped: [
    { reason: "too_senior", label: "Too senior", count: 9, stored: 9 },
    { reason: "pay", label: "Pays under your minimum", count: 5, stored: 5 },
  ],
  by_source: {
    feeds: { found: 20, opened: 8, kept: 3, great: 1 },
    apis: { found: 14, opened: 6, kept: 2, great: 1 },
    indeed: { found: 8, opened: 4, kept: 1, great: 0 },
  },
  orders: [
    { id: "o1", site: "indeed", title: "IT Support Specialist", status: "done", why: null, counts: { pages: 2, opened: 4, total: 8 } },
  ],
  needs_you: [],
};

const FINDINGS = [
  {
    id: uid("0011", 1),
    title: "Desktop Support Technician",
    company: "Cascade Medical",
    location: "Portland, OR",
    url: "https://jobs.example.com/f1",
    source: "indeed",
    fit: 92,
    band: "great",
    why: ["Asks for Windows and ticketing, both on your Main résumé"],
    status: "new",
    found_at: ago(170),
    created_at: ago(170),
  },
];

const APPLY_RUN = {
  id: uid("0012", 1),
  status: "filling",
  job: {
    job_id: SAVED[0].id,
    listing_id: LISTINGS[0].id,
    title: LISTINGS[0].title,
    company: LISTINGS[0].company,
    location: LISTINGS[0].location,
  },
  apply_url: "https://jobs.example.com/1",
  created_at: ago(12),
  finished_at: null,
  questions_open: 0,
  help: null,
  review: null,
  note: null,
  mode: "page",
  driver: "app",
  files: {
    resume: { id: "r1", filename: "Pat Example - Main.pdf" },
    letter: null,
    no_letter: true,
    ok_at: ago(10),
  },
  needs: [],
  checklist: null,
  final_ok: false,
  questions: [],
  answers_done: true,
  pages: [
    {
      n: 1,
      url: "https://jobs.example.com/1/apply",
      title: "My information",
      answers: [
        { q: "First name", a: "Pat" },
        { q: "Email", a: "pat.example@example.com" },
      ],
      jc_answers: [],
      photo_ids: [],
      photo: "missing",
      reason: null,
    },
  ],
  resume_id: "r1",
  document_id: null,
  events: [
    { at: ago(12), kind: "start", text: "Started" },
    { at: ago(10), kind: "files", text: "You OK'd the files" },
  ],
  started_at: ago(12),
  messages: [],
  peeks: [],
  sheet: {},
  fixes: [],
};

const BUG = {
  id: uid("0013", 1),
  type: "bug",
  title: "The Save button stays grey after a page change",
  section: "job_catcher",
  severity: "major",
  status: "new",
  source: "user",
  count: 2,
  first_seen: day(2),
  last_seen: ago(90),
  came_back_at: null,
  needs_check: false,
  fixed_in: null,
  pinned: false,
  place: "jobs.example.com",
  has_shot: false,
  kind: "save",
  box: null,
  steps: ["Open a job page", "Click to the next page"],
  actual: "Save stays grey.",
  expected: "Save turns on.",
  confidence: "sure",
  context: { device: "Phone", browser: "Chrome", theme: "dark" },
  run_id: null,
};

const LETTERS = [
  { id: "c1", job_listing_id: null, job_title: "", company: "", created_at: now, file_name: "My letter.pdf" },
];

async function seed(page: Page, theme: "light" | "dark", opts: { welcome?: boolean; admin?: boolean; signedOut?: boolean }) {
  await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
  if (opts.signedOut) {
    await page.route("http://sb.test/**", (route) => route.fulfill({ status: 200, json: {} }));
    await page.route("http://api.test/**", (route) => route.fulfill({ json: [] }));
    return;
  }
  const api = await mockApp(page);
  const json = (path: RegExp, body: unknown) => api.on("GET", path, (r) => r.fulfill({ json: body }));
  json(/^\/v1\/users\/me$/, {
    id: USER,
    email: "pat.example@example.com",
    name: "Pat Example",
    role: opts.admin ? "admin" : "user",
    follow_up_days: 7,
    review_resumes: true,
    created_at: day(60),
  });
  json(/^\/v1\/onboarding$/, {
    welcome: { step: opts.welcome === false ? 0 : 3, done: opts.welcome !== false },
    checklist_hidden: true,
    items: [],
    required_done: 0,
    required_total: 0,
  });
  json(/^\/v1\/attention$/, { tasks_open: 0, tasks_overdue: 0, email_review: 1, scout_review: 2, bugs_new: 1 });
  json(/^\/v1\/notify\/today$/, {
    headline: "1 new job",
    counts: { new: 1, great: 1, filtered: 14, to_review: 1 },
    needs_you: [],
    top: FINDINGS.map((f) => ({ ...f, id: "f1" })),
  });
  json(/^\/v1\/actions\/needs-you$/, { count: 0, items: [] });
  json(/^\/v1\/pipeline-stages\/$/, STAGES);
  json(/^\/v1\/collections\/$/, FOLDERS);
  api.on("GET", /^\/v1\/saved-jobs\/$/, (r) => {
    const folder = new URL(r.request().url()).searchParams.get("collection_id");
    return r.fulfill({ json: folder ? SAVED.filter((s) => s.collection_id === folder) : SAVED });
  });
  for (const l of LISTINGS) json(new RegExp(`^/v1/jobs/${l.id}$`), l);
  json(/^\/v1\/email\/account$/, null);
  json(/^\/v1\/email\/scan-runs\/latest$/, null);
  json(/^\/v1\/email\/updates$/, { state: "new", group: "scan", new_count: 0, groups: [], has_more: false, months: [] });
  json(/^\/v1\/apply\/runs\/open$/, null);
  json(new RegExp(`^/v1/apply/runs/${APPLY_RUN.id}$`), APPLY_RUN);
  json(/^\/v1\/extension\/latest$/, { version: "0.65.0", notes: "", published_at: now, sha256: null, download_url: "https://example.com/jc.zip" });
  json(/^\/v1\/extension\/installs$/, [{ install_id: "i1", version: "0.65.0", browser: "Chrome", last_seen_at: now }]);
  json(/^\/v1\/analytics\/summary$/, {
    total_saved: 24,
    total_applied: 11,
    total_interviews: 3,
    application_rate: 46,
    weekly_activity: Array.from({ length: 8 }, (_, i) => ({ week_start: day(7 * (7 - i)).slice(0, 10), count: [0, 1, 3, 2, 0, 4, 1, 2][i] })),
  });
  json(/^\/v1\/admin\/stats$/, {
    total_users: 7,
    active_7d: 4,
    active_30d: 6,
    new_7d: 1,
    signups_by_day: Array.from({ length: 30 }, (_, i) => ({ date: day(29 - i).slice(0, 10), count: i % 9 === 0 ? 1 : 0 })),
  });
  json(/^\/v1\/admin\/health$/, [
    { name: "Database", status: "healthy", latency_ms: 42, detail: null },
    { name: "Adzuna", status: "healthy", latency_ms: 310, detail: null },
    { name: "JSearch", status: "degraded", latency_ms: 1900, detail: "Slow answers" },
    { name: "Smart boost", status: "off", latency_ms: null, detail: "No key set" },
  ]);
  json(/^\/v1\/admin\/users$/, [
    {
      id: USER,
      email: "pat.example@example.com",
      name: "Pat Example",
      avatar_url: null,
      role: "admin",
      follow_up_days: 7,
      created_at: day(60),
      last_active_at: ago(5),
      onboarding: { welcome_done: true, resume: true, profile: true, job_catcher: true, first_job: true, email: false, claude: false },
      job_catcher: { version: "0.65.0", last_seen_at: ago(30), outdated: false },
      usage_today: { live_search: 2 },
      usage_month: { live_search: 14 },
    },
  ]);
  json(/^\/v1\/admin\/allowances$/, {
    ai_document: 5,
    ai_read: 10,
    ai_autofill: 20,
    live_search: 10,
    jsearch_month_cap: 200,
    jsearch_owner_reserve: 40,
    jsearch_person_month: 20,
    boost_titles: 5,
    boost_look: 5,
    boost_answer: 5,
    boost_reword: 5,
    boost_suggest: 5,
    boost_letter: 3,
    boost_app_day: 3,
  });
  json(/^\/v1\/admin\/recordings$/, { items: [], total: 0 });
  json(/^\/v1\/admin\/bugs$/, {
    items: [BUG],
    total: 1,
    counts: { bugs_open: 1, ideas_open: 0, sections: { app: 0, job_catcher: 1, email: 0, scout: 0, apply: 0, other: 0 } },
  });
  json(/^\/v1\/scout\/tracks$/, [TRACK]);
  json(/^\/v1\/bots$/, [BOT]);
  json(/^\/v1\/bots\/health$/, []);
  json(new RegExp(`^/v1/bots/${BOT.id}/runs$`), [BOT.last_run]);
  json(new RegExp(`^/v1/bots/${BOT.id}/offers$`), []);
  json(new RegExp(`^/v1/bots/runs/${RUN.id}$`), RUN);
  json(/^\/v1\/bots\/title-suggestions/, {
    titles: [{ title: "IT Support Specialist", why: "On your Main résumé", occupation: null }],
    place: { text: "Portland, OR", country: "US" },
    currency: "USD",
    resume: { id: "r1", filename: "Pat Example - Main.pdf", master: true },
    years: 2,
  });
  json(/^\/v1\/scout\/findings/, { items: FINDINGS, total: 1, counts: { new: 1 } });
  json(/^\/v1\/ai\/resumes\/?$/, [
    { id: "r1", filename: "Pat Example - Main.pdf", is_active: true, is_master: true, created_at: now, file_size_bytes: 52000, mime_type: "application/pdf" },
  ]);
  json(/^\/v1\/ai\/cover-letters$/, LETTERS);
  json(/^\/v1\/autofill\/resumes\/[^/]+\/details$/, {
    resume_id: "r1",
    filename: "Pat Example - Main.pdf",
    read: true,
    work: [],
    education: [],
    skills: ["Windows", "Ticketing", "Active Directory"],
    certifications: ["CompTIA A+"],
    websites: [],
  });
  json(/^\/v1\/usage$/, {
    exempt: false,
    kinds: { ai_document: { on: true, used: 1, left: 4, limit: 5 }, live_search: { on: true, used: 2, left: 8, limit: 10 } },
  });
  json(new RegExp(`^/v1/bots/runs/${RUN.id}/drops`), { items: [], next: null });
  json(/^\/v1\/me\/smart-boost$/, { on: false, consented_at: null, caps_left: {}, available: true });
  json(/^\/v1\/users\/me\/application-profile$/, {
    first_name: "Pat",
    last_name: "Example",
    email: "pat.example@example.com",
    phone: "(503) 201-4477",
    city: "Portland",
    state: "OR",
    country: "United States",
    languages: [],
    sensitive_answers: {},
  });
  json(/^\/v1\/users\/me\/looking-for$/, {
    min_pay: { amount: 25, currency: "USD", period: "hour" },
    search_place: { text: "Portland, OR", country: "US" },
    search_radius: 25,
    search_radius_unit: "mi",
    remote_rule: "any",
    avoid_words: ["Senior"],
    skip_companies: [],
    skills: ["Windows"],
  });
}

type View = {
  name: string;
  path: string;
  welcome?: boolean;
  admin?: boolean;
  signedOut?: boolean;
  act?: (page: Page) => Promise<void>;
};

const VIEWS: View[] = [
  { name: "today", path: "/today" },
  { name: "jobs-list", path: "/jobs" },
  { name: "jobs-board", path: "/jobs?view=board" },
  { name: "jobs-folder", path: `/jobs?folder=${FOLDERS[1].id}` },
  { name: "folders", path: "/jobs/folders" },
  { name: "job", path: `/jobs/${LISTINGS[0].id}` },
  { name: "find-bots", path: "/find" },
  { name: "find-results", path: "/find/results" },
  { name: "find-history", path: "/find/history" },
  { name: "find-boards", path: "/find/boards" },
  { name: "find-claude", path: "/find/claude" },
  { name: "bot-new", path: "/bots/new" },
  { name: "bot-edit", path: `/bots/${BOT.id}/edit` },
  { name: "bot-run", path: `/bots/runs/${RUN.id}` },
  { name: "bot-run-filtered", path: `/bots/runs/${RUN.id}?tab=filtered` },
  { name: "apply-run", path: `/apply/${APPLY_RUN.id}` },
  { name: "inbox", path: "/email-updates" },
  { name: "inbox-all", path: "/email-updates?view=all" },
  { name: "analytics", path: "/analytics" },
  { name: "ai-apply", path: "/ai-apply" },
  { name: "me", path: "/me" },
  { name: "me-profile", path: "/me/profile" },
  { name: "me-wants", path: "/me/wants" },
  { name: "me-answers", path: "/me/answers" },
  { name: "me-resumes", path: "/me/resumes" },
  { name: "me-resume-skills", path: "/me/resumes/skills" },
  { name: "me-letters", path: "/me/letters" },
  { name: "me-boost", path: "/me/boost" },
  { name: "me-email", path: "/me/email" },
  { name: "me-job-catcher", path: "/me/job-catcher" },
  { name: "me-account", path: "/me/account" },
  { name: "admin", path: "/admin", admin: true },
  { name: "admin-bugs", path: "/admin/bugs", admin: true },
  { name: "welcome", path: "/welcome", welcome: false },
  {
    name: "welcome-2",
    path: "/welcome",
    welcome: false,
    act: async (page) => {
      const next = page.getByRole("button", { name: /next|continue|start/i }).first();
      if (await next.count()) await next.click();
    },
  },
  { name: "connect", path: "/connect?code=AB12-CD34" },
  { name: "kit", path: "/kit" },
  { name: "not-found", path: "/no-such-page" },
  { name: "login", path: "/login", signedOut: true },
  { name: "forgot", path: "/forgot-password", signedOut: true },
  { name: "privacy", path: "/privacy/job-catcher", signedOut: true },
];

for (const theme of ["light", "dark"] as const) {
  for (const width of [1280, 390]) {
    for (const v of VIEWS) {
      test(`${v.name} @${width} ${theme}`, async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        const logged: string[] = [];
        page.on("console", (m) => m.type() === "error" && logged.push(m.text()));
        await page.setViewportSize({ width, height: width > 800 ? 900 : 844 });
        await seed(page, theme, v);
        await page.goto(v.path);
        await expect(page.locator("#root *").first()).toBeAttached();
        await page.waitForLoadState("networkidle");
        // A crash says why (what the page logged).
        await expect(page.getByText("Something went wrong"), logged.join(" | ")).toHaveCount(0);
        if (v.act) {
          await v.act(page);
          await page.waitForLoadState("networkidle");
        }
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(250);
        await page.screenshot({ path: join(OUT, `${v.name}-${width}-${theme}.png`), fullPage: true });
        // The phone never scrolls sideways.
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(wide, "page wider than the screen").toBeLessThanOrEqual(1);
        expect(errors).toEqual([]);
      });
    }
  }
}
