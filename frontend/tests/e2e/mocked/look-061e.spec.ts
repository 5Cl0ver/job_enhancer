import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { mockApp } from "./mockApp";

/**
 * The look of 061 E (Inbox, Folders, email connect) at phone (390px) and
 * computer (1280px) width, in light and dark, with invented data. Each view
 * must load without a crash; a picture of each lands in LOOK_SHOTS (or
 * test-results/look-061e).
 *
 * Run: npx playwright test -c playwright.mock.config.ts look-061e
 */

const OUT = process.env.LOOK_SHOTS || join("test-results", "look-061e");
mkdirSync(OUT, { recursive: true });

const USER = "00000000-0000-4000-8000-000000000001";
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const id = (n: number) => `00000000-0000-4000-8000-0000000009${String(n).padStart(2, "0")}`;

const STAGES = ["Interested", "Applied", "Phone Screen", "Interview", "Offer", "Rejected"].map((name, i) => ({
  id: `00000000-0000-4000-8000-0000000005${String(i).padStart(2, "0")}`,
  name,
  color: null,
  sort_order: i,
  is_default: i === 0,
}));

const FOLDERS = [
  { id: "00000000-0000-4000-8000-000000000701", name: "Saved", is_default: true, created_at: day(30) },
  { id: "00000000-0000-4000-8000-000000000702", name: "Remote West", is_default: false, created_at: day(20) },
  { id: "00000000-0000-4000-8000-000000000703", name: "Clinics", is_default: false, created_at: day(10) },
];

function listing(n: number, title: string, company: string, location: string) {
  return {
    id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`,
    external_id: `x${n}`,
    source: "manual",
    title,
    company,
    location,
    is_remote: location === "Remote",
    description: "You'll be the first call for staff: setting up laptops, fixing printers and keeping accounts tidy.",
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
    id: `00000000-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`,
    user_id: USER,
    job_listing_id: l.id,
    collection_id: folder === null ? null : FOLDERS[folder].id,
    pipeline_stage_id: STAGES[stage].id,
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
  saved(4, 1, 1, LISTINGS[3]),
];

const ev = (n: number, extra: Record<string, unknown>) => ({
  id: id(n),
  saved_job_id: SAVED[1].id,
  job_listing_id: LISTINGS[1].id,
  event_type: "interview",
  target_stage: "Interview",
  from_addr: "Northwind Labs <jobs@northwind.example>",
  subject: "Next steps for your application",
  status: "pending",
  company: "Northwind Labs",
  title: "Frontend Developer",
  current_stage: "Applied",
  email_date: ago(70),
  created_at: ago(60),
  mail_link: null,
  ...extra,
});

const UPDATES = [
  ev(1, {}),
  ev(2, {
    status: "needs_review",
    saved_job_id: null,
    job_listing_id: null,
    company: null,
    title: null,
    from_addr: "Talent team at Orion Group <talent@orion.example>",
    email_date: day(1),
    candidates: [
      { company: "Orion Group", title: "Data Analyst", job_listing_id: null, saved_job_id: "sj-orion-1" },
      { company: "Orion Group", title: "Reporting Analyst", job_listing_id: null, saved_job_id: "sj-orion-2" },
    ],
  }),
  ev(3, { status: "auto_applied", company: "Summit County", title: "Help Desk Analyst", target_stage: "Applied", event_type: "applied" }),
  ev(4, { status: "auto_applied", company: "Brightline Health", title: "IT Support Specialist", target_stage: "Phone Screen" }),
  ev(5, { status: "contact", event_type: "recruiter", saved_job_id: null, job_listing_id: null, company: "Harbor Staffing", title: null }),
  ev(6, { status: "skipped", event_type: "applied", saved_job_id: null, job_listing_id: null, company: null, title: null, from_addr: "Job alerts <alerts@boards.example>", skip_reason: "digest" }),
];

// Two checks (062): this morning's found everything above; last night's found nothing.
const RUNS = [
  { id: "run-1", started_at: ago(46), finished_at: ago(45), read_count: 128, found: 6, moved: 2 },
  { id: "run-0", started_at: day(1), finished_at: day(1), read_count: 41, found: 0, moved: 0 },
].map((r) => ({
  kind: "scan",
  state: "done",
  heartbeat_at: null,
  passes: 1,
  stop_reason: null,
  error_text: null,
  window_days: null,
  paused: false,
  wait_until: null,
  ...r,
}));
const PREVIOUS: Record<string, string> = { Applied: "Interested", "Phone Screen": "Applied" };
for (const u of UPDATES as Record<string, unknown>[]) {
  u.scan_run_id = "run-1";
  if (u.status === "auto_applied") {
    u.previous_stage = PREVIOUS[u.target_stage as string];
    u.current_stage = u.target_stage;
    u.applied_at = ago(45);
  }
}

const PROVIDERS = [
  ["gmail", "Gmail", "app_password", 1],
  ["yahoo", "Yahoo / AOL", "app_password", 2],
  ["icloud", "iCloud", "app_password", 3],
  ["imap", "Other email", "app_password", 4],
  ["outlook", "Outlook / Hotmail", "not_yet", 5],
  ["proton", "Proton", "forward", 6],
].map(([provider, name, connect_method, order]) => ({
  provider,
  name,
  connect_method,
  imap_host: "",
  imap_port: 993,
  order,
  needs_host: provider === "imap",
  steps:
    provider === "gmail"
      ? [
          "Turn on 2-Step Verification for your Google account.",
          "Open App passwords and make one named Job Enhancer.",
          "Copy the 16-letter password and paste it below.",
        ]
      : connect_method === "app_password"
        ? ["Open your account's security page.", "Make an app password named Job Enhancer.", "Paste it below."]
        : [],
  app_password_url: provider === "gmail" ? "https://myaccount.google.com/apppasswords" : null,
  link_text: provider === "gmail" ? "Open Google App passwords" : null,
  note:
    provider === "gmail"
      ? "Work or school Gmail may block app passwords. If it does, use a personal address."
      : provider === "outlook"
        ? "Not yet: Microsoft needs a sign-in we haven't added. Forward job emails to a Gmail or Yahoo you connect."
        : provider === "proton"
          ? "Proton can't be read from a server. Forward job emails to a Gmail or Yahoo you connect."
          : null,
}));

async function seed(page: Page, theme: "light" | "dark", opts: { connected?: boolean; updates?: unknown[] } = {}) {
  await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
  const api = await mockApp(page);
  api.on("GET", /^\/v1\/users\/me$/, (r) =>
    r.fulfill({ json: { id: USER, email: "pat.example@example.com", name: "Pat Example", role: "user", follow_up_days: 7 } }),
  );
  api.on("GET", /^\/v1\/onboarding$/, (r) =>
    r.fulfill({ json: { welcome: { step: 3, done: true }, checklist_hidden: true, items: [], required_done: 0, required_total: 0 } }),
  );
  api.on("GET", /^\/v1\/attention$/, (r) =>
    r.fulfill({ json: { tasks_open: 0, tasks_overdue: 0, email_review: 2, scout_review: 0, bugs_new: 0 } }),
  );
  api.on("GET", /^\/v1\/pipeline-stages\/$/, (r) => r.fulfill({ json: STAGES }));
  api.on("GET", /^\/v1\/collections\/$/, (r) => r.fulfill({ json: FOLDERS }));
  api.on("GET", /^\/v1\/saved-jobs\/$/, (r) => {
    const folder = new URL(r.request().url()).searchParams.get("collection_id");
    return r.fulfill({ json: folder ? SAVED.filter((s) => s.collection_id === folder) : SAVED });
  });
  api.on("GET", /^\/v1\/email\/providers$/, (r) => r.fulfill({ json: PROVIDERS }));
  api.on("GET", /^\/v1\/email\/account$/, (r) =>
    r.fulfill({
      json: opts.connected
        ? {
            id: "a1",
            email_address: "pat.example@yahoo.example",
            provider: "yahoo",
            auth_type: "app_password",
            imap_host: "imap.mail.yahoo.com",
            imap_port: 993,
            status: "connected",
            last_error: null,
            last_scan_at: ago(45),
            auto_move: true,
            created_at: day(30),
          }
        : null,
    }),
  );
  api.on("GET", /^\/v1\/email\/scan-runs\/latest$/, (r) => r.fulfill({ json: null }));
  api.on("GET", /^\/v1\/email\/scan-runs$/, (r) => r.fulfill({ json: opts.connected ? RUNS : [] }));
  api.on("GET", /^\/v1\/email\/updates$/, (r) => {
    const evs = opts.updates ?? [];
    return r.fulfill({
      json: {
        state: "new",
        group: "scan",
        new_count: evs.length,
        groups: evs.length ? [{ key: "earlier", kind: "earlier", scan: null, job: null, count: evs.length, events: evs }] : [],
        has_more: false,
        months: [],
      },
    });
  });
  api.on("GET", /^\/v1\/apply\/runs\/open$/, (r) => r.fulfill({ json: null }));
  api.on("GET", /^\/v1\/jobs\/[^/]+$/, (r) => {
    const id = new URL(r.request().url()).pathname.split("/").pop();
    return r.fulfill({ json: LISTINGS.find((l) => l.id === id) ?? LISTINGS[0] });
  });
  // The job pop-up (067): how it was found, and one email about it.
  api.on("GET", /^\/v1\/saved-jobs\/[^/]+\/source$/, (r) =>
    r.fulfill({
      json: {
        scout: {
          run_id: "run-9",
          source: "linkedin",
          fit_score: 8,
          found_at: day(2),
          why_fit:
            "Hiring at I/II/III so entry and mid levels fit. Your résumé covers Windows Server, Active Directory, Microsoft 365 admin, PowerShell automation and network troubleshooting; you said yes to on-call.",
          gaps: "VMware and enterprise storage are thin or not shown. Schedule includes some evenings and on-call.",
        },
        email: null,
        collection: { id: FOLDERS[1].id, name: FOLDERS[1].name },
      },
    }),
  );
  api.on("GET", /^\/v1\/email\/job-emails$/, (r) =>
    r.fulfill({
      json: [
        {
          ...UPDATES[0],
          id: "je1",
          status: "noted",
          event_type: "unsure",
          target_stage: null,
          current_stage: "Applied",
          email_date: day(2),
          mail_link: "https://mail.yahoo.com/d/search/keyword=x",
        },
      ],
    }),
  );
}

type View = {
  name: string;
  path: string;
  connected?: boolean;
  updates?: unknown[];
  act?: (page: Page, width: number) => Promise<void>;
};

const VIEWS: View[] = [
  {
    name: "inbox",
    path: "/email-updates",
    connected: true,
    updates: UPDATES,
    act: async (page) => {
      await page.getByRole("button", { name: /other emails · no job changed/ }).click();
    },
  },
  { name: "inbox-empty", path: "/email-updates", connected: true, updates: [UPDATES[2], UPDATES[4]] },
  { name: "jobs-folder", path: `/jobs?folder=${FOLDERS[1].id}` },
  {
    name: "move-picker",
    path: `/jobs?folder=${FOLDERS[1].id}`,
    act: async (page, width) => {
      if (width > 800) {
        await page.getByRole("button", { name: "More for Frontend Developer" }).click();
        await page.getByRole("menuitem", { name: "Move to folder" }).click();
      } else {
        // A long press starts picking; then Move to folder.
        const row = page.getByRole("link", { name: /Frontend Developer/ });
        const box = (await row.boundingBox())!;
        await page.mouse.move(box.x + 40, box.y + box.height / 2);
        await page.mouse.down();
        await page.waitForTimeout(700);
        await page.mouse.up();
        await page.getByRole("region", { name: "Picked jobs" }).getByRole("button", { name: "Move to folder" }).click();
      }
      await expect(page.getByRole("dialog", { name: "Move to folder" })).toBeVisible();
    },
  },
  {
    name: "job-popup",
    path: "/jobs",
    act: async (page) => {
      await page.getByText("Frontend Developer").first().click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(OUT, `job-popup-top.png`) });
      await dialog.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await page.waitForTimeout(1200);
      await page.waitForTimeout(200);
    },
  },
  { name: "email-picker", path: "/me/email" },
  {
    name: "email-gmail",
    path: "/me/email",
    act: async (page) => {
      await page.getByRole("button", { name: /^Gmail/ }).click();
    },
  },
  {
    name: "email-outlook",
    path: "/me/email",
    act: async (page) => {
      await page.getByRole("button", { name: /^Outlook/ }).click();
    },
  },
  { name: "folders", path: "/jobs/folders" },
];

for (const theme of ["light", "dark"] as const) {
  for (const width of [1280, 390]) {
    for (const v of VIEWS) {
      test(`${v.name} @${width} ${theme}`, async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        await page.setViewportSize({ width, height: width > 800 ? 900 : 844 });
        await seed(page, theme, { connected: v.connected, updates: v.updates });
        await page.goto(v.path);
        await expect(page.locator("#root *").first()).toBeAttached();
        await page.waitForLoadState("networkidle");
        await expect(page.getByText("Something went wrong")).toHaveCount(0);
        if (v.act) await v.act(page, width);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(250);
        await page.screenshot({ path: join(OUT, `${v.name}-${width}-${theme}.png`), fullPage: !v.name.startsWith("move") });
        expect(errors).toEqual([]);
      });
    }
  }
}
