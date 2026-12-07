// Bugs & ideas from Job Catcher (spec 032) in a real Chromium, against the
// fake server: the owner's "Report a problem" (the page without its query,
// the version, a picture of the visible page), anyone else's with no picture
// (spec 044), and Job Catcher's own save failures are sent once, never
// "already saved".
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { ROOT, launchExtension } from "./support/launch.js";

let api;
let lab;
let ext;
const VERSION = JSON.parse(readFileSync(join(ROOT, "manifest.json"), "utf8")).version;

test.beforeAll(async () => {
  api = await startFakeApi();
  lab = await startLabServer();
  ext = await launchExtension({ apiUrl: api.url });
});

test.afterAll(async () => {
  await ext?.close();
  await lab?.close();
  await api?.close();
});

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.isOwner = false;
  api.state.bugs = [];
  api.state.bugShots = [];
  api.state.caught = [];
  // A fresh hello (it says who the owner is) and no remembered failures.
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.remove(["je_hello_at", "je_is_owner"]);
    await chrome.storage.session.remove("je_caught_sent");
  });
  await ext.seedSignedIn();
});

/**
 * The lab page in its own window, showing, and the panel in another window
 * beside it (as the real side panel is: the page stays the visible tab).
 */
async function pageAndPanel(path) {
  const tab = await ext.context.newPage();
  await tab.goto(lab.url(path));
  const tabId = await ext.tabIdOf(tab);
  const opened = ext.context.waitForEvent("page");
  await ext.worker.evaluate(
    (url) => chrome.windows.create({ url, width: 420, height: 800 }),
    `chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${tabId}`,
  );
  const panel = await opened;
  await panel.waitForLoadState();
  const errors = [];
  panel.on("pageerror", (e) => errors.push(e.message));
  return { tab, tabId, panel, errors };
}

test("the owner reports a problem with a picture of the page", async () => {
  api.state.isOwner = true;
  const { tab, panel, errors } = await pageAndPanel("/lab/posting.html?ref=mail&token=abc123#apply");
  await expect(panel.getByRole("heading", { name: "Save this job" })).toBeVisible();

  await panel.getByRole("button", { name: "Report a problem" }).click();
  const form = panel.getByRole("form", { name: "Report a problem" });
  await expect(form.getByRole("button", { name: "Send" })).toBeDisabled();
  await form.getByLabel("What happened?").fill("Résumé didn't attach\nThe drop zone stayed empty.");
  await form.getByLabel("Add a picture of this page").check();
  await form.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("Sent to Bugs & ideas, with a picture of the page.")).toBeVisible({ timeout: 15000 });

  expect(api.state.bugs).toHaveLength(1);
  const bug = api.state.bugs[0];
  expect(bug).toMatchObject({
    type: "bug",
    section: "job_catcher",
    title: "Résumé didn't attach",
    actual: "Résumé didn't attach\nThe drop zone stayed empty.",
    place: "localhost/lab/posting.html",
    source: "owner",
    context: { job_catcher: VERSION, device: "computer" },
  });
  expect(bug.context.browser).toBeTruthy();
  expect(JSON.stringify(bug)).not.toContain("token");
  expect(api.state.bugShots).toEqual([{ id: "bug-1", type: "image/jpeg", bytes: expect.any(Number) }]);
  expect(api.state.bugShots[0].bytes).toBeGreaterThan(0);
  const sent = api.calls("/v1/admin/bugs")[0];
  expect(sent.method).toBe("POST");

  // Again, without a picture: just the report.
  await panel.getByRole("button", { name: "Report a problem" }).click();
  await form.getByLabel("What happened?").fill("Save button missing");
  await form.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("Sent to Bugs & ideas.", { exact: true })).toBeVisible({ timeout: 15000 });
  expect(api.state.bugs).toHaveLength(2);
  expect(api.state.bugShots).toHaveLength(1);
  expect(errors).toEqual([]);
  await Promise.all([tab.close(), panel.close()]);
});

test("a report that can't be sent says why, and the panel carries on", async () => {
  api.state.isOwner = true;
  const { tab, panel } = await pageAndPanel("/lab/posting.html");
  await panel.getByRole("button", { name: "Report a problem" }).click();
  api.override("/v1/admin/bugs", { status: 422, body: { detail: "Give it a title." } });
  await panel.getByLabel("What happened?").fill("Something odd");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByRole("alert")).toHaveText("Give it a title.");
  // The rest of the panel still works.
  await expect(panel.getByRole("heading", { name: "Save this job" })).toBeVisible();
  await Promise.all([tab.close(), panel.close()]);
});

test("a report is sent once, never retried on a slow or waking server", async () => {
  api.state.isOwner = true;
  const { tab, panel } = await pageAndPanel("/lab/posting.html");
  await panel.getByRole("button", { name: "Report a problem" }).click();
  api.override("/v1/admin/bugs", { status: 503, body: { detail: "Waking up" } });
  await panel.getByLabel("What happened?").fill("Something odd");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByRole("alert")).toHaveText("Waking up");
  expect(api.calls("/v1/admin/bugs")).toHaveLength(1);
  await Promise.all([tab.close(), panel.close()]);
});

test("moving to another page closes the form: a note is never sent with the wrong page", async () => {
  api.state.isOwner = true;
  const { tab, tabId, panel } = await pageAndPanel("/lab/posting.html");
  await panel.getByRole("button", { name: "Report a problem" }).click();
  await expect(panel.getByText("About localhost/lab/posting.html")).toBeVisible();
  await panel.getByLabel("What happened?").fill("Save button missing");

  await tab.goto(lab.url("/lab/classic.html"));
  await expect(panel.getByText("The page changed, so the report closed.", { exact: false })).toBeVisible({ timeout: 10000 });
  await expect(panel.getByRole("form", { name: "Report a problem" })).toHaveCount(0);
  // Open again: the note is kept, now about this page.
  await panel.getByRole("button", { name: "Report a problem" }).click();
  await expect(panel.getByText("About localhost/lab/classic.html")).toBeVisible();
  await expect(panel.getByLabel("What happened?")).toHaveValue("Save button missing");
  expect(api.state.bugs).toEqual([]);

  // The background checks too: a note written on another page is refused.
  const res = await ext.bg({ type: "reportProblem", tabId, page: "localhost/lab/posting.html", what: "x", picture: false });
  expect(res).toEqual({ ok: false, error: "The page changed. Open the report again on this page." });
  expect(api.calls("/v1/admin/bugs")).toHaveLength(0);

  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("Sent to Bugs & ideas.", { exact: true })).toBeVisible({ timeout: 15000 });
  expect(api.state.bugs.map((b) => b.place)).toEqual(["localhost/lab/classic.html"]);
  await Promise.all([tab.close(), panel.close()]);
});

test("anyone signed in reports a problem (spec 044), with no picture", async () => {
  const { tab, tabId, panel } = await pageAndPanel("/lab/posting.html?token=abc123");
  await expect(panel.getByRole("heading", { name: "Save this job" })).toBeVisible();
  await expect.poll(() => api.state.hellos.length).toBeGreaterThan(0);
  await panel.waitForTimeout(500);

  // From Settings: it opens under This page, about this page.
  await panel.getByRole("navigation", { name: "Job Catcher" }).getByRole("button", { name: "Me", exact: true }).click();
  await panel.getByRole("button", { name: "Report a problem" }).click();
  const form = panel.getByRole("form", { name: "Report a problem" });
  await expect(form).toBeVisible();
  await expect(panel.getByText("About localhost/lab/posting.html")).toBeVisible();
  await expect(form.getByLabel("Add a picture of this page")).toHaveCount(0);
  await form.getByLabel("What happened?").fill("The pay didn't show");
  await form.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("Sent. Thank you: we'll look into it.")).toBeVisible({ timeout: 15000 });
  expect(api.calls("/v1/admin/bugs")).toHaveLength(0);
  expect(api.state.bugs).toEqual([
    {
      id: "bug-1",
      source: "user",
      what: "The pay didn't show",
      section: "job_catcher",
      place: "localhost/lab/posting.html",
      context: { job_catcher: VERSION, browser: expect.any(String), device: "computer" },
    },
  ]);

  // A picture is the owner's only: refused before one is taken.
  const res = await ext.bg({ type: "reportProblem", tabId, what: "Not mine to send", picture: true });
  expect(res).toEqual({ ok: false, error: "Only the app's owner can send reports from here." });
  expect(api.state.bugShots).toEqual([]);
  await Promise.all([tab.close(), panel.close()]);
});

test("Job Catcher sends its own save failure once, never an 'already saved'", async () => {
  const url = `${lab.url("/lab/posting.html")}?utm=mail&email=wren%40example.com`;
  const job = { title: "Help Desk Analyst", company: "Vellacor Robotics", location: "Remote", url };

  api.override("/v1/saved-jobs/manual", { status: 409, body: { detail: "Already saved" } });
  expect((await ext.bg({ type: "saveJob", job })).ok).toBe(false);
  api.override("/v1/saved-jobs/manual", { status: 500, body: { detail: "Internal Server Error" } });
  expect((await ext.bg({ type: "saveJob", job })).error).toBe("Internal Server Error");
  expect((await ext.bg({ type: "saveJob", job })).ok).toBe(false);

  await expect.poll(() => api.state.caught.length).toBe(1);
  expect(api.state.caught[0]).toEqual({
    section: "job_catcher",
    kind: "save_failed",
    place: "localhost/lab/posting.html",
    message: "Internal Server Error",
    context: { job_catcher: VERSION },
  });
  expect(JSON.stringify(api.state.caught)).not.toContain("wren");
});

test("a report is about the page picked: one seen lately, not whatever tab is open (spec 054)", async () => {
  api.state.isOwner = true;
  await ext.worker.evaluate(() => chrome.storage.session.remove("je_recent_pages"));
  // The page the problem was on, seen first; the report is written later on another.
  const earlier = await ext.context.newPage();
  await earlier.goto(lab.url("/lab/classic.html?step=2"));
  await expect
    .poll(() => ext.worker.evaluate(async () => (await chrome.storage.session.get("je_recent_pages")).je_recent_pages?.length || 0))
    .toBeGreaterThan(0);
  const { tab, tabId, panel } = await pageAndPanel("/lab/posting.html");
  await panel.getByRole("button", { name: "Report a problem" }).click();
  const form = panel.getByRole("form", { name: "Report a problem" });
  const which = form.getByLabel("Which page is it about?");
  await expect(which).toHaveValue("localhost/lab/posting.html");
  await expect(form.getByLabel("Add a picture of this page")).toBeVisible();
  await which.selectOption("localhost/lab/classic.html");
  await expect(panel.getByText("About localhost/lab/classic.html")).toBeVisible();
  // A picture is of the page showing now: not offered for another page.
  await expect(form.getByLabel("Add a picture of this page")).toHaveCount(0);
  await form.getByLabel("What happened?").fill("Phone box stayed empty");
  await form.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("Sent to Bugs & ideas.", { exact: true })).toBeVisible({ timeout: 15000 });
  expect(api.state.bugs.map((b) => b.place)).toEqual(["localhost/lab/classic.html"]);
  expect(api.state.bugShots).toEqual([]);

  // Only a page seen lately can be named; never with a picture.
  const unseen = await ext.bg({ type: "reportProblem", tabId, about: "other.example.com/apply", what: "x", picture: false });
  expect(unseen).toEqual({ ok: false, error: "Pick the page from the list, then send." });
  const shot = await ext.bg({ type: "reportProblem", tabId, about: "localhost/lab/classic.html", what: "x", picture: true });
  expect(shot).toEqual({ ok: false, error: "A picture is only of the page showing now." });
  expect(api.state.bugs).toHaveLength(1);
  await Promise.all([earlier.close(), tab.close(), panel.close()]);
});

test("a one-page app's pages can be picked: moves without a page load are seen, and named by their path (spec 056 D3)", async () => {
  await ext.worker.evaluate(() => chrome.storage.session.remove("je_recent_pages"));
  // Like the tester: the problem was on Profile; the report is written back on My Jobs.
  const { tab, panel } = await pageAndPanel("/lab/one-page-app.html");
  await tab.getByRole("link", { name: "Profile" }).click();
  await expect(tab).toHaveURL(/\/lab\/app\/me\/profile$/);
  await expect(panel.getByText("localhost/lab/app/me/profile")).toHaveCount(0); // (no form yet)
  await tab.getByRole("link", { name: "My Jobs" }).click();
  await expect(tab).toHaveURL(/\/lab\/one-page-app\.html$/);
  await expect
    .poll(() =>
      ext.worker.evaluate(async () =>
        ((await chrome.storage.session.get("je_recent_pages")).je_recent_pages || []).map((p) => p.place),
      ),
    )
    .toContain("localhost/lab/app/me/profile");
  await panel.getByRole("button", { name: "Report a problem" }).click();
  const form = panel.getByRole("form", { name: "Report a problem" });
  const which = form.getByLabel("Which page is it about?");
  await expect(which).toHaveValue("localhost/lab/one-page-app.html");
  // Every page has the same tab title: each choice says which page it is.
  await expect(which.locator("option", { hasText: "/lab/app/me/profile" })).toHaveCount(1);
  await which.selectOption("localhost/lab/app/me/profile");
  await expect(panel.getByText("About localhost/lab/app/me/profile")).toBeVisible();
  await form.getByLabel("What happened?").fill("Months lost after Save");
  await form.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("Sent. Thank you: we'll look into it.")).toBeVisible({ timeout: 15000 });
  expect(api.state.bugs.map((b) => b.place)).toEqual(["localhost/lab/app/me/profile"]);
  await Promise.all([tab.close(), panel.close()]);
});
