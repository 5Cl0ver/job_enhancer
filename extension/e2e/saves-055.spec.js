// Spec 055: Remote / Hybrid / On-site kept when a job is saved from the side
// panel (row 3), and "Save this page for testing" saying a limit in plain
// words, its preview never showing "nullblank" (row 5). Real job pages, each
// served at its own address; the owner's private recording of a careers page
// with a "Work Pattern: Hybrid" field too, when it's here (never in CI).
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { PUBLIC_DIR, privateRecordings, servePage } from "./support/real-pages.js";

let api;
let ext;

function posting(name) {
  const html = readFileSync(join(PUBLIC_DIR, name), "utf8");
  return { html, url: /real-posting ats=\S+ url=(\S+)/.exec(html)[1] };
}

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.jobs = [];
  api.state.jobsVersion++;
  api.state.recordingRefusal = null;
  await ext.seedSignedIn();
});

/** The panel beside an open tab (its id from the address). */
async function panelFor(url) {
  const tabId = await ext.worker.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id, url);
  const panel = await ext.context.newPage();
  const errors = [];
  panel.on("pageerror", (e) => errors.push(e.message));
  await panel.setViewportSize({ width: 380, height: 760 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${tabId}`);
  return { panel, errors };
}

/** Serve `html` under `origin + prefix`, open `url`, then the panel beside it. */
async function panelBeside(url, html, prefix) {
  const route = `${new URL(url).origin}${prefix}**`;
  await ext.context.route(route, (r) => r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html }));
  const tab = await ext.context.newPage();
  await tab.goto(url);
  const { panel, errors } = await panelFor(url);
  return {
    tab,
    panel,
    errors,
    close: async () => {
      await Promise.all([tab.close(), panel.close()]);
      await ext.context.unroute(route);
    },
  };
}

test("iCIMS: the header's 'Location Type: Onsite' is saved, and the saved card says On-site", async () => {
  const { html, url } = posting("icims-054b-1.html");
  const { panel, errors, close } = await panelBeside(url, html, "/jobs/");
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByText("Saved: Help Desk Analyst I at Quillon Electric")).toBeVisible();
  const [{ body }] = api.calls("/v1/saved-jobs/manual");
  expect(body).toMatchObject({ title: "Help Desk Analyst I", company: "Quillon Electric", workplace: "onsite", is_remote: false });
  await expect(panel.getByTestId("saved-workplace")).toContainText("On-site");
  expect(errors).toEqual([]);
  await close();
});

test("Google Careers: the note 'onsite 5 days a week' goes with the description; the card shows what the app read", async () => {
  const { html, url } = posting("google-careers-054b-1.html");
  // The app reads On-site from that note (backend tests/test_job_saves_055.py).
  api.override("/v1/saved-jobs/manual", (b) => ({
    status: 201,
    body: { id: "saved-5", job_listing_id: "listing-5", ...b, job_listing: { location: b.location, workplace: "onsite" } },
  }));
  const { panel, close } = await panelBeside(url, html, "/about/careers/");
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByText("Saved: Field Support Technician (Quillon Lab) at Quillon")).toBeVisible();
  const [{ body }] = api.calls("/v1/saved-jobs/manual");
  expect(body.description).toMatch(/^Ability to be onsite 5 days a week in Fernwick, QX area\./);
  await expect(panel.getByTestId("saved-workplace")).toContainText("On-site");
  await close();
});

test("a page that says nothing about it: the card says so, never a guess", async () => {
  const { html, url } = posting("linkedin-054b-1.html");
  const { panel, close } = await panelBeside(url, html, "/jobs/");
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByText("Saved: Service Desk Technician at Quillon Systems")).toBeVisible();
  const [{ body }] = api.calls("/v1/saved-jobs/manual");
  expect(body.workplace).toBeNull();
  await expect(panel.getByTestId("saved-workplace")).toContainText("Not stated on the posting");
  await close();
});

test("the owner's recording of a careers page with 'Work Pattern: Hybrid': read, shown and saved as Hybrid (private)", async () => {
  // The tester's 0.60.0 job page (1206-232944): found by its field, never by name.
  const rec = privateRecordings().find((r) => /Work Pattern:<\/span>Hybrid/.test(r.frames[0]?.html || ""));
  test.skip(!rec, "The owner's private recording isn't here (never in CI).");
  const undo = await servePage(ext.context, rec, api.url);
  const tab = await ext.context.newPage();
  await tab.goto(rec.url, { waitUntil: "domcontentloaded" });
  const { panel, errors } = await panelFor(rec.url);
  await panel.getByRole("button", { name: "Save this job" }).click();
  // Read by headings (no job data): shown to check first, Hybrid chosen.
  await expect(panel.getByLabel("Workplace")).toHaveValue("hybrid");
  await panel.getByRole("button", { name: "Save to My Jobs" }).click();
  const [{ body }] = api.calls("/v1/saved-jobs/manual");
  expect(body).toMatchObject({ workplace: "hybrid", is_remote: false });
  await expect(panel.getByTestId("saved-workplace")).toContainText("Hybrid");
  expect(errors).toEqual([]);
  await Promise.all([tab.close(), panel.close()]);
  await undo();
});

test("the form's Workplace choice is what's sent", async () => {
  const { html, url } = posting("adp-054b-1.html");
  const { panel, close } = await panelBeside(url, html, "/mascsr/");
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByLabel("Workplace")).toHaveValue("");
  await panel.getByLabel("Company").fill("Quillon Instruments");
  await panel.getByLabel("Workplace").selectOption("hybrid");
  await panel.getByRole("button", { name: "Save to My Jobs" }).click();
  await expect(panel.getByText("Saved: Bench Test Technician at Quillon Instruments")).toBeVisible();
  const [{ body }] = api.calls("/v1/saved-jobs/manual");
  expect(body).toMatchObject({ workplace: "hybrid", is_remote: false });
  await close();
});

// --- Row 5: "Save this page for testing" ------------------------------------

const WITH_BLANK_FRAME = `<!doctype html><html><head><title>Apply - Quillon</title></head><body>
<h1>Apply</h1><form><label>First name <input name="first"></label></form>
<iframe src="about:blank" title="empty"></iframe></body></html>`;

async function prepareOnPage() {
  const url = "https://apply.quillon-test.example/job/7/apply";
  const view = await panelBeside(url, WITH_BLANK_FRAME, "/job/");
  await view.panel.getByRole("button", { name: "Save this page for testing" }).first().click();
  await expect(view.panel.getByTestId("save-page-preview")).toBeVisible({ timeout: 15000 });
  return view;
}

test("the preview names an inner frame with no address in words, never 'nullblank'", async () => {
  const { panel, close } = await prepareOnPage();
  await panel.getByRole("button", { name: "See what will be sent" }).click();
  const sent = panel.getByTestId("save-page-sent");
  await expect(sent).toContainText("https://apply.quillon-test.example/job/7/apply");
  await expect(sent).not.toContainText("nullblank");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("Sent. Thanks!")).toBeVisible();
  const [{ body }] = api.state.recordings.slice(-1);
  expect(JSON.stringify(body)).not.toContain("nullblank");
  await close();
});

test("over the hour's limit: plain words and when to try again, never the server's raw answer", async () => {
  const at = new Date(Date.now() + 25 * 60_000);
  api.state.recordingRefusal = {
    status: 429,
    body: { detail: "You've sent a lot of pages this hour.", retry_at: at.toISOString() },
  };
  const { panel, close } = await prepareOnPage();
  await panel.getByRole("button", { name: "Send" }).click();
  const time = await panel.evaluate((iso) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }), at.toISOString());
  await expect(panel.getByText(`You've sent a lot of pages this hour. Try again at ${time}.`)).toBeVisible();
  // A bare limiter answer is said plainly too.
  api.state.recordingRefusal = { status: 429, body: { error: "Rate limit exceeded: 10 per 1 minute" } };
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("Too many tries for now. Wait a minute, then try again.")).toBeVisible();
  await expect(panel.getByText(/Rate limit exceeded|\{"error"/)).toHaveCount(0);
  await close();
});
