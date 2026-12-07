// @vitest-environment happy-dom
// Spec 054 (B): saving jobs, read from REAL job pages saved headless
// (test/real/*-054b-*.html: structure real, every name and text invented).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { extractJob, tidyPageJob } from "../src/extract/index.js";
import { mapJobPosting } from "../src/extract/jsonld-map.js";
import { adpPay } from "../src/extract/adp.js";
import { googleCareersJobId, isGoogleSearch } from "../src/extract/google.js";
import { workdayCompany } from "../src/extract/workday.js";
import { cleanLocation, stripHtml } from "../src/extract/util.js";
import { createSavedSync } from "../src/savedSync.js";
import { payLine } from "../panel/src/lib/pay.ts";
import { extractJobFromPage } from "../panel/src/lib/extractPage.js";
import { Window } from "happy-dom";

const here = dirname(fileURLToPath(import.meta.url));
const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const real = (name) => {
  const html = readFileSync(join(here, "real", name), "utf8");
  const url = /real-posting ats=\S+ url=(\S+)/.exec(html)[1];
  return { doc: parse(html), url };
};
// Raw tags or escaped ones: never in a saved description.
const TAGS = /<\/?(br|strong|p|ul|li|b|em|div|span)\b|&lt;|&gt;/i;

describe("B1 Google's job search is never read as one job", () => {
  it("knows Google's search pages (the udm=8 job list too), and only those", () => {
    expect(isGoogleSearch("https://www.google.com/search?q=help+desk+jobs&udm=8")).toBe(true);
    expect(isGoogleSearch("https://www.google.co.uk/search?q=x&ibp=htl;jobs")).toBe(true);
    expect(isGoogleSearch("https://www.google.com/about/careers/applications/jobs/results/1-x")).toBe(false);
    expect(isGoogleSearch("https://jobs.example.com/search?q=x")).toBe(false);
  });
});

describe("B2 Google Careers: the job opened from the results, not the results page", () => {
  const { doc, url } = real("google-careers-054b-1.html");

  it("reads the open job's own block (the page keeps 'Search Jobs' and the results list)", () => {
    const job = extractJob(doc, url);
    expect(job.title).toBe("Field Support Technician (Quillon Lab)");
    expect(job.company).toBe("Quillon");
    expect(job.location).toBe("Fernwick, QX");
    expect(job._via).toBe("google-careers");
    // The note above the qualifications is the posting's too (spec 055: its workplace).
    expect(job.description).toMatch(/^Ability to be onsite 5 days a week in Fernwick, QX area\.\n\nMinimum qualifications:/);
    expect(job.description).toContain("About the job");
    expect(job.description).not.toMatch(/Search Jobs|jobs matched|Rack Install Technician/);
    // The job's own address, without the search.
    expect(job.url).toBe("https://www.google.com/about/careers/applications/jobs/results/100000000000000001-field-support-technician-quillon-lab");
  });

  it("the results page itself (no job open) names no job", () => {
    expect(googleCareersJobId("https://www.google.com/about/careers/applications/jobs/results/?q=x")).toBe("");
    const list = extractJob(doc, "https://www.google.com/about/careers/applications/jobs/results/?q=x");
    expect(list.title).toBe("");
  });

  it("another job id in the address: never this block's job", () => {
    const other = extractJob(doc, "https://www.google.com/about/careers/applications/jobs/results/100000000000000002-rack-install-technician");
    expect(other.title).not.toBe("Field Support Technician (Quillon Lab)");
  });
});

describe("B2 saved jobs: a save shows as saved right away", () => {
  it("a check already on the wire before the save runs once more after it", async () => {
    let t = 1000;
    const answers = [];
    const fetchSummary = vi.fn(() => new Promise((r) => answers.push(r)));
    const onJobs = vi.fn();
    const sync = createSavedSync({ fetchSummary, onJobs, onError: () => {}, isActive: () => true, now: () => t });
    const early = sync.check({ force: true }); // the page loaded: a check leaves
    t += 400; // … the job is saved meanwhile
    const after = sync.check({ force: true }); // the panel's check after the save
    const ping = sync.check({ force: true }); // and another one: shares the follow-up
    answers[0]({ signedIn: true, changed: true, version: "v1", jobs: [] }); // the list from before the save
    await early;
    await vi.waitFor(() => expect(fetchSummary).toHaveBeenCalledTimes(2));
    answers[1]({ signedIn: true, changed: true, version: "v2", jobs: [{ id: "new" }] });
    await Promise.all([after, ping]);
    expect(fetchSummary).toHaveBeenCalledTimes(2);
    expect(onJobs).toHaveBeenLastCalledWith([{ id: "new" }]);
  });
});

describe("B3 ADP Workforce Now: the job view's own details", () => {
  const { doc, url } = real("adp-054b-1.html");

  it("title, place, pay and description; the employer (never in its text) left for the person", () => {
    const job = extractJob(doc, url);
    expect(job.title).toBe("Bench Test Technician");
    expect(job.location).toBe("Fernwick, QX, US");
    expect([job.salary_min, job.salary_max, job.salary_period]).toEqual([21, 26, "hourly"]);
    expect(job.description).toMatch(/^Position: Bench Test Technician/);
    expect(job.description).toContain("Job Responsibilities");
    expect(job.description).not.toMatch(/Requisition ID|Salary Range|Copy URL/);
    expect(job.company).toBe("");
    expect(job.url).toBe(url);
  });

  it("a pay in another dollar is never saved as US dollars", () => {
    expect(adpPay("CA$22.00 To CA$25.00 Hourly")).toBeNull();
    expect(adpPay("$60,000.00 To $80,000.00 Yearly")).toEqual({ salary_min: 60000, salary_max: 80000, salary_period: "yearly" });
    expect(adpPay("US$30.00 To US$34.00 Hourly")).toEqual({ salary_min: 30, salary_max: 34, salary_period: "hourly" });
  });
});

describe("B5 Workday: the employer, never a payroll entity's code", () => {
  const url = "https://quillon.wd1.myworkdayjobs.com/en-US/External/job/US-QX-Fernwick/Systems-Engineer_JR1001";

  it("'100 Quillon Corporation' → 'Quillon Corporation' (040's cases unchanged)", () => {
    expect(workdayCompany("100 Quillon Corporation", url)).toBe("Quillon Corporation");
    expect(workdayCompany("100 Quillon, Inc.", url)).toBe("Quillon, Inc.");
    expect(workdayCompany("2100 Quillon USA", url)).toBe("Quillon");
    expect(workdayCompany("KR02 Quillon HK Ltd. Korea Br", url)).toBe("Quillon");
    expect(workdayCompany("Quillon Corporation", url)).toBe("Quillon Corporation");
  });

  it("the panel's own page reader (no content script) gets the same rule", () => {
    const job = tidyPageJob({ title: "Systems Engineer", company: "100 Quillon Corporation", location: "", description: "" }, url);
    expect(job.company).toBe("Quillon Corporation");
    const elsewhere = tidyPageJob({ title: "Engineer", company: "100 Main Street Bakery", location: "", description: "" }, "https://bakery.example.com/jobs/1");
    expect(elsewhere.company).toBe("100 Main Street Bakery");
  });
});

describe("B6 LinkedIn: descriptions are plain text, never raw tags", () => {
  const file = readFileSync(join(here, "real", "linkedin-054b-1.html"), "utf8");
  const url = /real-posting ats=\S+ url=(\S+)/.exec(file)[1];

  it("its job data writes the description with escaped tags: they go like real ones", () => {
    // The job data exactly as a browser hands it over (a script's text is
    // never entity-decoded; happy-dom's parser would, so it's read raw here).
    const data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(file)[1]);
    expect(data.description).toMatch(/^&lt;strong&gt;/);
    const job = mapJobPosting(data, url);
    expect(job.title).toBe("Service Desk Technician");
    expect(job.description).not.toMatch(TAGS);
    expect(job.description).toMatch(/^keeps laptops and phones running for our Fernwick team Quillon\.\n/);
    expect(extractJob(parse(file), url).description).not.toMatch(TAGS);
  });

  it("escaped tags of any shape go; text that only looks like a tag stays", () => {
    expect(stripHtml("&lt;strong&gt;Hi&lt;br&gt;&lt;/strong&gt;Next")).toBe("Hi\nNext");
    expect(stripHtml('&lt;p style=&quot;margin:0&quot;&gt;Hi&lt;/p&gt;')).toBe("Hi");
    expect(stripHtml("Budget &lt; 10 and 5 &gt; 3")).toBe("Budget < 10 and 5 > 3");
    expect(stripHtml("One&amp;lt;br&amp;gt;Two")).toBe("One\nTwo");
  });

  it("text a page shows as <…> is kept: only formatting tags, only in fully escaped data", () => {
    // A page's own HTML (real tags) writing "<canvas>" as text: never deleted.
    expect(stripHtml("<p>Experience with &lt;canvas&gt;, &lt;svg&gt; and WebGL</p>")).toBe("Experience with <canvas>, <svg> and WebGL");
    expect(stripHtml("<p>Use &lt;Company Name&gt; here</p>")).toBe("Use <Company Name> here");
    expect(stripHtml("<p>Wrap it in &lt;b&gt; tags</p>")).toBe("Wrap it in <b> tags");
    // Fully escaped data: its formatting tags go, any other escaped tag stays text.
    expect(stripHtml("Use &lt;Company Name&gt; here&lt;br&gt;Next")).toBe("Use <Company Name> here\nNext");
    expect(stripHtml("Know &lt;canvas&gt;&lt;br&gt;well")).toBe("Know <canvas>\nwell");
  });

  it("an escaped <img onerror> is never turned into a tag", () => {
    const evil = "Hi &lt;img src=x onerror=alert(1)&gt;&lt;br&gt;there";
    expect(stripHtml(evil)).toBe("Hi <img src=x onerror=alert(1)>\nthere");
    // The panel's own reader (no content script): parsed inert, kept as text.
    const w = new Window({ url: "https://careers.quillon.example/jobs/7" });
    // "&" written as \u0026 in the script's JSON: happy-dom decodes entities in a script's text (browsers don't).
    const data = { "@type": "JobPosting", title: "Field Technician", hiringOrganization: { name: "Quillon" }, description: evil };
    w.document.write(`<title>x</title><script type="application/ld+json">${JSON.stringify(data).replace(/&/g, "\\u0026")}</script><p>Field Technician</p>`);
    const keep = { document: globalThis.document, location: globalThis.location, window: globalThis.window };
    Object.assign(globalThis, { document: w.document, location: w.location, window: w });
    let job;
    try {
      job = extractJobFromPage();
    } finally {
      Object.assign(globalThis, keep);
    }
    expect(job.description).toBe("Hi <img src=x onerror=alert(1)>\nthere");
    expect(w.document.querySelector("img")).toBeNull();
  });
});

describe("B7 iCIMS: the posting's text, never its header block", () => {
  const { doc, url } = real("icims-054b-1.html");

  it("starts at the first section, without Job Locations / ID / Company / Category", () => {
    const job = extractJob(doc, url);
    expect(job.title).toBe("Help Desk Analyst I");
    expect(job.description).toMatch(/^About Us\n/);
    expect(job.description).not.toMatch(/Job Locations|2026-10001|Category|Posted Date|Apply for this job online/);
    expect(job.description).toContain("Job Summary");
  });
});

describe("B8 a job type is never the place", () => {
  it("'Full-time' read where the place should be is dropped", () => {
    expect(cleanLocation("Full-time")).toBe("");
    expect(cleanLocation("Part-time, Contract")).toBe("");
    expect(cleanLocation("Fernwick, QX")).toBe("Fernwick, QX");
    expect(cleanLocation("Contract Ave, Fernwick, QX")).toBe("Contract Ave, Fernwick, QX");
  });
});

describe("B9 the panel's saved card shows pay the way My Jobs does", () => {
  it("one format with the app", () => {
    expect(payLine(60000, 90000, "yearly")).toBe("$60,000 – $90,000");
    expect(payLine(22, 25, "hourly")).toBe("$22 – $25 /hr");
    expect(payLine(60000, null, null)).toBe("$60,000+");
    expect(payLine(null, 90000, "yearly")).toBe("Up to $90,000");
    expect(payLine(80000, -1, "yearly")).toBe("$80,000+");
    expect(payLine(null, null, "yearly")).toBe("");
  });
});
