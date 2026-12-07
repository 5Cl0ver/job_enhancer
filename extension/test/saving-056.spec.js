// @vitest-environment happy-dom
// Spec 056 (C): saving jobs. Real job pages (test/real/: structure real,
// every name and text invented); the browser runs are e2e/saving-056.spec.js.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractJob } from "../src/extract/index.js";
import { extractLinkedIn } from "../src/extract/linkedin.js";
import { headerPay } from "../src/extract/icims.js";
import { cleanDescription, noSiteSuffix } from "../src/extract/util.js";
import { postingKey } from "../src/autofill/hosts.js";
import { samePosting } from "../panel/src/lib/context.ts";

const here = dirname(fileURLToPath(import.meta.url));
const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const real = (name) => {
  const html = readFileSync(join(here, "real", name), "utf8");
  const url = /real-posting ats=\S+ url=(\S+)/.exec(html)[1];
  return { html, doc: parse(html), url };
};

describe("C1 Google Careers: each job opened from the results is its own posting", () => {
  it("its id is a sure posting key, so the job saved before is never this one", () => {
    const a = postingKey("https://www.google.com/about/careers/applications/jobs/results/100000000000000001-field-tech?q=x");
    const b = postingKey("https://www.google.com/about/careers/applications/jobs/results/100000000000000002-rack-tech");
    expect(a).toEqual({ scope: "google-careers", key: "google-careers:100000000000000001", sure: true });
    expect(b.key).toBe("google-careers:100000000000000002");
    expect(postingKey("https://www.google.com/about/careers/applications/jobs/results/?q=desk")?.sure).not.toBe(true);
  });
});

describe("C2 LinkedIn signed out: the search page's details pane", () => {
  const { doc, url } = real("linkedin-056c-1.html");

  it("saves the open job's whole description (no 'About the job' heading there)", () => {
    const job = extractLinkedIn(doc, url);
    expect(job).toMatchObject({ title: "Service Desk Technician", company: "Quillon Systems", location: "Fernwick, QX" });
    expect(job.url).toBe("https://www.linkedin.com/jobs/view/4000000056/");
    expect(job.description).toMatch(/^sample invented placeholder filler words only Lorem fixture sample invented\.\n/);
    expect(job.description).not.toMatch(/Show (more|less)|Field Technician|Dunmore/);
  });

  it("never another job's text: a pane showing another job reads nothing", () => {
    const other = url.replace("currentJobId=4000000056", "currentJobId=4000000055");
    expect(extractLinkedIn(doc, other).description).toBe("");
  });

  it("the signed-out job page still reads its own", () => {
    const page = real("linkedin-054b-1.html");
    expect(extractJob(page.doc, page.url).description.length).toBeGreaterThan(500);
  });
});

describe("C3 a careers site's name is never the company; entities are characters", () => {
  const site = "https://jobs.quillon.example/en/jobs/7001/";
  it("drops 'Careers' / 'Career Site' only when the name before it is the site's own", () => {
    expect(noSiteSuffix("Quillon Careers", site)).toBe("Quillon");
    expect(noSiteSuffix("Quillon Career Site", site)).toBe("Quillon");
    expect(noSiteSuffix("Quillon Careers", "https://www.linkedin.com/jobs/view/4000000056/")).toBe("Quillon Careers");
    expect(noSiteSuffix("Careers", site)).toBe("Careers");
    expect(noSiteSuffix("Jobsworth Labs", site)).toBe("Jobsworth Labs");
    expect(noSiteSuffix("Quillon Careers")).toBe("Quillon Careers");
  });

  it("real names stay, on any site (their own too)", () => {
    for (const [name, url] of [
      ["Odd Jobs", site],
      ["Odd Jobs", "https://www.oddjobs.example/jobs/1"],
      ["Inside Jobs", "https://careers.inside.example/x"],
      ["Pinnacle Career", "https://pinnacle.example/jobs/2"],
    ]) expect(noSiteSuffix(name, url)).toBe(name);
  });

  it("only whole entities: a link's '&region=' or '&not=' stays", () => {
    const text = "Apply: https://quillon.example/a?x=1&region=qx&para=2&not=3&copy=4 &amp; more";
    expect(cleanDescription(text)).toBe("Apply: https://quillon.example/a?x=1&region=qx&para=2&not=3&copy=4 & more");
  });

  it("the job data's company and text, escaped twice", () => {
    const data = {
      "@context": "https://schema.org",
      "@type": "JobPosting",
      title: "Data Analyst",
      hiringOrganization: { "@type": "Organization", name: "Quillon Careers" },
      jobLocation: { "@type": "Place", address: { addressLocality: "Fernwick", addressCountry: "QX" } },
      description: "<p>What you'll bring</p><p>&amp;#xa0;</p><p>We win together</p><p>&amp;#xa0;</p><p>Quillon&#8217;s culture</p>",
    };
    const doc = parse(`<html><head><title>Data Analyst | Quillon Careers</title><script type="application/ld+json">${JSON.stringify(data)}</script></head><body><h1>Data Analyst</h1></body></html>`);
    const job = extractJob(doc, "https://jobs.quillon.example/en/jobs/7001/data-analyst/");
    expect(job.company).toBe("Quillon");
    expect(job.description).toBe("What you'll bring\n\nWe win together\n\nQuillon’s culture");
  });

  it("a no-break space is a space, a line of only one is gone", () => {
    expect(cleanDescription("Pay range\n \n \nBenefits")).toBe("Pay range\n\nBenefits");
  });
});

describe("C4 iCIMS: the header's pay", () => {
  it("a range with no period, five figures: a year's", () => {
    expect(headerPay("$71,799 - $98,936, depending on experience")).toEqual({ salary_min: 71799, salary_max: 98936, salary_period: "yearly" });
  });
  it("a period it says wins; small numbers with none are never guessed", () => {
    expect(headerPay("$24.50 - $30.00 per hour")).toEqual({ salary_min: 25, salary_max: 30, salary_period: "hourly" });
    expect(headerPay("$24 - $30")).toEqual({});
    expect(headerPay("Competitive")).toEqual({});
  });
  it("read off a real iCIMS posting's header", () => {
    const { html, url } = real("icims-054b-1.html");
    const withPay = html.replace(
      /<div class="iCIMS_JobHeaderTag">\s*<dt class="iCIMS_JobHeaderField">Category<\/dt>/,
      (tag) => `<div class="iCIMS_JobHeaderTag">\n<dt class="iCIMS_JobHeaderField">Salary Range</dt>\n<dd class="iCIMS_JobHeaderData"><span>\n$71,799 - $98,936, depending on experience</span>\n</dd>\n</div>\n${tag}`,
    );
    const job = extractJob(parse(withPay), url);
    expect(job).toMatchObject({ salary_min: 71799, salary_max: 98936, salary_period: "yearly" });
    expect(extractJob(parse(html), url).salary_min).toBeNull();
  });
});

describe("C5 the same posting saved again", () => {
  const job = { url: "https://www.linkedin.com/jobs/view/4000000056/" };
  it("is known by the posting's own id, from any of its addresses", () => {
    expect(samePosting(job, "https://www.linkedin.com/jobs/search/?keywords=desk&currentJobId=4000000056")).toBe(true);
    expect(samePosting(job, "https://www.linkedin.com/jobs/view/service-desk-technician-at-quillon-4000000056?trk=x")).toBe(true);
    expect(samePosting(job, "https://www.linkedin.com/jobs/view/4000000057/")).toBe(false);
  });
  it("never by a link many jobs share", () => {
    const page = { url: "https://www.quillon.example/careers" };
    expect(samePosting(page, "https://www.quillon.example/careers")).toBe(false);
    expect(samePosting({ url: "" }, "https://www.linkedin.com/jobs/view/4000000056/")).toBe(false);
  });
  it("the same rule as the app's sure_posting_key (backend tests/test_saving_056.py)", () => {
    const same = (a, b) => samePosting({ url: a }, b);
    // Greenhouse: board, embed (?token=) and a careers page's ?gh_jid= agree.
    expect(same("https://job-boards.greenhouse.io/quillon/jobs/5550001", "https://boards.greenhouse.io/embed/job_app?token=5550001")).toBe(true);
    expect(same("https://job-boards.greenhouse.io/quillon/jobs/5550001", "https://www.quillon.example/careers?gh_jid=5550001")).toBe(true);
    // Ashby by ?ashby_jid=, Workday by its requisition id whatever the place in the path.
    expect(same("https://jobs.ashbyhq.com/quillon/0f3e8d4a-1b2c-4d5e-8f90-123456789abc", "https://www.quillon.example/careers?ashby_jid=0f3e8d4a-1b2c-4d5e-8f90-123456789abc")).toBe(true);
    expect(same("https://quillon.wd5.myworkdayjobs.com/en-US/Ext/job/Fernwick-QX/Desk-Tech_JR-1001", "https://quillon.wd5.myworkdayjobs.com/Ext/job/Dunmore-QX/Desk-Tech_JR-1001/apply/applyManually")).toBe(true);
    // Sites the app doesn't key for sure: never promised as an update.
    expect(same("https://www.indeed.com/viewjob?jk=abc123def", "https://www.indeed.com/viewjob?jk=abc123def")).toBe(false);
    expect(same("https://google.evil.example/about/careers/applications/jobs/results/100000000000000001", "https://google.evil.example/about/careers/applications/jobs/results/100000000000000001")).toBe(false);
  });
});
