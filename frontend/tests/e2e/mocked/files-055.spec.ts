import { expect, test, type Page } from "@playwright/test";
import { mockApp, twoPagePdf } from "./mockApp";

/**
 * Every résumé pick ends in words that stay (spec 055), in a real browser:
 * the box is clicked like a person would, the browser's own file chooser
 * gets the file, and a minute later (the toast long gone) the line under
 * the box still says what happened. Invented files throughout.
 */

const PDF = { name: "Pat_Example_Resume.pdf", mimeType: "application/pdf", buffer: twoPagePdf() };
const line = (page: Page) => page.getByRole("main").locator('[role="status"], [role="alert"]');

const saved = (extra: Record<string, unknown> = {}) => ({
  id: "00000000-0000-4000-8000-000000000031",
  user_id: "00000000-0000-4000-8000-000000000001",
  filename: PDF.name,
  mime_type: "application/pdf",
  file_size_bytes: 1200,
  is_active: true,
  is_master: false,
  document_id: null,
  created_at: "2026-12-06T10:00:00Z",
  ...extra,
});

async function choose(page: Page) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByText("click to browse").click();
  await (await chooser).setFiles(PDF);
}

test("the same file again: 'You already have …' is still there after the toast fades", async ({ page }) => {
  const api = await mockApp(page);
  api.on("GET", /^\/v1\/ai\/resumes$/, (r) => r.fulfill({ json: [saved()] }));
  api.on("POST", /^\/v1\/ai\/resumes$/, (r) => r.fulfill({ status: 201, json: saved({ already_had: true }) }));
  await page.clock.install();
  await page.goto("/me/resumes");
  await choose(page);
  await expect(line(page)).toHaveText(`You already have ${PDF.name}`);
  await page.clock.fastForward(61_000);
  await expect(page.getByText("You already have this résumé")).toHaveCount(0); // the toast is gone
  await expect(line(page)).toHaveText(`You already have ${PDF.name}`);
});

test("a new file: 'Added …' stays under the box and the file is in the list", async ({ page }) => {
  const api = await mockApp(page);
  let list: unknown[] = [];
  api.on("GET", /^\/v1\/ai\/resumes$/, (r) => r.fulfill({ json: list }));
  api.on("POST", /^\/v1\/ai\/resumes$/, (r) => {
    list = [saved()];
    return r.fulfill({ status: 201, json: saved() });
  });
  await page.clock.install();
  await page.goto("/me/resumes");
  await choose(page);
  await page.clock.fastForward(61_000);
  await expect(line(page)).toHaveText(`Added ${PDF.name}`);
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: PDF.name })).toBeVisible();
});

test("an upload the server never answers ends in a plain error after a minute", async ({ page }) => {
  const api = await mockApp(page);
  api.on("GET", /^\/v1\/ai\/resumes$/, (r) => r.fulfill({ json: [] }));
  api.on("POST", /^\/v1\/ai\/resumes$/, () => new Promise<void>(() => {})); // never answers
  await page.clock.install();
  await page.goto("/me/resumes");
  await choose(page);
  await expect(line(page)).toHaveText(`Uploading ${PDF.name}…`);
  await page.clock.fastForward(61_000);
  await expect(line(page)).toHaveText("The upload took too long. Try again.");
  await expect(page.getByText("Drop your résumé here or click to browse")).toBeVisible();
});
