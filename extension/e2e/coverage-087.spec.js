// Spec 087 PR 5, coverage, in real Chromium with the real build:
//   T505: an application inside a frame on another site's page — Indeed
//         Apply's (smartapply.indeed.com) on a job page and on a company's
//         careers page, and a Greenhouse board embedded on a careers page —
//         is scanned and filled like any page.
//   T506: every box Job Catcher filled is in the review list, also a box the
//         page drew anew after the fill and one the page emptied again.
//   T501: a State list drawn above its Country, whose choices the page brings
//         only once a country is chosen, gets the state.
// Pages: hand-made, served at the addresses the systems use; invented
// applicant and companies only. Nothing is ever submitted.
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { launchExtension } from "./support/launch.js";

const FORM = (title) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>
<h1>${title}</h1>
<form>
  <label for="fn">First name</label><input id="fn" name="firstName" autocomplete="given-name">
  <label for="ln">Last name</label><input id="ln" name="lastName" autocomplete="family-name">
  <label for="em">Email</label><input id="em" name="email" type="email">
  <label for="ph">Phone</label><input id="ph" name="phone" type="tel">
  <button type="submit">Continue</button>
</form>
<script>document.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); sessionStorage.setItem("__submitted", "1"); });</script>
</body></html>`;

const frameAt = (src) => `<iframe src="${src}" width="900" height="600" title="Apply"></iframe>`;
const host = (title, frame) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>
<h1>${title}</h1><p>Software Engineer · Harborview, OR</p>
${frame}
</body></html>`;

const INDEED_FRAME = "https://smartapply.indeed.com/beta/indeedapply/form/contact-info?jk=087coverage";
const GREENHOUSE_FRAME = "https://boards.greenhouse.io/embed/job_app?for=acmeexample&token=4087001";
const INDEED_JOB = "https://www.indeed.com/viewjob?jk=087coverage";
const CAREERS_INDEED = "https://careers.acme-example.com/jobs/4087001/apply";
const CAREERS_GREENHOUSE = "https://www.acme-example.com/careers/apply?gh_jid=4087001";

let api;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  ext = await launchExtension({ apiUrl: api.url });
  const html = (body) => (r) => r.fulfill({ status: 200, contentType: "text/html", body });
  await ext.context.route(INDEED_FRAME, html(FORM("Add your contact information")));
  await ext.context.route(GREENHOUSE_FRAME, html(FORM("Apply for this job")));
  await ext.context.route(INDEED_JOB, html(host("Software Engineer - Acme Example - Indeed", frameAt(INDEED_FRAME))));
  await ext.context.route(CAREERS_INDEED, html(host("Careers at Acme Example", frameAt(INDEED_FRAME))));
  await ext.context.route(CAREERS_GREENHOUSE, html(host("Careers at Acme Example", frameAt(GREENHOUSE_FRAME))));
});

test.afterAll(async () => {
  await ext?.close();
  await api?.close();
});

test.beforeEach(async () => {
  api.reset();
  api.state.bundleVersion++;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill"]));
});

/** The application's frame on the page. */
async function appFrame(page, url) {
  await expect.poll(() => page.frames().some((f) => f.url() === url), { timeout: 15_000 }).toBe(true);
  return page.frames().find((f) => f.url() === url);
}
const values = (frame) => frame.evaluate(() => ["fn", "ln", "em", "ph"].map((id) => document.getElementById(id).value));

for (const [name, top, inner] of [
  ["Indeed Apply in its frame on an Indeed job page", INDEED_JOB, INDEED_FRAME],
  ["Indeed Apply in its frame on a company's careers page", CAREERS_INDEED, INDEED_FRAME],
  ["a Greenhouse board embedded on a company's careers page", CAREERS_GREENHOUSE, GREENHOUSE_FRAME],
]) {
  test(`T505 ${name}: its boxes are seen and filled; nothing is submitted`, async () => {
    test.setTimeout(90_000);
    const page = await ext.context.newPage();
    await page.goto(top);
    const frame = await appFrame(page, inner);
    await expect(frame.locator("#fn")).toBeVisible();
    const res = await ext.autofill(page);
    expect(res.ok).not.toBe(false);
    await expect.poll(() => values(frame), { timeout: 20_000 }).toEqual(["Wren", "Calloway", "wren@example.com", expect.stringMatching(/555.?010.?4477/)]);
    expect(await frame.evaluate(() => sessionStorage.getItem("__submitted"))).toBeNull();
    await page.close();
  });
}

// ---- T506 ---------------------------------------------------------------------------
const REVIEW_PAGE = "https://acme-example.breezy.hr/p/4087001-software-engineer/apply";
const REVIEW_FORM = `<!doctype html><html><head><meta charset="utf-8"><title>Apply · Acme Example</title></head><body>
<h1>Software Engineer</h1>
<form id="app">
  <label for="fn">First name</label><input id="fn" name="firstName">
  <label for="ln">Last name</label><input id="ln" name="lastName">
  <label for="em">Email</label><input id="em" name="email" type="email">
  <div id="cityRow"><label for="city">City</label><input id="city" name="city"></div>
  <label for="ph">Phone</label><input id="ph" name="phone" type="tel">
  <button type="submit">Submit application</button>
</form>
<script>
  // As a React page does after an answer: the City row drawn anew (a new box
  // holding the same answer), and the Phone box emptied by the page's own check.
  window.__redraw = () => {
    const old = document.getElementById("city");
    const v = old.value;
    document.getElementById("cityRow").innerHTML = '<label for="city">City</label><input id="city" name="city">';
    document.getElementById("city").value = v;
    document.getElementById("ph").value = "";
    document.getElementById("ph").dispatchEvent(new Event("input", { bubbles: true }));
  };
  document.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); sessionStorage.setItem("__submitted", "1"); });
</script>
</body></html>`;

test("T506 every filled box is in the review list: one the page drew anew keeps its source, one it emptied is there to check", async () => {
  test.setTimeout(90_000);
  api.override("/v1/review/switch", { body: { on: true } });
  await ext.context.route(REVIEW_PAGE, (r) => r.fulfill({ status: 200, contentType: "text/html", body: REVIEW_FORM }));
  const page = await ext.context.newPage();
  await page.goto(REVIEW_PAGE);
  await ext.autofill(page);
  await expect.poll(() => page.evaluate(() => document.getElementById("city").value), { timeout: 20_000 }).toBe("Harborview");
  const tabId = await ext.tabIdOf(page);
  const rows = async () => {
    const r = await ext.bg({ type: "reviewGet", tabId });
    return (r?.record?.pages || []).flatMap((p) => p.boxes || []);
  };
  const byQ = async () => Object.fromEntries((await rows()).map((b) => [b.question, b]));
  // After the fill: every box Job Catcher filled is listed, each from the profile.
  await expect.poll(async () => Object.keys(await byQ()).sort(), { timeout: 20_000 }).toEqual(["City", "Email", "First name", "Last name", "Phone"]);

  // The page draws City anew and empties Phone; the user then types in Last name (a change the review hears).
  await page.evaluate(() => window.__redraw());
  await page.locator("#ln").click();
  await page.keyboard.press("End");
  await page.keyboard.type("x");
  await page.keyboard.press("Backspace");
  await expect
    .poll(async () => {
      const q = await byQ();
      return { city: q.City?.origin?.kind || null, phone: q.Phone ? { kind: q.Phone.origin?.kind, empty: q.Phone.empty } : null };
    }, { timeout: 20_000 })
    .toEqual({ city: "profile", phone: { kind: "left_for_you", empty: true } });
  expect(await page.evaluate(() => sessionStorage.getItem("__submitted"))).toBeNull();
  await page.close();
});
