import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { mockApp } from "./mockApp";

/**
 * Spec 061 PR C, seen working in a browser: Find › Search (Save on every
 * row, Saved ✓, Undo), each Welcome step, and sign-up → Check your inbox,
 * at 1280 and 390, light and dark. Invented data only. Pictures land in
 * LOOK_SHOTS (or test-results/look).
 *
 * Run: npx playwright test -c playwright.mock.config.ts find-welcome-061c
 */

const OUT = process.env.LOOK_SHOTS || join("test-results", "look");
mkdirSync(OUT, { recursive: true });

const USER = "00000000-0000-4000-8000-000000000001";
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

function listing(n: number, title: string, company: string, workplace: string, pay: [number, number] | null, age: number) {
  return {
    id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`,
    external_id: `x${n}`,
    source: "adzuna",
    title,
    company,
    location: "Portland, OR",
    is_remote: false,
    workplace,
    description: "Be the first call for staff: laptops, printers and accounts.",
    salary_min: pay?.[0] ?? null,
    salary_max: pay?.[1] ?? null,
    salary_period: "hourly",
    currency: "USD",
    job_type: null,
    apply_url: `https://jobs.example.com/${n}`,
    posted_at: day(age),
    is_expired: false,
    created_at: day(age),
  };
}

const RESULTS = [
  listing(1, "IT Support Specialist II", "Harbor Credit Union", "hybrid", [28, 32], 2),
  listing(2, "Desktop Support Technician I", "Cascade Medical", "onsite", null, 4),
  listing(3, "End User Services Support", "Columbia Power", "onsite", [24, 27], 6),
  listing(4, "IT Support Technician", "Willamette School District", "onsite", [22, 26], 7),
];

async function seed(page: Page, theme: "light" | "dark", welcome = { step: 3, done: true }) {
  await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
  const api = await mockApp(page);
  const saved: unknown[] = [];
  api.on("GET", /^\/v1\/users\/me$/, (r) =>
    r.fulfill({ json: { id: USER, email: "pat.example@example.com", name: "Pat Example", role: "user", follow_up_days: 7 } }),
  );
  api.on("GET", /^\/v1\/onboarding$/, (r) =>
    r.fulfill({
      json: {
        welcome,
        checklist_hidden: false,
        items: [
          { key: "resume", done: false, required: true },
          { key: "job_catcher", done: false, required: true },
          { key: "email", done: false, required: false },
        ],
        required_done: 0,
        required_total: 2,
      },
    }),
  );
  api.on("PATCH", /^\/v1\/onboarding$/, (r) => r.fulfill({ json: { welcome, checklist_hidden: false, items: [], required_done: 0, required_total: 2 } }));
  api.on("GET", /^\/v1\/attention$/, (r) =>
    r.fulfill({ json: { tasks_open: 0, tasks_overdue: 0, email_review: 0, scout_review: 0, bugs_new: 0 } }),
  );
  api.on("GET", /^\/v1\/jobs\/$/, (r) =>
    r.fulfill({ json: { results: RESULTS, meta: { page: 1, page_size: 20, total: 12, total_pages: 1 } } }),
  );
  api.on("GET", /^\/v1\/saved-jobs\/$/, (r) => r.fulfill({ json: saved }));
  api.on("POST", /^\/v1\/saved-jobs\/$/, (r) => {
    const body = r.request().postDataJSON() as { job_listing_id: string };
    const l = RESULTS.find((x) => x.id === body.job_listing_id)!;
    const sj = { id: `sj-${l.external_id}`, job_listing_id: l.id, job_listing: l, pipeline_stage_id: null, created_at: day(0), updated_at: day(0) };
    saved.push(sj);
    return r.fulfill({ json: sj });
  });
  api.on("GET", /^\/v1\/usage$/, (r) =>
    r.fulfill({
      json: {
        exempt: false,
        resets_at: day(-1),
        kinds: { live_search: { used: 1, limit: 5, left: 4, on: true } },
        shared: { jsearch_month: { used: 3, cap: 200, reserve: 20 } },
      },
    }),
  );
  api.on("GET", /^\/v1\/ai\/resumes$/, (r) => r.fulfill({ json: [] }));
  api.on("GET", /^\/v1\/users\/me\/looking-for$/, (r) =>
    r.fulfill({
      json: {
        min_pay: null,
        search_place: null,
        search_radius: null,
        search_radius_unit: "mi",
        remote_rule: "any",
        avoid_words: [],
        skip_companies: [],
        address_place: { text: "Portland, OR" },
        place: null,
        pay_words: null,
        where_words: null,
        skills: [],
      },
    }),
  );
  api.on("GET", /^\/v1\/bots\/title-suggestions$/, (r) =>
    r.fulfill({
      json: {
        titles: [
          { title: "IT Support Specialist", why: "Your last job", occupation: null },
          { title: "Help Desk Analyst", why: "Same work, another name", occupation: null },
          { title: "Desktop Support Technician", why: "Related work at your level", occupation: null },
        ],
        place: { text: "Portland, OR" },
        currency: "USD",
        resume: { id: "r1", filename: "pat-example.pdf", master: true },
        years: 3,
      },
    }),
  );
  api.on("GET", /^\/v1\/extension\/latest$/, (r) =>
    r.fulfill({ json: { version: "0.65.0", notes: "", published_at: day(1), sha256: null, download_url: "https://example.com/jc.zip" } }),
  );
  return api;
}

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
}

for (const theme of ["light", "dark"] as const) {
  for (const width of [1280, 390]) {
    const size = { width, height: width > 800 ? 900 : 844 };

    test(`find search + save @${width} ${theme}`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.setViewportSize(size);
      await seed(page, theme);
      await page.goto("/find/boards?q=IT+help+desk&location=Portland+OR&page=1");
      await expect(page.getByTestId("live-line")).toContainText("4 of 5 left today");
      await shot(page, `find-${width}-${theme}`);
      // Save one without opening it: Saved ✓ and the Undo toast.
      await page.getByRole("button", { name: "Save Desktop Support Technician I" }).click();
      await expect(page.getByTestId("saved-mark")).toHaveCount(1);
      await expect(page.getByText("Saved to My Jobs")).toBeVisible();
      await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
      await shot(page, `find-saved-${width}-${theme}`);
      expect(errors).toEqual([]);
    });

    for (const step of [1, 2, 3]) {
      test(`welcome step ${step} @${width} ${theme}`, async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        await page.setViewportSize(size);
        await seed(page, theme, { step: 0, done: false });
        await page.goto(`/welcome?step=${step}`);
        await expect(page.getByLabel(`Step ${step} of 3`)).toBeVisible();
        await shot(page, `welcome-${step}-${width}-${theme}`);
        expect(errors).toEqual([]);
      });
    }

    test(`sign-up and check inbox @${width} ${theme}`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
      await page.setViewportSize(size);
      // No session: the sign-up form, then Supabase says "confirm by email".
      await page.route("http://sb.test/**", (route) =>
        route.request().url().includes("/auth/v1/signup")
          ? route.fulfill({
              json: { id: "u1", aud: "authenticated", email: "wren.tester@example.com", user_metadata: { full_name: "Wren Tester" }, identities: [{}] },
            })
          : route.fulfill({ json: {} }),
      );
      await page.route("http://api.test/**", (route) => route.fulfill({ json: [] }));
      await page.goto("/login");
      await page.getByRole("button", { name: "Sign up" }).click();
      await page.getByLabel("Your name").fill("Wren Tester");
      await page.getByLabel("Email").fill("wren.tester@example.com");
      await page.getByLabel("Password").fill("a-long-password");
      await shot(page, `signup-${width}-${theme}`);
      await page.getByRole("button", { name: "Sign up" }).click();
      await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
      await shot(page, `check-inbox-${width}-${theme}`);
    });
  }
}
