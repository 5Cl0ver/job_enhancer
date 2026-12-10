import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { mockApp } from "./mockApp";

/**
 * Spec 061 PR B: Today and a job's page, at phone (390px) and computer
 * (1280px) width, light and dark, with data full enough to look like the
 * mockups. Every person, company and job is invented. Pictures land in
 * LOOK_SHOTS (or test-results/look-061b).
 *
 * Run: npx playwright test -c playwright.mock.config.ts today-job-061b
 */

const OUT = process.env.LOOK_SHOTS || join("test-results", "look-061b");
mkdirSync(OUT, { recursive: true });

const USER = "00000000-0000-4000-8000-000000000001";
const now = new Date().toISOString();
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const day = (n: number) => ago(n * 24);
const id = (group: number, n: number) => `00000000-0000-4000-8000-${String(group).padStart(4, "0")}${String(n).padStart(8, "0")}`;

const STAGES = ["Interested", "Applied", "Phone Screen", "Interview", "Offer", "Rejected"].map((name, i) => ({
  id: id(5, i),
  name,
  color: null,
  sort_order: i,
  is_default: i === 0,
}));
const S = Object.fromEntries(STAGES.map((s) => [s.name, s.id]));

const DESCRIPTION = [
  "You'll be the first call for 400 staff across two clinics: setting up laptops, fixing printers and phones, and keeping accounts in Active Directory tidy. You'll log every request in our ticket system and hand harder ones to the network team.",
  "",
  "What you'll do: image and ship laptops for new starters; look after printers, phones and the conference rooms; reset passwords and unlock accounts; write short how-tos for the help desk.",
  "",
  "What we're looking for: two or more years on a help desk; Windows 11 and Active Directory; a ticketing tool such as ServiceNow; calm with people who are having a bad day.",
].join("\n");

function listing(n: number, title: string, company: string, location: string, host = "jobs.example.com") {
  return {
    id: id(1, n),
    external_id: `x${n}`,
    source: "manual",
    title,
    company,
    location,
    is_remote: location === "Remote",
    workplace: location === "Remote" ? "remote" : "onsite",
    description: DESCRIPTION,
    salary_min: 26,
    salary_max: 30,
    salary_period: "hour",
    currency: "USD",
    job_type: null,
    apply_url: `https://${host}/apply/${n}`,
    posted_at: day(9),
    is_expired: false,
    created_at: day(9),
  };
}

function saved(n: number, stage: string, l: ReturnType<typeof listing>, extra: Record<string, unknown> = {}) {
  const applied = !["Interested"].includes(stage);
  return {
    id: id(2, n),
    user_id: USER,
    job_listing_id: l.id,
    collection_id: null,
    pipeline_stage_id: S[stage],
    track_id: null,
    resume_id: null,
    cover_letter_id: null,
    origin: "manual",
    notes: null,
    applied_at: applied ? day(4) : null,
    last_stage_change: day(n + 2),
    is_archived: false,
    flagged_for_research: false,
    emailed_at: null,
    created_at: day(8),
    updated_at: day(n),
    job_listing: l,
    ...extra,
  };
}

const MAIN = listing(1, "IT Support Specialist", "Brightline Health", "Portland, OR", "brightline.example.com");
const NORTHWIND = listing(2, "Frontend Developer", "Northwind Labs", "Remote");
const SUMMIT = listing(3, "Help Desk Analyst", "Summit County", "Salem, OR");
const ACME = listing(4, "Operations Analyst", "Acme Logistics", "Tigard, OR");

const OTHER_TITLES = [
  ["Service Desk Technician", "Lakeside Clinic"],
  ["Desktop Support Analyst", "Pinecrest Schools"],
  ["IT Technician", "Riverbend Credit Union"],
  ["Support Engineer", "Copperline Software"],
  ["Field Technician", "Marlow Retail"],
  ["Systems Support", "Greenhollow Foods"],
  ["IT Coordinator", "Cedar Park Library"],
  ["Help Desk Lead", "Ashby Dental Group"],
  ["Technical Support", "Orchard Insurance"],
  ["Network Technician", "Bayview Port"],
  ["IT Assistant", "Fairmont College"],
  ["Support Specialist", "Tidewater Energy"],
  ["Service Analyst", "Larkspur Hotels"],
  ["Help Desk Tech", "Quarry Hill Labs"],
  ["Desktop Engineer", "Westbrook Media"],
  ["IT Analyst", "Silverline Freight"],
  ["Junior Sysadmin", "Hollis Studio"],
  ["IT Support", "Maplewood Senior Living"],
  ["Tech Support Rep", "Brookfield Telecom"],
  ["IT Generalist", "Dunmore Outdoor"],
  ["Service Desk Analyst", "Kestrel Bank"],
];

const SAVED = [
  saved(1, "Interested", MAIN, { resume_id: "r2", last_stage_change: ago(2), created_at: day(7) }),
  saved(2, "Interview", NORTHWIND, { resume_id: null, cover_letter_id: "c1", last_stage_change: ago(5) }),
  saved(3, "Applied", SUMMIT, { cover_letter_id: "c1", last_stage_change: day(2) }),
  saved(4, "Interested", ACME, { last_stage_change: day(3) }),
  ...OTHER_TITLES.map(([t, c], i) =>
    saved(10 + i, i < 7 ? "Applied" : i < 8 ? "Phone Screen" : "Interested", listing(10 + i, t, c, "Portland, OR"), {
      last_stage_change: day(6 + i),
    }),
  ),
];

async function seed(page: Page, theme: "light" | "dark") {
  await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
  const api = await mockApp(page);
  const json = (path: RegExp, body: unknown) => api.on("GET", path, (r) => r.fulfill({ json: body }));
  json(/^\/v1\/users\/me$/, { id: USER, email: "sam.rivera@example.com", name: "Sam Rivera", role: "user", follow_up_days: 7 });
  json(/^\/v1\/onboarding$/, {
    welcome: { step: 3, done: true },
    checklist_hidden: false,
    ai_connected: false,
    items: [
      { key: "resume", done: true, required: true },
      { key: "profile", done: true, required: true },
      { key: "first_bot", done: true, required: true },
      { key: "job_catcher", done: false, required: true },
      { key: "email", done: false, required: false },
    ],
    required_done: 3,
    required_total: 4,
  });
  json(/^\/v1\/attention$/, { tasks_open: 0, tasks_overdue: 0, email_review: 1, scout_review: 12, bugs_new: 0 });
  json(/^\/v1\/notify\/today$/, {
    headline: "12 new jobs",
    counts: { new: 12, great: 2, filtered: 30, to_review: 12 },
    needs_you: [],
    top: [
      {
        id: "f1",
        title: "Desktop Support Technician",
        company: "Cascade Medical",
        fit: 92,
        band: "great",
        source: "indeed",
        why: ["Asks for Windows, Active Directory and ticketing, all on your Main résumé."],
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
        why: ["Pays $28–32/hr, above your minimum. Wants 2 years of help desk; you have 3."],
        location: "Remote",
        url: "https://jobs.example.com/f2",
      },
      {
        id: "f3",
        title: "Systems Administrator",
        company: "Ridgeline Foods",
        fit: 68,
        band: "maybe",
        source: "indeed",
        why: ["Wants Linux and VMware, which aren't on your résumé yet."],
        location: "Beaverton, OR",
        url: "https://jobs.example.com/f3",
      },
    ],
  });
  json(/^\/v1\/actions\/needs-you$/, {
    count: 2,
    items: [
      {
        kind: "apply",
        title: "Finish your Brightline Health application",
        detail: "IT Support Specialist · Apply for me filled 31 of 33. Two questions are new to it.",
        run_id: "run-1",
      },
      { kind: "email", title: "1 email update", detail: "Look them over in Inbox.", count: 1 },
    ],
  });
  json(/^\/v1\/email\/events$/, [
    {
      id: "ev-1",
      saved_job_id: id(2, 2),
      job_listing_id: NORTHWIND.id,
      event_type: "interview",
      target_stage: "Interview",
      status: "pending",
      company: "Northwind Labs",
      title: "Frontend Developer",
      from_addr: "talent@northwind.example.com",
      subject: "Next steps",
      mail_link: null,
      created_at: ago(6),
    },
  ]);
  json(/^\/v1\/pipeline-stages\/$/, STAGES);
  json(/^\/v1\/saved-jobs\/$/, SAVED);
  json(/^\/v1\/saved-jobs\/[^/]+\/skills$/, {
    ask: [
      { skill: "salesforce", label: "Salesforce" },
      { skill: "intune", label: "Intune" },
    ],
    no_master: false,
  });
  json(/^\/v1\/saved-jobs\/[^/]+\/source$/, { scout: null, email: null, collection: { id: "col-1", name: "Saved" } });
  json(/^\/v1\/collections\/$/, [
    { id: "col-1", name: "Saved", is_default: true, job_count: 20 },
    { id: "col-2", name: "Portland", is_default: false, job_count: 5 },
  ]);
  for (const s of SAVED) json(new RegExp(`^/v1/jobs/${s.job_listing.id}$`), s.job_listing);
  json(new RegExp(`^/v1/jobs/${MAIN.id}/match$`), {
    has_resume: true,
    has_description: true,
    score: 91,
    matched: ["Active Directory", "Ticketing", "Windows"],
    missing: ["ServiceNow", "Salesforce", "Intune"],
  });
  json(/^\/v1\/ai\/resumes$/, [
    { id: "r1", filename: "Main résumé.pdf", is_active: true, document_id: null, created_at: day(40) },
    { id: "r2", filename: "Support résumé.pdf", is_active: false, document_id: null, created_at: day(2) },
  ]);
  json(/^\/v1\/ai\/cover-letters$/, [
    {
      id: "c1",
      job_listing_id: NORTHWIND.id,
      job_title: "Frontend Developer",
      company: "Northwind Labs",
      created_at: day(5),
      file_name: null,
    },
  ]);
  json(/^\/v1\/apply\/runs$/, []);
  json(/^\/v1\/apply\/runs\/open$/, null);
  json(/^\/v1\/extension\/fill-records$/, {
    since: day(30),
    records: [
      { id: "fr1", created_at: ago(3), version: "0.65.0", system: "workday", host: "brightline.example.com", step_index: 0, step_kind: "form", trigger: "press", answer_known: 18, boxes_seen: 18, verified: 18, did_not_stick: 0, invalid: 0, left_unsure: 0, left_for_user: 0, changed_by_user: 0 },
      { id: "fr2", created_at: ago(2.9), version: "0.65.0", system: "workday", host: "brightline.example.com", step_index: 1, step_kind: "form", trigger: "press", answer_known: 13, boxes_seen: 15, verified: 13, did_not_stick: 0, invalid: 0, left_unsure: 0, left_for_user: 2, changed_by_user: 0 },
    ],
    summary: { totals: {}, by_system: [], by_version: [] },
  });
  json(/^\/v1\/email\/account$/, null);
  json(/^\/v1\/email\/scan-runs\/latest$/, null);
  json(/^\/v1\/extension\/latest$/, {
    version: "0.65.0",
    notes: "",
    published_at: now,
    sha256: null,
    download_url: "https://example.com/jc.zip",
  });
  json(/^\/v1\/extension\/installs$/, [{ install_id: "i1", version: "0.65.0", browser: "Chrome", last_seen_at: now }]);
  return api;
}

const PAGES = [
  { name: "today", path: "/today" },
  { name: "job", path: `/jobs/${MAIN.id}` },
];

for (const theme of ["light", "dark"] as const) {
  for (const width of [1280, 390]) {
    for (const p of PAGES) {
      test(`${p.name} @${width} ${theme}`, async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        await page.setViewportSize({ width, height: width > 800 ? 900 : 844 });
        const api = await seed(page, theme);
        await page.goto(p.path);
        await expect(page.locator("#root *").first()).toBeAttached();
        await page.waitForLoadState("networkidle");
        await expect(page.getByText("Something went wrong")).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        if (p.name === "today") await expect(page.getByText("Northwind Labs invited you to interview")).toBeVisible();
        if (p.name === "job") await expect(page.getByText("Support résumé.pdf")).toBeVisible();
        await page.screenshot({ path: join(OUT, `${p.name}-${width}-${theme}.png`), fullPage: true });
        // Opening a job's page never starts an application or a fill.
        expect(api.calls.filter((c) => c.startsWith("POST"))).toEqual([]);
        expect(errors).toEqual([]);
      });
    }
  }
}

test("Open application opens the posting and posts nothing", async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const api = await seed(page, "light");
  await context.route("https://brightline.example.com/**", (r) => r.fulfill({ body: "<h1>Posting</h1>", contentType: "text/html" }));
  await page.goto(`/jobs/${MAIN.id}`);
  const opened = context.waitForEvent("page");
  await page.getByRole("button", { name: /Open application/ }).click();
  const tab = await opened;
  await tab.waitForLoadState();
  expect(tab.url()).toContain("brightline.example.com/apply/1");
  expect(api.calls.filter((c) => c.startsWith("POST"))).toEqual([]);
});
