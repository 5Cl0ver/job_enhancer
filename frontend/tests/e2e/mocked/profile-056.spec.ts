import { expect, test } from "@playwright/test";
import { mockApp } from "./mockApp";

/**
 * Me › Profile in a real browser (spec 056): dates typed and saved with no
 * Tab, dates that can't be saved say so, changes not saved yet are said (and
 * asked about before a reload), and the phone type. Invented person.
 */

const RESUME = { id: "00000000-0000-4000-8000-000000000041", filename: "Pat_Example_Resume.pdf", is_active: true, is_master: false, created_at: "2026-12-06T10:00:00Z" };
const DETAILS = {
  resume_id: RESUME.id,
  filename: RESUME.filename,
  read: true,
  work: [{ title: "Support Tech", company: "Example Co", location: "Springfield", start_month: null, start_year: null, end_month: null, end_year: null, current: false, description: "Tickets" }],
  education: [],
  skills: [],
  certifications: [],
  websites: [],
  text: "",
};
const PROFILE = { first_name: "Pat", last_name: "Example", phone: null, phone_country: "US", phone_type: null };

async function profilePage(page: import("@playwright/test").Page) {
  const api = await mockApp(page);
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let details = DETAILS;
  let profile: Record<string, unknown> = PROFILE;
  api.on("GET", /^\/v1\/ai\/resumes$/, (r) => r.fulfill({ json: [RESUME] }));
  api.on("GET", /\/details$/, (r) => r.fulfill({ json: details }));
  api.on("PUT", /\/details$/, (r) => {
    const body = r.request().postDataJSON();
    sent.push({ path: "details", body });
    details = { ...details, ...body };
    return r.fulfill({ json: details });
  });
  api.on("GET", /^\/v1\/users\/me\/application-profile$/, (r) => r.fulfill({ json: profile }));
  api.on("PUT", /^\/v1\/users\/me\/application-profile$/, (r) => {
    const body = r.request().postDataJSON();
    sent.push({ path: "profile", body });
    profile = { ...profile, ...body };
    return r.fulfill({ json: profile });
  });
  api.on("GET", /^\/v1\/users\/me$/, (r) => r.fulfill({ json: { id: "u1", email: "pat.example@example.com", role: "user" } }));
  await page.goto("/me/profile");
  await expect(page.getByLabel("Job 1 title")).toHaveValue("Support Tech");
  return sent;
}

test("a month and year typed then Save pressed at once (no Tab) are saved and still there after a reload", async ({ page }) => {
  const sent = await profilePage(page);
  await page.getByLabel("Job 1 start month").click();
  await page.keyboard.type("03");
  await page.getByLabel("Job 1 start year").click();
  await page.keyboard.type("2023");
  await expect(page.getByText("You have changes here that aren't saved yet. Press Save details.")).toBeVisible();
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();
  expect(sent.at(-1)?.body.work).toEqual([expect.objectContaining({ start_month: 3, start_year: 2023 })]);
  await page.reload();
  await expect(page.getByLabel("Job 1 start month")).toHaveValue("03");
  await expect(page.getByLabel("Job 1 start year")).toHaveValue("2023");
});

test("a date that can't be saved says why and nothing is sent; leaving with changes not saved asks first", async ({ page }) => {
  const sent = await profilePage(page);
  await page.getByLabel("Job 1 end month").click();
  await page.keyboard.type("13");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("End month: A month is 1 to 12.")).toBeVisible();
  await expect(page.getByText("Not saved: fix the date in red first.")).toBeVisible();
  expect(sent).toEqual([]);
  // Another card's Save doesn't save these: the page says so, and a reload asks.
  let asked = false;
  page.on("dialog", (d) => {
    asked = d.type() === "beforeunload";
    return d.dismiss();
  });
  await page.reload({ timeout: 3000 }).catch(() => {}); // dismissed: the page stays
  expect(asked).toBe(true);
});

test("a start date typed in part says to finish it; the phone type is kept (Mobile until changed)", async ({ page }) => {
  const sent = await profilePage(page);
  await expect(page.locator("#ap-phone-type")).toHaveText("Mobile");
  await page.locator("#ap-start").click();
  await page.keyboard.type("0315");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Finish the date (month, day and year) or clear it, then save.")).toBeVisible();
  expect(sent).toEqual([]);
  // Back in the box: the year after month and day.
  await page.locator("#ap-start").click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("2027");
  await page.getByLabel("Phone type").click();
  await page.getByRole("option", { name: "Work" }).click();
  await expect(page.getByText("Not saved yet")).toBeVisible();
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();
  expect(sent.at(-1)?.body).toMatchObject({ start_date: "2027-03-15", phone_type: "work" });
  await page.reload();
  await expect(page.locator("#ap-phone-type")).toHaveText("Work");
});
