// The redesigned side panel (spec 015, Story 7): every action the old panel
// had, in each context, against the fake server — plus both themes and the
// app's contrast. The panel is opened as a page next to a real tab (?tab=).
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { FIXTURES, ROOT, launchExtension } from "./support/launch.js";
import { openList } from "./support/panel.js";

let api;
let lab;
let ext;

const APPLY_URL = "https://careers.vellacor.example/apply/42";
const MYJOBS_URL = "https://myjobs.indeed.com/applied";

const JOBS = () => [
  {
    id: "s1",
    job_listing_id: "l1",
    title: "Help Desk Analyst",
    company: "Vellacor Robotics",
    location: "Springfield, IL",
    url: "https://vellacor.example/jobs/3",
    applied_at: null,
  },
  {
    id: "s2",
    job_listing_id: "l2",
    title: "IT Support Specialist",
    company: "Quillstone",
    location: "Remote",
    url: "https://quillstone.example/jobs/7",
    applied_at: "2026-11-20T10:00:00Z",
  },
];

test.beforeAll(async () => {
  api = await startFakeApi();
  lab = await startLabServer();
  ext = await launchExtension({ apiUrl: api.url });
  const apply = readFileSync(join(ROOT, "test", "lab", "classic.html"), "utf8").replace(
    /<title>[^<]*<\/title>/,
    "<title>Apply: Help Desk Analyst at Vellacor Robotics</title>",
  );
  await ext.context.route(APPLY_URL, (r) => r.fulfill({ status: 200, contentType: "text/html", body: apply }));
  const myJobs = readFileSync(join(FIXTURES, "indeed-myjobs.html"), "utf8");
  await ext.context.route(MYJOBS_URL, (r) => r.fulfill({ status: 200, contentType: "text/html", body: myJobs }));
  await ext.context.route("https://claude.ai/**", (r) =>
    r.fulfill({ status: 200, contentType: "text/html", body: "<title>Claude</title><p>Claude</p>" }),
  );
});

test.afterAll(async () => {
  await ext?.close();
  await lab?.close();
  await api?.close();
});

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.jobs = JOBS();
  api.state.jobsVersion++;
  api.state.claudeProjectUrl = "";
  api.state.aiWriting = false;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_staged_resume", "je_claude_url", "je_not_this"]));
  await ext.seedSignedIn();
});

/** Open a tab at `url`, then the panel beside it. */
async function panelFor(url, { scheme = "light" } = {}) {
  const tab = await ext.context.newPage();
  await tab.goto(url);
  const tabId = await ext.worker.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id, url);
  const panel = await ext.context.newPage();
  const errors = [];
  panel.on("pageerror", (e) => errors.push(e.message));
  await panel.setViewportSize({ width: 380, height: 760 });
  await panel.emulateMedia({ colorScheme: scheme });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${tabId}`);
  return { tab, panel, errors };
}

/** The view on screen (the others stay mounted, hidden). */
const shown = (panel) => panel.locator("main > div:not([hidden])");

const nav = (panel, name) => panel.getByRole("navigation").getByRole("button", { name }).click();

test("tabs are This page · My Jobs · Write · Me; Open app lands on My Jobs (049 F)", async () => {
  const { tab, panel, errors } = await panelFor(lab.url("/lab/posting.html"));
  await expect(panel.getByRole("heading", { name: "Save this job" })).toBeVisible();
  await expect(panel.getByRole("navigation").getByRole("button")).toHaveText(["This page", "My Jobs", "Write", "Me"]);
  const [app] = await Promise.all([
    ext.context.waitForEvent("page"),
    panel.getByRole("button", { name: "Open app", exact: true }).click(),
  ]);
  await expect.poll(() => new URL(app.url()).pathname).toBe("/jobs");
  expect(errors).toEqual([]);
  await Promise.all([tab.close(), panel.close(), app.close()]);
});

test("sign in, then sign out from Me", async () => {
  await ext.worker.evaluate(() => chrome.storage.local.clear());
  const { tab, panel, errors } = await panelFor(lab.url("/lab/posting.html"));
  await expect(panel.getByRole("heading", { name: "Sign in to Job Catcher" })).toBeVisible();
  await panel.getByRole("button", { name: "or sign in with a password" }).click();
  await panel.getByLabel("Email").fill("wren@example.com");
  await panel.getByLabel("Password").fill("not-a-real-password");
  await panel.getByRole("button", { name: "Sign in" }).click();
  await expect(panel.getByRole("heading", { name: "Save this job" })).toBeVisible();
  expect(api.calls("/auth/v1/token")).toHaveLength(1);

  await nav(panel, "Me");
  await expect(panel.getByText("wren@example.com")).toBeVisible();
  await panel.getByRole("button", { name: "Sign out" }).click();
  // It asks first (069 C).
  await panel.getByTestId("sign-out-confirm").getByRole("button", { name: "Sign out" }).click();
  await expect(panel.getByRole("heading", { name: "Sign in to Job Catcher" })).toBeVisible();
  expect(errors).toEqual([]);
  await Promise.all([tab.close(), panel.close()]);
});

test("save a posting in one press, then open it in My Jobs (spec 044)", async () => {
  const { tab, panel, errors } = await panelFor(lab.url("/lab/posting.html"));
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByText("Saved: Field Service Technician at Tidewell Labs")).toBeVisible();
  // No form to check first: what the page says is saved, and changed in the app.
  await expect(panel.getByLabel("Job title")).toHaveCount(0);
  const [{ body }] = api.calls("/v1/saved-jobs/manual");
  expect(body).toMatchObject({
    title: "Field Service Technician",
    company: "Tidewell Labs",
    salary_min: 52000,
    salary_max: 64000,
    origin: "extension",
  });
  expect(body.location).toMatch(/Harborview/);
  expect(body.description).toMatch(/repair lab equipment/);
  // Checked after, not before: each detail is one tap to fix.
  const card = panel.getByTestId("saved-card");
  await expect(card.getByRole("button", { name: /^Fix pay: \$52,000 – \$64,000/ })).toBeVisible();
  await card.getByRole("button", { name: "Fix company: Tidewell Labs" }).click();
  await card.getByLabel("Company").fill("Tidewell Labs West");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("button", { name: "Fix company: Tidewell Labs West" })).toBeVisible();
  expect(api.calls().filter((c) => c.path.endsWith("/listing")).map((c) => c.body)).toEqual([{ company: "Tidewell Labs West" }]);
  const opened = ext.context.waitForEvent("page");
  await panel.getByRole("button", { name: "Open it in My Jobs" }).click();
  const appTab = await opened;
  await expect.poll(() => appTab.url()).toMatch(/\/jobs\/listing-\d+$/);
  await appTab.close();
  await nav(panel, "My Jobs");
  await expect(shown(panel).getByText("Field Service Technician")).toBeVisible();
  expect(errors).toEqual([]);
  await Promise.all([tab.close(), panel.close()]);
});

test("saving a job you already have warns first", async () => {
  api.state.jobs.push({
    id: "s3",
    job_listing_id: "l3",
    title: "Field Service Technician",
    company: "Tidewell Labs",
    location: "Harborview, OR",
    url: "",
    applied_at: null,
  });
  api.state.jobsVersion++;
  const { tab, panel } = await panelFor(lab.url("/lab/posting.html"));
  // A page like a saved job: the save card is folded ("Save this page as a new job").
  await panel.getByRole("button", { name: "Save this page as a new job" }).click();
  await expect(panel.getByText(/You already saved/)).toBeVisible();
  await expect(panel.getByRole("button", { name: "Save a second copy" })).toBeVisible();
  await panel.getByRole("button", { name: "Cancel" }).click();
  expect(api.calls("/v1/saved-jobs/manual")).toHaveLength(0);
  await Promise.all([tab.close(), panel.close()]);
});

test("My jobs: search, mark applied, and a failed load offers Retry", async () => {
  api.override("GET /v1/saved-jobs/summary", { status: 500, body: { detail: "boom" } });
  const { tab, panel } = await panelFor(lab.url("/lab/posting.html"));
  await nav(panel, "My Jobs");
  await expect(panel.getByRole("alert")).toBeVisible();
  api.reset();
  await panel.getByRole("button", { name: "Retry" }).click();
  await expect(shown(panel).getByText("Help Desk Analyst")).toBeVisible();
  await expect(panel.getByText("Applied", { exact: true })).toBeVisible();

  await panel.getByLabel("Search my jobs").fill("quill");
  await expect(shown(panel).getByText("Help Desk Analyst")).toHaveCount(0);
  // The count says how many of how many the search shows (spec 050).
  await expect(shown(panel).getByTestId("jobs-count")).toHaveText(/\(\d+ of \d+\)/);
  await panel.getByLabel("Search my jobs").fill("");

  const row = panel.getByRole("listitem").filter({ hasText: "Help Desk Analyst" });
  // A tap on the job opens its details: the posting and the app, one tap each.
  await row.getByRole("button", { name: /Help Desk Analyst/, expanded: false }).click();
  await expect(row.getByRole("button", { name: "Open the posting for Help Desk Analyst" })).toBeVisible();
  // Mark applied, then Undo: nothing is sent.
  await row.getByRole("button", { name: "Mark Help Desk Analyst applied" }).click();
  await expect(row.getByText("Applied", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Undo marking Help Desk Analyst applied" }).click();
  await expect(row.getByRole("button", { name: "Mark Help Desk Analyst applied" })).toBeVisible();
  await panel.waitForTimeout(6000);
  expect(api.calls("/v1/saved-jobs/mark-applied")).toHaveLength(0);
  // Mark applied and leave it: sent once the Undo time is up.
  await row.getByRole("button", { name: "Mark Help Desk Analyst applied" }).click();
  await expect(row.getByText("Applied", { exact: true })).toBeVisible();
  await expect.poll(() => api.calls("/v1/saved-jobs/mark-applied").length, { timeout: 10000 }).toBe(1);
  expect(api.calls("/v1/saved-jobs/mark-applied")[0].body).toEqual({
    title: "Help Desk Analyst",
    company: "Vellacor Robotics",
    saved_job_id: "s1", // that exact job, no guessing by name
  });
  await Promise.all([tab.close(), panel.close()]);
});

test("My jobs: Mark applied keeps its Undo through a search, and is still sent when the panel closes (050 E)", async () => {
  const { tab, panel } = await panelFor(lab.url("/lab/posting.html"));
  await nav(panel, "My Jobs");
  const row = panel.getByRole("listitem").filter({ hasText: "Help Desk Analyst" });
  await row.getByRole("button", { name: "Mark Help Desk Analyst applied" }).click();
  // A search hides the row, then shows it again: its Undo is still there, nothing sent.
  await panel.getByLabel("Search my jobs").fill("quill");
  await expect(shown(panel).getByText("Help Desk Analyst")).toHaveCount(0);
  await panel.getByLabel("Search my jobs").fill("");
  await expect(row.getByRole("button", { name: "Undo marking Help Desk Analyst applied" })).toBeVisible();
  expect(api.calls("/v1/saved-jobs/mark-applied")).toHaveLength(0);
  // Closed within the 5 s: the press still goes in.
  await panel.close();
  await expect.poll(() => api.calls("/v1/saved-jobs/mark-applied").length, { timeout: 10000 }).toBe(1);
  expect(api.calls("/v1/saved-jobs/mark-applied")[0].body).toMatchObject({ saved_job_id: "s1" });
  await tab.close();
});

test("applying: the panel knows the job, fills the page, and marks it applied", async () => {
  const { tab, panel, errors } = await panelFor(APPLY_URL);
  await expect(panel.getByText("Vellacor Robotics ·", { exact: true })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Help Desk Analyst" })).toBeVisible();
  await panel.getByRole("button", { name: "Autofill this page" }).click();
  await expect(tab.locator("#first")).toHaveValue("Wren", { timeout: 10000 });
  await expect(panel.getByTestId("fill-headline")).toHaveText(/^\d+ of \d+ filled$/);
  await expect(panel.getByTestId("never-submits")).toContainText("Job Catcher never does.");
  await panel.getByRole("button", { name: /mark applied/ }).click();
  await expect(panel.getByText("Tracked as applied")).toBeVisible();
  expect(errors).toEqual([]);
  await Promise.all([tab.close(), panel.close()]);
});

test("Greenhouse: another company's look-alike job is never linked; save this one, open it in the app", async () => {
  const GH = "https://job-boards.greenhouse.io/opalinepay/jobs/7002";
  const page = readFileSync(join(ROOT, "test", "lab", "classic.html"), "utf8").replace(
    /<title>[^<]*<\/title>/,
    "<title>Job Application for Software Engineer II, Fullstack (Ads Platform) at Opaline Pay</title>",
  );
  await ext.context.route(GH, (r) => r.fulfill({ status: 200, contentType: "text/html", body: page }));
  // Two saved Greenhouse jobs at other companies — one a near look-alike title.
  api.state.jobs = [
    { id: "g1", job_listing_id: "gl1", title: "Software Engineer I", company: "Brightfold", location: "Remote", url: "https://job-boards.greenhouse.io/brightfold/jobs/4001", applied_at: null },
    { id: "g2", job_listing_id: "gl2", title: "Software Engineer", company: "Kestrel Analytics", location: "Remote", url: "https://boards.greenhouse.io/kestrel/jobs/5003", applied_at: null },
  ];
  api.state.jobsVersion++;
  const { tab, panel, errors } = await panelFor(GH);
  await expect(panel.getByText("Applying on Greenhouse")).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Application in progress" })).toBeVisible();
  await expect(shown(panel).getByText("Software Engineer I", { exact: true })).toHaveCount(0);
  // Mark applied is there (spec 052), for this page's own job, never a look-alike.
  await expect(panel.getByRole("button", { name: /mark applied/ })).toBeVisible();

  // Saving is always there.
  // One press reads the page; a company it can't read is asked for first.
  await panel.getByRole("button", { name: "Not saved yet? Save this job" }).click();
  await panel.getByLabel("Job title").fill("Software Engineer II, Fullstack (Ads Platform)");
  await panel.getByLabel("Company").fill("Opaline Pay");
  await panel.getByRole("button", { name: "Save to My Jobs" }).click();
  await expect(panel.getByText("Saved: Software Engineer II, Fullstack (Ads Platform) at Opaline Pay")).toBeVisible();
  expect(api.calls("/v1/saved-jobs/manual")[0].body.url).toBe(GH);

  // Now the page is that saved job: its title, Open in app, still a Save link.
  await expect(panel.getByRole("heading", { name: "Software Engineer II, Fullstack (Ads Platform)" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Save this job" })).toBeVisible();
  const opened = ext.context.waitForEvent("page");
  await panel.getByRole("button", { name: "Open in My Jobs" }).click();
  const appTab = await opened;
  await expect.poll(() => appTab.url()).toBe(`${api.url}/jobs/listing-3`);
  await appTab.close();

  // Not this job: the link goes, and stays gone for this page.
  await panel.getByRole("button", { name: "Not this job?" }).click();
  await expect(panel.getByRole("heading", { name: "Application in progress" })).toBeVisible();
  await panel.reload();
  await expect(panel.getByRole("heading", { name: "Application in progress" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Not saved yet? Save this job" })).toBeVisible();
  const kept = await ext.worker.evaluate(() => chrome.storage.local.get("je_not_this"));
  expect(kept.je_not_this["greenhouse:7002"]).toEqual(["saved-3"]);
  expect(errors).toEqual([]);
  await Promise.all([tab.close(), panel.close()]);
});

test("Indeed My jobs: read the applications, choose, sync", async () => {
  const { tab, panel } = await panelFor(MYJOBS_URL);
  await panel.getByRole("button", { name: "Read my Indeed applications" }).click();
  const boxes = panel.getByRole("checkbox");
  await expect(boxes).toHaveCount(3);
  await boxes.first().uncheck();
  await panel.getByRole("button", { name: "Sync 2" }).click();
  await expect(panel.getByText("0 updated · 2 added")).toBeVisible();
  expect(api.state.syncs).toHaveLength(2);
  await Promise.all([tab.close(), panel.close()]);
});

test("Write with the free AI: a cover letter, then a tailored résumé made that job's own", async () => {
  api.state.aiWriting = true; // the switch on (it's off live, spec 041)
  api.state.smartBoost = true; // and this person's Smart boost (069 C)
  const { tab, panel, errors } = await panelFor(lab.url("/lab/posting.html"));
  await ext.bg({ type: "refreshAutofillCopy" });
  await nav(panel, "Write");
  await panel.getByLabel("Job", { exact: true }).selectOption({ label: "Help Desk Analyst · Vellacor Robotics" });
  await panel.getByRole("button", { name: "Write my cover letter" }).click();
  await expect(panel.getByLabel("Your cover letter")).toHaveValue(/Dear Hiring Team/);
  await panel.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Copied" })).toBeVisible();
  const download = panel.waitForEvent("download");
  await panel.getByRole("button", { name: "PDF" }).click();
  expect((await download).suggestedFilename()).toBe("Wren_Calloway_Cover_Letter.pdf");

  await panel.getByRole("radio", { name: "Tailored résumé" }).click();
  await panel.getByRole("button", { name: "Write my résumé" }).click();
  await expect(panel.getByLabel("Your résumé")).toHaveValue(/WREN CALLOWAY/);
  // Nothing goes with any application by itself (spec 041): the job's own, by name.
  expect(await ext.worker.evaluate(() => chrome.storage.local.get("je_staged_resume"))).toEqual({});
  const opened = ext.context.waitForEvent("page");
  await panel.getByRole("button", { name: "Use as Help Desk Analyst at Vellacor Robotics's résumé" }).click();
  await expect(panel.getByText("Now Help Desk Analyst at Vellacor Robotics's résumé").first()).toBeVisible();
  (await opened).close().catch(() => {});
  const used = api.calls().filter((c) => /\/v1\/saved-jobs\/[^/]+\/resume\/document$/.test(c.path));
  expect(used.map((c) => [c.path, c.body])).toEqual([["/v1/saved-jobs/s1/resume/document", { document_id: api.state.documents.at(-1).id }]]);
  expect(api.state.jobs.find((j) => j.id === "s1").resume_id).toBe(`r-${api.state.documents.at(-1).id}`);
  expect(errors).toEqual([]);
  await Promise.all([tab.close(), panel.close()]);
});

test("Write: the free AI follows this person's Smart boost, as the app says it now (069 C)", async () => {
  api.state.aiWriting = true;
  api.state.smartBoost = false;
  const { tab, panel, errors } = await panelFor(lab.url("/lab/posting.html"));
  await ext.bg({ type: "refreshAutofillCopy" });
  await nav(panel, "Write");
  const who = panel.getByRole("radiogroup", { name: "Who writes it" });
  // Boost off: the AI choice is there, turned off, saying how to turn it on.
  await expect(who.getByRole("radio", { name: "Free AI" })).toBeDisabled();
  await expect(panel.getByTestId("boost-off")).toContainText("Turn on Smart boost in the app to use this.");
  await expect(panel.getByRole("button", { name: "Write my cover letter" })).toHaveCount(0);
  // Turned on in the app: Write reads it again when it opens, nothing else to do.
  api.state.smartBoost = true;
  await nav(panel, "Me");
  await nav(panel, "Write");
  await expect(who.getByRole("radio", { name: "Free AI" })).toBeEnabled();
  await expect(panel.getByTestId("boost-off")).toHaveCount(0);
  await who.getByRole("radio", { name: "Free AI" }).click();
  await panel.getByRole("button", { name: "Write my cover letter" }).click();
  await expect(panel.getByLabel("Your cover letter")).toHaveValue(/Dear Hiring Team/);
  await expect(panel.getByText("Turn on Smart boost first")).toHaveCount(0);
  // Turned off again in the app while Write was open: the server refuses, and
  // Write turns the choice off with how to turn it on, not a bare error.
  api.state.smartBoost = false;
  await panel.getByRole("button", { name: "Write my cover letter" }).click();
  await expect(panel.getByTestId("boost-off")).toBeVisible();
  await expect(who.getByRole("radio", { name: "Free AI" })).toBeDisabled();
  await expect(panel.getByText("Turn on Smart boost first")).toHaveCount(0);
  expect(errors).toEqual([]);
  await Promise.all([tab.close(), panel.close()]);
});

test("Write with my Claude: the prompt is copied, Claude opens, the answer is saved", async () => {
  const { tab, panel } = await panelFor(lab.url("/lab/posting.html"));
  await nav(panel, "Write");
  await panel.getByRole("radio", { name: "My Claude" }).click();
  const claudeTab = ext.context.waitForEvent("page");
  await panel.getByRole("button", { name: "Draft my cover letter with Claude" }).click();
  await claudeTab;
  await expect(panel.getByText(/Prompt copied/)).toBeVisible();
  await panel.getByLabel("Claude's answer").fill("Dear Hiring Team, written by my own Claude.");
  // The button names the job it saves for (spec 041).
  await panel.getByRole("button", { name: /^Save as .+'s letter$/ }).click();
  await expect(panel.getByLabel("Your cover letter")).toHaveValue(/my own Claude/);
  // A cover letter is saved as the job's letter (spec 041): its application gets it.
  const job = api.state.jobs.find((j) => j.cover_letter_id);
  expect(api.calls(`/v1/saved-jobs/${job.id}/cover-letter/write`)[0].body).toEqual({ text: "Dear Hiring Team, written by my own Claude." });
  expect(api.calls("/v1/ai/documents/manual")).toEqual([]);
  await Promise.all([tab.close(), panel.close()]);
});

test("Settings: the Claude Project link is saved to the account", async () => {
  const { tab, panel } = await panelFor(lab.url("/lab/posting.html"));
  await nav(panel, "Me");
  await panel.getByLabel("Claude Project link").fill("https://claude.ai/project/wren-jobs");
  await expect.poll(() => api.state.claudeProjectUrl, { timeout: 4000 }).toBe("https://claude.ai/project/wren-jobs");
  await Promise.all([tab.close(), panel.close()]);
});

test("nothing to do on a browser page says what Job Catcher is for", async () => {
  const { tab, panel } = await panelFor("about:blank");
  await expect(panel.getByRole("heading", { name: "Open a job or an application" })).toBeVisible();
  await Promise.all([tab.close(), panel.close()]);
});

for (const scheme of ["light", "dark"]) {
  test(`every view meets WCAG AA contrast in ${scheme} mode`, async () => {
    const { tab, panel, errors } = await panelFor(APPLY_URL, { scheme });
    await expect(panel.getByRole("button", { name: "Autofill this page" })).toBeVisible();
    const check = async (where) => {
      const { violations } = await new AxeBuilder({ page: panel }).withTags(["wcag2a", "wcag2aa"]).analyze();
      expect(violations.map((v) => `${where}: ${v.id} — ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
    };
    await check("This page");
    for (const view of ["My Jobs", "Write", "Me"]) {
      await nav(panel, view);
      await panel.waitForTimeout(300);
      await check(view);
    }
    expect(errors).toEqual([]);
    await Promise.all([tab.close(), panel.close()]);
  });
}

test("work in progress survives switching views", async () => {
  api.state.aiWriting = true;
  api.state.smartBoost = true;
  const { tab, panel } = await panelFor(lab.url("/lab/posting.html"));
  await ext.bg({ type: "refreshAutofillCopy" });
  await nav(panel, "Write");
  await panel.getByRole("button", { name: "Write my cover letter" }).click();
  await expect(panel.getByLabel("Your cover letter")).toHaveValue(/Dear Hiring Team/);
  await nav(panel, "This page");
  await nav(panel, "My Jobs");
  await nav(panel, "Write");
  await expect(panel.getByLabel("Your cover letter")).toHaveValue(/Dear Hiring Team/);
  expect(api.calls("/v1/ai/generate")).toHaveLength(1); // nothing written twice
  await Promise.all([tab.close(), panel.close()]);
});

test("Write picks the job you're applying to", async () => {
  const { tab, panel } = await panelFor(APPLY_URL);
  await nav(panel, "Write");
  await expect(panel.getByLabel("Job", { exact: true })).toHaveValue("l1"); // Help Desk Analyst
  await Promise.all([tab.close(), panel.close()]);
});

test("a failed lookup never overwrites the account's Claude link with an old one", async () => {
  api.state.claudeProjectUrl = "https://claude.ai/project/new-one";
  await ext.worker.evaluate(() => chrome.storage.local.set({ je_claude_url: "https://claude.ai/project/old-one" }));
  api.override("GET /v1/users/me", { status: 503, body: { detail: "waking up" } });
  const { tab, panel } = await panelFor(lab.url("/lab/posting.html"));
  await nav(panel, "Me");
  await expect(panel.getByLabel("Claude Project link")).toHaveValue("https://claude.ai/project/old-one");
  await panel.waitForTimeout(1500);
  expect(api.state.claudeProjectUrl).toBe("https://claude.ai/project/new-one");
  expect(api.calls("/v1/users/me").filter((c) => c.method === "PATCH")).toHaveLength(0);
  expect(api.calls("/v1/users/me/claude-project")).toHaveLength(0);
  await Promise.all([tab.close(), panel.close()]);
});

test("ⓘ bubbles explain Super autofill and Write, and close again", async () => {
  const { tab, panel, errors } = await panelFor(APPLY_URL);
  const about = panel.getByRole("button", { name: "About Super autofill" });
  await about.click();
  await expect(about).toHaveAttribute("aria-expanded", "true");
  const note = panel.getByRole("note");
  await expect(note).toContainText("every next page of the same application fills by itself");
  await expect(note).toContainText("It never submits");
  await panel.keyboard.press("Escape");
  await expect(note).toHaveCount(0);
  // Opening it never flips the switch beside it.
  await expect(panel.getByRole("switch", { name: "Super autofill" })).toBeChecked();

  await nav(panel, "Write");
  await shown(panel).getByRole("button", { name: "About Write for this job" }).click();
  await expect(shown(panel).getByRole("note")).toContainText("free writer is paused");
  await shown(panel).getByRole("heading", { name: "Write for a job" }).click(); // anywhere else
  await expect(shown(panel).getByRole("note")).toHaveCount(0);
  expect(errors).toEqual([]);
  await Promise.all([tab.close(), panel.close()]);
});
