import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { mockApp } from "./mockApp";

/**
 * Me and its short pages (spec 061 PR D) at phone (390px) and computer
 * (1280px) width, light and dark, with invented data. Each must load without
 * a crash; a full-page picture of each lands in LOOK_SHOTS (or
 * test-results/look).
 *
 * Run: npx playwright test -c playwright.mock.config.ts me-sweep
 */

const OUT = process.env.LOOK_SHOTS || join("test-results", "look");
mkdirSync(OUT, { recursive: true });

const USER = "00000000-0000-4000-8000-000000000001";
const now = new Date().toISOString();

async function seed(page: Page, theme: "light" | "dark") {
  await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
  const api = await mockApp(page);
  const json = (path: RegExp, body: unknown) => api.on("GET", path, (r) => r.fulfill({ json: body }));
  json(/^\/v1\/users\/me$/, { id: USER, email: "pat.example@example.com", name: "Pat Example", role: "user", follow_up_days: 7, review_resumes: true });
  json(/^\/v1\/onboarding$/, { welcome: { step: 3, done: true }, checklist_hidden: true, items: [], required_done: 0, required_total: 0 });
  json(/^\/v1\/attention$/, { tasks_open: 0, tasks_overdue: 0, email_review: 0, scout_review: 0, bugs_new: 0 });
  json(/^\/v1\/users\/me\/application-profile$/, {
    first_name: "Pat",
    last_name: "Example",
    email: "pat.example@example.com",
    phone: "(503) 201-4477",
    city: "Portland",
    state: "OR",
    country: "United States",
    linkedin_url: "https://linkedin.com/in/pat-example",
    github_url: null,
    portfolio_url: null,
    authorized_to_work: true,
    requires_sponsorship: false,
    willing_to_relocate: false,
    desired_salary: 55000,
    notice_period: "2 weeks",
    languages: [{ language: "Spanish", native: false, overall: 3, comprehension: null, reading: null, speaking: null, writing: null }],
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
    address_place: { text: "Portland, OR", country: "US" },
    place: { text: "Portland, OR", country: "US" },
    pay_words: "$25+/hr",
    where_words: "Portland, OR",
    skills: ["Windows", "Ticketing"],
  });
  json(/^\/v1\/users\/me\/custom-answers$/, [
    { question_key: "@background_check", question_text: "Willing to take a background check?", answer: "Yes" },
    { question_key: "which shift do you prefer", question_text: "Which shift do you prefer?", answer: "Days" },
  ]);
  json(/^\/v1\/ai\/resumes\/?$/, [
    { id: "r1", filename: "Pat Example - Main.pdf", is_active: true, is_master: true, created_at: now, file_size_bytes: 52000, mime_type: "application/pdf" },
    { id: "r2", filename: "Pat Example - Retail.pdf", is_active: false, created_at: now, file_size_bytes: 48000, mime_type: "application/pdf" },
  ]);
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
  json(/^\/v1\/ai\/cover-letters$/, [
    { id: "c1", job_listing_id: null, job_title: "", company: "", created_at: now, file_name: "My letter.pdf" },
    { id: "c2", job_listing_id: "l1", job_title: "IT Support Specialist", company: "Brightline Health", created_at: now, file_name: null },
  ]);
  json(/^\/v1\/extension\/installs$/, [{ install_id: "i1", version: "0.65.0", browser: "Chrome", last_seen_at: now }]);
  json(/^\/v1\/extension\/latest$/, { version: "0.65.0", notes: "", published_at: now, sha256: null, download_url: "https://example.com/jc.zip" });
  json(/^\/v1\/email\/account$/, {
    id: "e1",
    email_address: "pat.example@yahoo.example",
    provider: "yahoo",
    auth_type: "app_password",
    imap_host: "imap.mail.yahoo.com",
    imap_port: 993,
    status: "connected",
    last_error: null,
    last_scan_at: now,
    created_at: now,
  });
  json(/^\/v1\/me\/smart-boost$/, { on: true, consented_at: now, caps_left: { titles: 5, look: 5, answer: 5, reword: 5, suggest: 5 }, available: true });
  return api;
}

const PAGES = [
  { name: "me", path: "/me" },
  { name: "me-profile", path: "/me/profile" },
  { name: "me-wants", path: "/me/wants" },
  { name: "me-answers", path: "/me/answers" },
  { name: "me-resumes", path: "/me/resumes" },
  { name: "me-resume-skills", path: "/me/resumes/skills" },
  { name: "me-letters", path: "/me/letters" },
  { name: "me-boost", path: "/me/boost" },
  { name: "me-account", path: "/me/account" },
];

for (const theme of ["light", "dark"] as const) {
  for (const width of [1280, 390]) {
    for (const p of PAGES) {
      test(`${p.name} @${width} ${theme}`, async ({ page }) => {
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        await page.setViewportSize({ width, height: width > 800 ? 900 : 844 });
        await seed(page, theme);
        await page.goto(p.path);
        await expect(page.locator("#root *").first()).toBeAttached();
        await page.waitForLoadState("networkidle");
        await expect(page.getByText("Something went wrong")).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: join(OUT, `${p.name}-${width}-${theme}.png`), fullPage: true });
        expect(errors).toEqual([]);
      });
    }
  }
}

test("Me: typing in Profile shows the Save bar; Find a setting lists matches", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, "light");
  await page.goto("/me");
  await page.getByRole("searchbox", { name: "Find a setting" }).fill("phone");
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: join(OUT, "me-find-390-light.png"), fullPage: true });
  await page.goto("/me/profile");
  await page.getByLabel("City").fill("Salem");
  await expect(page.getByRole("region", { name: "Unsaved changes" })).toBeVisible();
  await page.screenshot({ path: join(OUT, "me-profile-savebar-390-light.png") });
});
