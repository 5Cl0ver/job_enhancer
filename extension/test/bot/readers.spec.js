// The board readers on saved results pages (spec 046 C, FR-013/014): every
// row read right, the next page found, and a changed page reported as
// "nothing read" with its structure only.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { readPage } from "../../src/bot/page.js";
import * as indeed from "../../src/bot/readers/indeed.js";
import * as linkedin from "../../src/bot/readers/linkedin.js";
import * as ziprecruiter from "../../src/bot/readers/ziprecruiter.js";
import { countIn, pageShape } from "../../src/bot/readers/common.js";

const here = dirname(fileURLToPath(import.meta.url));
const read = (file) => readFileSync(join(here, file), "utf8");
function docFrom(html) {
  const w = new Window();
  w.document.write(html);
  return w.document;
}

describe("Indeed results", () => {
  const url = "https://www.indeed.com/jobs?q=help+desk&l=Harborview%2C+OR";
  const res = indeed.readResults(docFrom(read("pages/indeed-results.html")), url);

  it("reads every row, page data first and the card for what it leaves out", () => {
    expect(res.rows).toHaveLength(3);
    expect(res.rows[0]).toEqual({
      title: "Help Desk Technician II",
      company: "Quillfeather Supply",
      url: "https://www.indeed.com/viewjob?jk=a1b2c3d4e5f60001",
      place: "Harborview, OR 97000",
      pay: "$22 - $28 an hour",
      posted: "2 days ago",
      level: null,
    });
    expect(res.rows[1]).toMatchObject({ title: "Senior IT Manager", place: "Remote", pay: "$120,000 - $140,000 a year", posted: "Posted 30+ days ago" });
    expect(res.rows[2]).toMatchObject({ title: "IT Support Specialist", company: "Larkspur Dental Group", posted: "Just posted", pay: null });
  });

  it("finds the count and the next page", () => {
    expect(res.total).toBe(214);
    expect(res.hasResults).toBe(true);
    expect(res.nextUrl).toBe("https://www.indeed.com/jobs?q=help+desk&l=Harborview%2C+OR&start=10");
  });

  it("reads the cards on screen alone when the page data is missing", () => {
    const html = read("pages/indeed-results.html").replace(/<script>[\s\S]*?<\/script>/, "");
    const rows = indeed.readResults(docFrom(html), url).rows;
    expect(rows.map((r) => r.title)).toEqual(["Help Desk Technician II", "Senior IT Manager", "IT Support Specialist"]);
    expect(rows[0]).toMatchObject({ company: "Quillfeather Supply", pay: "$22 - $28 an hour", posted: "Posted 2 days ago" });
  });

  it("reads the existing feed fixtures' embedded cards", () => {
    const rows = indeed.readResults(docFrom(read("../fixtures/indeed-mosaic.html")), "https://www.indeed.com/").rows;
    expect(rows.map((r) => [r.title, r.company, r.url])).toEqual([
      ["Data Analyst", "Initech", "https://www.indeed.com/viewjob?jk=aaa111"],
      ["Product Manager", "Umbrella", "https://www.indeed.com/viewjob?jk=bbb222"],
    ]);
    const pane = indeed.readResults(docFrom(read("../fixtures/indeed-pane-feed.html")), "https://www.indeed.com/?vjk=pane1").rows;
    expect(pane[0]).toMatchObject({ title: "Fabulous Junior IT Solutions Engineer", pay: "$60,000 - $70,000 a year" });
  });

  it("a changed page shows results but gives no rows: reported with its structure only", () => {
    const out = readPage(docFrom(read("pages/indeed-results-changed.html")), url, "indeed", "results");
    expect(out.rows).toEqual([]);
    expect(out.hasResults).toBe(true);
    expect(out.shape).toBeTruthy();
    expect(out.shape.has_count).toBe(true);
    expect(out.shape.classes).toEqual(expect.arrayContaining(["tile", "tile-head"]));
    // No word of the page's text anywhere in the report.
    const said = JSON.stringify(out.shape);
    for (const word of ["Help", "Quillfeather", "Larkspur", "Harborview", "214"]) expect(said).not.toContain(word);
  });
});

describe("LinkedIn results", () => {
  const url = "https://www.linkedin.com/jobs/search/?keywords=platform+engineer&location=Fernwick";
  const res = linkedin.readResults(docFrom(read("pages/linkedin-results.html")), url);

  it("reads each card once (the open job's pane repeats one)", () => {
    expect(res.rows).toEqual([
      {
        title: "Platform Engineer",
        company: "Vellacor Robotics",
        url: "https://www.linkedin.com/jobs/view/4300000001/",
        place: "Fernwick, QX (Hybrid)",
        pay: "$95K/yr - $120K/yr",
        posted: "2 days ago",
        level: null,
      },
      {
        title: "Staff Platform Engineer",
        company: "Hollowmere Foods",
        url: "https://www.linkedin.com/jobs/view/4300000002/",
        place: "Remote",
        pay: null,
        posted: null,
        level: "Mid-Senior level",
      },
    ]);
  });

  it("pages by start=25 while the count says there is more", () => {
    expect(res.total).toBe(57);
    expect(res.nextUrl).toBe(`${url}&start=25`);
    const last = linkedin.readResults(docFrom(read("pages/linkedin-results.html")), `${url}&start=55`);
    expect(last.nextUrl).toBeNull();
  });

  it("reads the existing search fixture's cards by their text when hooks are missing", () => {
    const rows = linkedin.readResults(docFrom(read("../fixtures/linkedin-search.html")), "https://www.linkedin.com/jobs/search/?currentJobId=4200000002").rows;
    expect(rows[0]).toMatchObject({ title: "Build Engineer", company: "Initech, Inc.", place: "Quillhaven, QX", url: "https://www.linkedin.com/jobs/view/4200000001/" });
    expect(rows[1]).toMatchObject({ title: "Site Reliability Engineer", company: "Vellacor Robotics" });
    expect(rows).toHaveLength(3);
  });
});

describe("ZipRecruiter results", () => {
  const url = "https://www.ziprecruiter.com/jobs-search?search=help+desk&location=Harborview%2C+OR";
  const res = ziprecruiter.readResults(docFrom(read("pages/ziprecruiter-results.html")), url);

  it("takes each link from the list and the rest from its card", () => {
    expect(res.rows).toEqual([
      {
        title: "Help Desk Analyst",
        company: "Quillfeather Supply",
        url: "https://www.ziprecruiter.com/c/Quillfeather-Supply/Job/Help-Desk-Analyst/-in-Harborview,OR?jid=0f0e0d0c0b0a0901",
        place: "Harborview, OR · On-site",
        pay: "$24 - $30/hr",
        posted: "Posted today",
        level: null,
      },
      {
        title: "Desktop Support Technician",
        company: "Brightwater Mills",
        url: "https://www.ziprecruiter.com/c/Brightwater-Mills/Job/Desktop-Support-Technician/-in-Fernwick,OR?jid=0f0e0d0c0b0a0902",
        place: "Fernwick, OR · Hybrid",
        pay: null,
        posted: "Posted 3 days ago",
        level: null,
      },
    ]);
    expect(res.total).toBe(41);
    expect(res.nextUrl).toBe("https://www.ziprecruiter.com/jobs-search?search=help+desk&location=Harborview%2C+OR&page=2");
  });

  it("reads all 20 results of the existing saved search page", () => {
    const serp = ziprecruiter.readResults(docFrom(read("../fixtures/ziprecruiter-serp.html")), "https://www.ziprecruiter.com/Jobs/IT/-in-Beaverton,OR");
    expect(serp.rows).toHaveLength(20);
    expect(serp.rows[0]).toMatchObject({ title: "MSP IT Technician", pay: "$28 - $32/hr (+ commission)", posted: "Posted today" });
    expect(serp.rows.every((r) => r.url.startsWith("https://www.ziprecruiter.com/c/"))).toBe(true);
    expect(serp.total).toBe(63);
  });
});

describe("readPage", () => {
  it("looks for a check before reading anything", () => {
    const doc = docFrom("<html><head><title>Just a moment...</title></head><body><form id='challenge-form'></form></body></html>");
    expect(readPage(doc, "https://www.indeed.com/jobs?q=x", "indeed", "results")).toEqual({ check: { kind: "cloudflare", why: "widget" } });
  });

  it("reads a posting with Job Catcher's own extractor", () => {
    const doc = docFrom(read("../fixtures/linkedin-jobview.html"));
    const out = readPage(doc, "https://www.linkedin.com/jobs/view/4200000002/", "linkedin", "posting");
    expect(out.posting.capture.title).toBeTruthy();
    expect(out.posting.capture.description.length).toBeGreaterThan(20);
    expect(Object.keys(out.posting.capture).sort()).toEqual(
      ["company", "description", "is_remote", "job_type", "location", "pay", "posted", "salary_max", "salary_min", "salary_period", "title"].sort(),
    );
  });

  it("an empty results page is not a broken reader", () => {
    const out = readPage(docFrom("<html><body><h1>No jobs found</h1></body></html>"), "https://www.indeed.com/jobs?q=zzz", "indeed", "results");
    expect(out).toMatchObject({ rows: [], hasResults: false });
    expect(out.shape).toBeUndefined();
  });

  it("an unknown site has no reader", () => {
    expect(readPage(docFrom("<html><body></body></html>"), "https://example.com/", "monster", "results")).toEqual({ error: "no_reader" });
  });
});

describe("helpers", () => {
  it("reads results counts", () => {
    expect(countIn("312 Platform Engineer Jobs in Fernwick, QX")).toBe(312);
    expect(countIn("1,204 jobs")).toBe(1204);
    expect(countIn("57 results")).toBe(57);
    expect(countIn("Help Desk Technician II")).toBeNull();
  });

  it("a page shape holds only tag counts and names", () => {
    const shape = pageShape(docFrom("<div class='a b-1 job-12345'><p data-testid='x-y'>Wren Calloway 555-010-4477</p></div>"));
    expect(shape.classes).toEqual(["a", "b-1"]);
    expect(JSON.stringify(shape)).not.toMatch(/Wren|555|12345/);
  });
});
