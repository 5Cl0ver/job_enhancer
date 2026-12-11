// A live check of Job Catcher's fill on REAL, currently open application
// forms (071 A). Manual only — never in CI: it reaches the real sites.
//
//   npm run build                       first: dist/ is what's loaded
//   node scripts/live-fill-check.mjs    → per box: what Job Catcher did, and
//                                         which rung of the write ladder took
//   node scripts/live-fill-check.mjs --greenhouse gitlab,discord --lever palantir
//   node scripts/live-fill-check.mjs --ashby openai   Ashby boards too (072 D2b:
//                                         date pickers); --ashby-only skips the others
//   node scripts/live-fill-check.mjs --place "Portland,OR"   a real city for the
//                                         invented applicant (place boxes search
//                                         real places: "Harborview" has none)
//   node scripts/live-fill-check.mjs --school "Stanford University"  a real school for
//                                         the invented applicant (school lists search real ones, 072 D2c)
//   node scripts/live-fill-check.mjs --grant  Chrome's own typing allowed (071 B,
//                                         rung 3: the "debugger" permission)
//
// What it does: finds one open posting per board through the boards' public
// job APIs (Greenhouse's boards-api, Lever's postings API, Ashby's
// posting-api), opens each
// posting's application form in Chromium with a TEST COPY of the built
// extension (the e2e harness: e2e/support/launch.js), signed in to the
// e2e's fake server (e2e/support/fake-api.js) as its INVENTED applicant, and
// presses Autofill as the panel does. Nothing of the owner's is used.
//
// SAFETY: it never presses Submit / Apply or any other button on the page.
// Belt and braces: every request to the real sites other than a GET is
// refused (an upload, a form post, a tracking beacon), a form's submit is
// cancelled in the page, and no résumé file is offered. Ashby draws its form
// from its own read-only GraphQL queries (POST bodies that are a `query`):
// only those pass, to Ashby's own address; a `mutation` (submit, upload) never. Each tab is closed
// after it's read, unsent.
import { startFakeApi } from "../e2e/support/fake-api.js";
import { launchExtension } from "../e2e/support/launch.js";
import { boxLines } from "../e2e/support/real-pages.js";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return (i > 0 ? process.argv[i + 1] : fallback).split(",").filter(Boolean);
};
const ONLY_ASHBY = process.argv.includes("--ashby-only");
const GREENHOUSE = ONLY_ASHBY ? [] : arg("greenhouse", "gitlab,discord");
const LEVER = ONLY_ASHBY ? [] : arg("lever", "palantir");
const ASHBY = arg("ashby", "");
const [PLACE_CITY, PLACE_STATE] = arg("place", "");
const GRANT = process.argv.includes("--grant");
const SCHOOL = arg("school", "").join(",");

async function json(url) {
  const r = await fetch(url, { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

/** One open posting's application address per board (its first listed job). */
async function postings() {
  const out = [];
  for (const board of GREENHOUSE) {
    try {
      const { jobs = [] } = await json(`https://boards-api.greenhouse.io/v1/boards/${board}/jobs`);
      // The board's own hosted form (a company's careers site may wrap it in something else).
      const job = jobs.find((j) => /greenhouse\.io\//.test(j.absolute_url || "")) || jobs[0];
      if (job) out.push({ ats: "greenhouse", board, title: job.title, url: job.absolute_url });
      else console.log(`greenhouse ${board}: no open postings`);
    } catch (e) {
      console.log(`greenhouse ${board}: ${e.message}`);
    }
  }
  for (const company of LEVER) {
    try {
      const list = await json(`https://api.lever.co/v0/postings/${company}?mode=json`);
      const job = list[0];
      if (job) out.push({ ats: "lever", board: company, title: job.text, url: `${job.hostedUrl}/apply` });
      else console.log(`lever ${company}: no open postings`);
    } catch (e) {
      console.log(`lever ${company}: ${e.message}`);
    }
  }
  for (const org of ASHBY) {
    try {
      const { jobs = [] } = await json(`https://api.ashbyhq.com/posting-api/job-board/${org}`);
      const job = jobs[0];
      if (job) out.push({ ats: "ashby", board: org, title: job.title, url: `${job.jobUrl}/application` });
      else console.log(`ashby ${org}: no open postings`);
    } catch (e) {
      console.log(`ashby ${org}: ${e.message}`);
    }
  }
  return out;
}

/** Ashby's read-only GraphQL (its form comes from it): a POST whose body is a `query`, never a `mutation`. */
function ashbyRead(req) {
  if (!/^https:\/\/jobs\.ashbyhq\.com\/api\/non-user-graphql(\?|$)/.test(req.url())) return false;
  try {
    const body = JSON.parse(req.postData() || "{}");
    return /^query\b/.test(String(body.query || "").trim());
  } catch {
    return false;
  }
}

const api = await startFakeApi();
api.state.resume = null; // no file is ever put in a real site's upload box
const ext = await launchExtension({ apiUrl: api.url, grantDebugger: GRANT });
// Only GETs reach the real sites (the fake server and Job Catcher's own pages pass).
await ext.context.route("**/*", (route) => {
  const req = route.request();
  const url = req.url();
  if (url.startsWith(api.url) || url.startsWith("chrome-extension://") || req.method() === "GET" || (req.method() === "POST" && ashbyRead(req))) return route.continue();
  return route.abort();
});
// A form's submit never goes anywhere.
await ext.context.addInitScript(() => {
  document.addEventListener("submit", (e) => e.preventDefault(), true);
  HTMLFormElement.prototype.submit = function () {};
  HTMLFormElement.prototype.requestSubmit = function () {};
});

const summary = [];
try {
  for (const p of await postings()) {
    api.reset();
    api.state.resume = null;
    if (PLACE_CITY) Object.assign(api.state.profile, { city: PLACE_CITY, state: PLACE_STATE || "" });
    if (SCHOOL) api.state.history = { work: [], education: [{ school: SCHOOL, degree: "", field_of_study: "", end_year: "" }] };
    api.state.answers = [];
    api.state.fillRecords = [];
    await ext.seedSignedIn();
    await ext.worker.evaluate(() => chrome.storage.local.remove(["je_autofill", "je_fill_records"]));
    const page = await ext.context.newPage();
    console.log(`\n=== ${p.ats} · ${p.board} · ${p.title}\n    ${p.url}`);
    try {
      await page.goto(p.url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page.waitForTimeout(3000); // the form draws itself
      const res = await ext.autofill(page).catch((e) => ({ ok: false, problem: String(e.message || e) }));
      // The settle re-check (and its one typed retry) has run once the press is done; a moment more for the page.
      await page.waitForTimeout(1500);
      const tabId = await ext.tabIdOf(page);
      const { report } = await ext.bg({ type: "scanReport", tabId });
      console.log(`    press: ${res.ok ? `filled ${res.filled}, left ${res.need}` : `no fill: ${res.problem || "?"}`}`);
      for (const line of boxLines(report)) console.log(`    - ${line}`);
      // A date picker filled leaves its calendar closed and shows the date (072 D2b).
      const pickers = await page.locator(".react-datepicker__input-container > input").evaluateAll((els) => els.map((e) => e.value));
      // A select2 list shows its choice (072 D2c).
      const s2 = await page.locator(".select2-selection__rendered").evaluateAll((els) => els.map((e) => e.getAttribute("title") || e.textContent.trim()));
      if (s2.length) console.log(`    select2 lists show: ${JSON.stringify(s2)}`);
      if (pickers.length) console.log(`    date pickers: ${JSON.stringify(pickers)}, calendars left open: ${await page.locator(".react-datepicker-popper").count()}`);
      // The fill record goes when the tab closes: its per-box outcome and rung.
      await page.close();
      await new Promise((r) => setTimeout(r, 4000));
      const boxes = api.state.fillRecords.flatMap((r) => r.boxes || []);
      const count = (pred) => boxes.filter(pred).length;
      const tally = {
        site: `${p.ats}/${p.board}`,
        boxes: boxes.length,
        verified: count((b) => b.outcome === "verified"),
        did_not_stick: count((b) => b.outcome === "did_not_stick"),
        invalid: count((b) => b.outcome === "invalid"),
        left: count((b) => /^left_/.test(b.outcome)),
        set: count((b) => b.method === "set"),
        typed: count((b) => b.method === "typed"),
        repicked: count((b) => b.method === "repicked"),
        trusted: count((b) => b.method === "trusted"),
      };
      console.log("    record:");
      for (const b of boxes) console.log(`      ${b.meaning.padEnd(22)} ${b.widget.padEnd(9)} ${b.outcome.padEnd(15)} ${(b.method || "-").padEnd(8)} ${b.driver || ""}${b.reason_code ? ` (${b.reason_code})` : ""}`);
      summary.push(tally);
    } catch (e) {
      console.log(`    could not check: ${e.message}`);
      summary.push({ site: `${p.ats}/${p.board}`, error: e.message.split("\n")[0] });
      if (!page.isClosed()) await page.close();
    }
  }
} finally {
  console.log("\n=== summary");
  console.table(summary);
  await ext.close();
  await api.close();
}
