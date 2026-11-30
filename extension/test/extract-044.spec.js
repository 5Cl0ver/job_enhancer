// @vitest-environment happy-dom
// Spec 044 saving rules, one by one (the test bank in test/bank/ scores them
// on real saved pages). Invented companies only.
import { describe, expect, it } from "vitest";
import { extractJob } from "../src/extract/index.js";
import { cleanDescription, cleanLocation, companyFromSiteName, nameAround } from "../src/extract/util.js";
import { workdayCompany } from "../src/extract/workday.js";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");

describe("a title is never cut in two", () => {
  it("reads the company around the exact title", () => {
    expect(nameAround("Job Application for Manager, Security - Platform at Northwind Labs", "Manager, Security - Platform")).toBe("Northwind Labs");
    expect(nameAround("Acme Audio - AV Engineer - Platform", "AV Engineer - Platform")).toBe("Acme Audio");
    expect(nameAround("Something else entirely", "AV Engineer")).toBe("");
  });

  it("an unknown site's og:title with ' - ' stays whole, with no company made from it", () => {
    const job = extractJob(parse(`<meta property="og:title" content="Software Engineer - .NET"><h1 hidden>Old browser</h1>`), "https://jobs.example.com/1");
    expect(job.title).toBe("Software Engineer - .NET");
    expect(job.company).toBe("");
  });

  it("a hidden heading is never the title", () => {
    const job = extractJob(parse(`<div style="display:none"><h1>Sorry, your browser is not supported</h1></div><h1>Field Technician</h1>`), "https://jobs.example.com/2");
    expect(job.title).toBe("Field Technician");
  });
});

describe("companies", () => {
  it("a careers site's name, never 'Careers' or the web address", () => {
    expect(companyFromSiteName("Orbitly.jobs")).toBe("Orbitly");
    expect(companyFromSiteName("Quillon Careers")).toBe("Quillon");
    expect(companyFromSiteName("Jobs - Careers at Pomelo")).toBe("Pomelo");
    expect(companyFromSiteName("Careers")).toBe("");
    const job = extractJob(parse(`<h1>Line Cook</h1>`), "https://careers-acmeglobal.example.com/jobs/3");
    expect(job.company).toBe("");
  });

  it("Workday: the employer, never a payroll entity code", () => {
    const url = "https://halcyon.wd5.myworkdayjobs.com/External/job/Remote/Engineer_JR1";
    expect(workdayCompany("2100 Halcyon USA", url)).toBe("Halcyon");
    expect(workdayCompany("KR02 Halcyon HK Ltd. Korea Br", url)).toBe("Halcyon");
    expect(workdayCompany("Cedar State University", url)).toBe("Cedar State University");
    expect(workdayCompany("", url)).toBe("Halcyon");
  });
});

describe("iCIMS: the job is in a frame", () => {
  const outer = `<title>Employment Services - Lakeview Schools - MANAGER - 1 in Miri | Careers</title><iframe></iframe>`;
  it("reads the frame and keeps the page's address", () => {
    const doc = parse(outer);
    const frame = parse(`<h1 class="iCIMS_Header">Custodial Manager - Evening Shift</h1>
      <script type="application/ld+json">{"@type":"JobPosting","title":"UNAVAILABLE","hiringOrganization":{"name":"Lakeview Schools"},"jobLocation":{"address":{"addressLocality":"Miri","addressRegion":"FL"}}}</script>`);
    Object.defineProperty(doc.querySelector("iframe"), "contentDocument", { get: () => frame });
    const job = extractJob(doc, "https://careers-lakeview.icims.com/jobs/1/manager/job");
    expect(job).toMatchObject({ title: "Custodial Manager - Evening Shift", company: "Lakeview Schools", location: "Miri, FL" });
    expect(job.url).toBe("https://careers-lakeview.icims.com/jobs/1/manager/job");
  });

  it("without a reachable frame, never the tab title", () => {
    const job = extractJob(parse(outer), "https://careers-lakeview.icims.com/jobs/1/manager/job");
    expect(job.title).toBe("");
    expect(job.company).toBe("");
  });
});

describe("places", () => {
  it("a glued label comes off and a system's code reads as a place", () => {
    expect(cleanLocation("LocationsUS-OR-Maplewood")).toBe("Maplewood, OR, US");
    expect(cleanLocation("Location: US-OR-Cedar-Falls")).toBe("Cedar Falls, OR, US");
    expect(cleanLocation("Remote, United States")).toBe("Remote, United States");
  });
});

describe("descriptions", () => {
  it("a collapsed button's word or last letter is dropped, a real ending kept", () => {
    expect(cleanDescription("Help us grow. Apply today. E")).toBe("Help us grow. Apply today.");
    expect(cleanDescription("Apply today.\nExpand")).toBe("Apply today.");
    expect(cleanDescription("Apply today. Show more")).toBe("Apply today.");
    expect(cleanDescription("You will own Plan B")).toBe("You will own Plan B");
    expect(cleanDescription("Pay scale. Grade: A")).toBe("Pay scale. Grade: A");
    expect(cleanDescription("We use Plan B. A")).toBe("We use Plan B. A");
    expect(cleanDescription("Apply today. Exp")).toBe("Apply today.");
  });

  it("escaped line breaks become real ones", () => {
    expect(cleanDescription("\\nWhat You'll Do\\nBuild things")).toBe("What You'll Do\nBuild things");
  });
});
