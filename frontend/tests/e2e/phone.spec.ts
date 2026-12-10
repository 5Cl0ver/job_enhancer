import { expect, test } from "@playwright/test";
import { requireCredentials, signIn } from "./helpers";

// A phone: the measurements behind specs/005-phone-experience (SC-001..004).
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const PAGES = [
  "/jobs",
  "/email-updates",
  "/search",
  "/search?tab=scout",
  "/search?tab=scout&view=history",
  "/matches",
  "/me",
  "/me/account",
  "/jobs/folders",
];

test.describe("Phone layout", () => {
  test.beforeEach(async ({ page }) => {
    requireCredentials();
    await signIn(page);
  });

  test("opens on Today with a five-slot bottom bar (spec 049 F)", async ({ page }) => {
    await expect(page).toHaveURL(/\/today/);
    const bar = page.getByRole("navigation", { name: "Main" });
    await expect(bar.locator("a, button")).toHaveText([/Today/, /Jobs/, /Find/, /Inbox/, /Me/]);
    // Ask moved to the top bar (spec 061).
    await expect(page.getByRole("banner").getByRole("button", { name: /Ask/ })).toBeVisible();
  });

  test("Email updates is one tap from anywhere", async ({ page }) => {
    await page.goto("/me/account");
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Inbox/ }).click();
    await expect(page).toHaveURL(/\/email-updates/);
  });

  test("Me holds everything about you and Sign out", async ({ page }) => {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Me/ }).click();
    await expect(page.getByRole("link", { name: /Account/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  });

  test("no page scrolls sideways", async ({ page }) => {
    for (const path of PAGES) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(wide, `${path} is wider than the screen`).toBe(false);
    }
  });

  test("My Jobs shows jobs straight away, a page at a time", async ({ page }) => {
    await page.goto("/jobs");
    const rows = page.locator("main ul > li a[href^='/jobs/']");
    await expect(rows.first()).toBeVisible();
    // The first job starts within 200px of the top, and at most one page is drawn.
    expect((await rows.first().boundingBox())!.y).toBeLessThanOrEqual(200);
    expect(await rows.count()).toBeLessThanOrEqual(30);
  });

  test("buttons in the page are big enough for a thumb", async ({ page }) => {
    for (const path of ["/jobs", "/email-updates", "/search", "/search?tab=scout", "/me/account"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const small = await page.evaluate(() =>
        // A switch keeps its small look; its tap area is padded out around it.
        [...document.querySelectorAll("main button:not([role=switch])")]
          .map((b) => b.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height < 44).length,
      );
      expect(small, `${path} has buttons under 44px tall`).toBe(0);
    }
  });

  // specs/006-know-where-things-are: the same organising on a phone.
  test("a job says where it came from, and opens a fix-the-name sheet", async ({ page }) => {
    await page.goto("/jobs");
    const row = page.locator("main ul > li a[href^='/jobs/']").first();
    await expect(row).toBeVisible();
    await row.click();
    await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]+/);
    await page.getByRole("button", { name: "Rename" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByLabel("Job title")).toBeVisible();
    // A bottom sheet: inside the screen once it has slid up, fields thumb-sized.
    await expect
      .poll(async () => Math.round(((await sheet.boundingBox())!.y + (await sheet.boundingBox())!.height)))
      .toBeLessThanOrEqual(845);
    for (const label of ["Job title", "Company", "Place"]) {
      expect((await sheet.getByLabel(label).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  });

  test("the filters sheet holds Where from when jobs say where they came from", async ({ page }) => {
    await page.goto("/jobs");
    await page.getByRole("button", { name: /Filters/ }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByLabel("Collection")).toBeVisible();
    const whereFrom = sheet.getByLabel("Where from");
    if (await whereFrom.count()) {
      expect((await whereFrom.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  });

  test("a Scout search chooses its collection, in a form that fits", async ({ page }) => {
    await page.goto("/search?tab=scout");
    await page.waitForLoadState("networkidle");
    const edit = page.getByRole("button", { name: /^Edit / }).first();
    test.skip(!(await edit.count()), "No saved Scout search on this account");
    await edit.click();
    const form = page.getByRole("dialog");
    await expect(form.getByRole("combobox", { name: "Save into" })).toBeVisible();
    await expect(form.getByRole("switch", { name: "Save good fits without asking" })).toBeVisible();
    const wide = await form.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(wide).toBe(false);
  });
});
