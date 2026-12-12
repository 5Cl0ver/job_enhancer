// Spec 056 (C): saving jobs from the side panel. Each problem was seen
// failing first on the page it happened on, then working the same way:
// - C1 Google Careers: another job opened in the results (no page load) is
//   the job the panel shows, never the one saved before it.
// - C2 LinkedIn signed out: the search page's details pane saves its full
//   description (test/real/linkedin-056c-1.html: built from the public job
//   page's markup, as LinkedIn's signed-out search draws it beside its list).
// - C3 a careers site's name ("Acme Careers") is never the company, and
//   entities escaped twice ("&amp;#xa0;") are characters.
// - C4 iCIMS: the header's "Salary Range" is the pay.
// - C5 the same posting saved again updates the one job.
// The owner's private recordings run too when they're here (never in CI).
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";
import { PUBLIC_DIR, privateRecordings } from "./support/real-pages.js";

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

test("the owner's recording of a careers page named '<Company> Careers': the company alone, clean text (private)", async () => {
  // The tester's 0.60.0 job page (1206-232944), found by its time, never by name.
  const rec = privateRecordings().find((r) => r.name.startsWith("1206-232944-"));
  test.skip(!rec, "The owner's private recording isn't here (never in CI).");
  // The careers site's own name, from the page's tab ("… | <Company> Careers").
  const site = /\|\s*([^|<]+?)\s*<\/title>/i.exec(rec.frames[0].html)?.[1] || "";
  expect(site).toMatch(/ Careers$/);
  // A recording keeps no scripts, so the page's job data is put back as the
  // live save shows it was: the careers site's name as the employer and
  // "&amp;#xa0;" between paragraphs (words here invented).
  const data = {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: "Data Analyst",
    hiringOrganization: { "@type": "Organization", name: site },
    jobLocation: { "@type": "Place", address: { addressLocality: "Fernwick", addressCountry: "QX" } },
    description: "<p>Job Description</p><p>What you'll bring</p><p>&amp;#xa0;</p><p>We win together</p><p>&amp;#xa0;</p><p>Equal opportunity for all.</p>",
  };
  const html = rec.frames[0].html.replace(/<\/head>/i, `<script type="application/ld+json">${JSON.stringify(data)}</script></head>`);
  const { panel, errors, close } = await panelBeside(rec.url, html, "/en/jobs/");
  await panel.getByRole("button", { name: "Save this job" }).click();
  await panel.getByRole("button", { name: "Save to My Jobs" }).click({ timeout: 3000 }).catch(() => {});
  await expect.poll(() => api.calls("/v1/saved-jobs/manual").length).toBe(1);
  const [{ body }] = api.calls("/v1/saved-jobs/manual");
  expect(body.company).toBe(site.replace(/ Careers$/, ""));
  // The fullest text is kept (the page's own here); none has an entity left.
  expect(body.description.length).toBeGreaterThan(200);
  expect(body.description).not.toMatch(/&#?[a-z0-9]+;| /i);
  expect(errors).toEqual([]);
  await close();
});

test("Google Careers: another job opened from the results is the job the panel shows (C1)", async () => {
  const { html, url } = posting("google-careers-054b-1.html");
  const { tab, panel, errors, close } = await panelBeside(url, html, "/about/careers/");
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByText("Saved: Field Support Technician (Quillon Lab) at Quillon")).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Field Support Technician (Quillon Lab)" })).toBeVisible();
  // The second result, clicked: Google draws that job in the same block and
  // moves the address, with no page load.
  const second = url.replace("100000000000000001-field-support-technician-quillon-lab", "100000000000000002-rack-install-technician");
  await tab.evaluate((u) => {
    const box = [...document.querySelectorAll('[data-id="100000000000000001"]')].find((e) => !e.closest("li"));
    box.setAttribute("data-id", "100000000000000002");
    box.querySelector("h2").textContent = "Rack Install Technician";
    history.pushState({}, "", u);
  }, second);
  // Its tab title follows a moment later.
  await tab.waitForTimeout(1500);
  await tab.evaluate(() => (document.title = "Rack Install Technician — Quillon Careers"));
  await expect(panel.getByRole("heading", { name: "Field Support Technician (Quillon Lab)" })).toHaveCount(0, { timeout: 10000 });
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByText("Saved: Rack Install Technician at Quillon")).toBeVisible();
  const sent = api.calls("/v1/saved-jobs/manual").map((c) => c.body);
  expect(sent[1]).toMatchObject({ title: "Rack Install Technician", company: "Quillon" });
  expect(sent[1].url).toMatch(/100000000000000002-rack-install-technician$/);
  expect(errors).toEqual([]);
  await close();
});

test("LinkedIn signed out: the search page's open job saves its whole description (C2)", async () => {
  const { html, url } = posting("linkedin-056c-1.html");
  const { panel, errors, close } = await panelBeside(url, html, "/jobs/");
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByText("Saved: Service Desk Technician at Quillon Systems")).toBeVisible();
  const [{ body }] = api.calls("/v1/saved-jobs/manual");
  expect(body).toMatchObject({ title: "Service Desk Technician", company: "Quillon Systems", location: "Fernwick, QX" });
  expect(body.url).toBe("https://www.linkedin.com/jobs/view/4000000056/");
  expect(body.description).toMatch(/^sample invented placeholder filler words only Lorem fixture sample invented\.\n/);
  expect(body.description).toMatch(/Lorem fixture sample invented placeholder filler words only Lorem fixture sample invented\.$/);
  expect(body.description).not.toMatch(/Show (more|less)/);
  expect(errors).toEqual([]);
  await close();
});

test("the same posting saved again: the panel says it updates the job, never a second copy (C5)", async () => {
  // An older save of this LinkedIn job, its company read another way.
  api.state.jobs.push({
    id: "s-old",
    job_listing_id: "l-old",
    title: "Service Desk Technician",
    company: "Quillon Company",
    location: "Fernwick, QX",
    url: "https://www.linkedin.com/jobs/view/4000000056/",
    applied_at: null,
  });
  api.state.jobsVersion++;
  const { html, url } = posting("linkedin-056c-1.html");
  const { panel, errors, close } = await panelBeside(url, html, "/jobs/");
  await expect(panel.getByRole("heading", { name: "Service Desk Technician" })).toBeVisible();
  // A saved job's page: the save card is folded to its update (save-folder-060).
  await panel.getByRole("button", { name: "Update this job from the page" }).click();
  await expect(panel.getByText(/You saved this job before as Service Desk Technician at Quillon Company\. Saving updates it/)).toBeVisible();
  await expect(panel.getByText(/Saving again makes a second copy/)).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Save a second copy" })).toHaveCount(0);
  await panel.getByRole("button", { name: "Update the saved job" }).click();
  await expect(panel.getByText("Updated: Service Desk Technician at Quillon Systems")).toBeVisible();
  const [{ body }] = api.calls("/v1/saved-jobs/manual");
  expect(body).toMatchObject({ url: "https://www.linkedin.com/jobs/view/4000000056/", company: "Quillon Systems" });
  expect(errors).toEqual([]);
  await close();
});

test("iCIMS: the header's 'Salary Range' is the pay saved (C4)", async () => {
  const { html, url } = posting("icims-054b-1.html");
  // The header field as an iCIMS posting shows it, beside the others.
  const withPay = html.replace(
    /<div class="iCIMS_JobHeaderTag">\s*<dt class="iCIMS_JobHeaderField">Category<\/dt>/,
    (tag) =>
      '<div class="iCIMS_JobHeaderTag">\n<dt class="iCIMS_JobHeaderField">Salary Range</dt>\n<dd class="iCIMS_JobHeaderData"><span>\n$71,799 - $98,936, depending on experience</span>\n</dd>\n</div>\n' + tag,
  );
  expect(withPay).not.toBe(html);
  const { panel, errors, close } = await panelBeside(url, withPay, "/jobs/");
  await panel.getByRole("button", { name: "Save this job" }).click();
  await expect(panel.getByText("Saved: Help Desk Analyst I at Quillon Electric")).toBeVisible();
  const [{ body }] = api.calls("/v1/saved-jobs/manual");
  expect(body).toMatchObject({ salary_min: 71799, salary_max: 98936, salary_period: "yearly" });
  expect(errors).toEqual([]);
  await close();
});
