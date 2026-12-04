// @vitest-environment happy-dom
// Which saved job an application page is (053 B): a job saved from a board
// (its address, its way of writing the company) known on the company's own
// application by its requisition id, its title and company, or the saved
// address with an Apply step on its end; never a guess between two, and the
// likely ones asked about. The page's own words come from REAL saved pages
// (test/real: structure real, text replaced). Invented companies throughout.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bestJobMatch, companyKey, decideJob, jobChoices, placeFits, rankJobs, sameCompany, sharedRef, titleFit, underAddress } from "../panel/src/lib/context.ts";
import { refIds, urlRefIds } from "../src/jobRefs.js";
import { pageFacts } from "../src/pageFacts.js";
import { postingKey } from "../src/autofill/hosts.js";
import { postingLevelId } from "../src/tabJob.js";

const here = dirname(fileURLToPath(import.meta.url));
const real = (name) => new DOMParser().parseFromString(readFileSync(join(here, "real", name), "utf8"), "text/html");

const job = (over) => ({
  id: "j1",
  job_listing_id: "l1",
  title: "Software Engineer I",
  company: "Tidewell Athletics",
  location: "1 Example Way, Beaverton, OR 97005",
  url: "https://www.indeed.com/viewjob?jk=aa11bb22cc33dd44",
  applied: false,
  refs: ["req:55123"],
  ...over,
});
const WD = "https://tidewell.wd1.myworkdayjobs.com/en-US/careers/job/Beaverton-Oregon/Software-Engineer-I_R-55123";

describe("a posting's own ids", () => {
  it("reads requisition ids and labelled job ids, the same way on both sides", () => {
    expect(refIds("Location\nBeaverton\nJob ID\nR-55123\n\nBecome part of the team")).toEqual(["req:55123"]);
    expect(refIds("Requisition ID: JR-1001-2")).toEqual(["req:1001-2"]);
    expect(refIds("Job ID: 48213 · posted today")).toEqual(["id:48213"]);
    expect(refIds("Position #: AB-9921")).toEqual(["id:ab9921"]);
    // A year, a salary, a zip code and a short R-number are no posting.
    expect(refIds("Since 2019, $85,000 a year, Beaverton OR 97005, R2 unit")).toEqual([]);
    expect(urlRefIds(`${WD}/apply/applyManually`)).toContain("req:55123");
    expect(urlRefIds("https://www.linkedin.com/jobs/view/4000000001/")).toEqual(["id:4000000001"]);
  });
});

describe("company names written two ways", () => {
  it("are one company with legal words, a unit code or more words taken off", () => {
    expect(companyKey("TIDEWELL ATHLETICS, Inc. – PHK")).toBe("tidewell athletics");
    expect(companyKey("The Quillmere Company, LLC")).toBe("quillmere");
    expect(sameCompany("TIDEWELL ATHLETICS, Inc. – PHK", "Tidewell Athletics")).toBe(true);
    expect(sameCompany("Relmont, Inc.", "Relmont")).toBe(true);
    expect(sameCompany("Brightfenhealth", "Brightfen Health Solutions")).toBe(true);
    expect(sameCompany("Larkspur Data Group", "Larkspur Data")).toBe(true);
  });
  it("are never two companies that only start alike", () => {
    expect(sameCompany("Larkspur", "Larkspur Robotics")).toBe(false);
    expect(sameCompany("Tidewell Athletics", "Tidewell Marine")).toBe(false);
    expect(sameCompany("Global", "Global Services")).toBe(false);
  });
});

describe("titles", () => {
  it("are the same job with extras aside, never another level", () => {
    expect(titleFit("IT Systems Engineer (Corporate IT)", "IT Systems Engineer")).toBe("same");
    expect(titleFit("Software Engineer I", "Software Engineer II")).toBe("no");
    expect(titleFit("Senior Data Analyst", "Data Analyst")).toBe("no");
    expect(titleFit("Billing Analyst, Revenue", "Billing Analyst")).toBe("close");
  });
  it("a street address names its city", () => {
    expect(placeFits("1 Example Way, Beaverton, OR 97005", "Beaverton Oregon")).toBe(true);
    expect(placeFits("1 Example Way, Beaverton, OR 97005", "Portland, OR")).toBe(false);
  });
});

describe("a Workday application for a job saved from a board (the requisition-id report)", () => {
  const page = { url: `${WD}/apply/applyManually`, title: "Careers" };
  const facts = { titles: [], company: "TIDEWELL ATHLETICS, Inc. – PHK", refs: [] };

  it("is the saved job: its requisition id is in the address and in the saved text", () => {
    expect(bestJobMatch(page, [job()], [], undefined, { facts })?.id).toBe("j1");
    expect(sharedRef(page, job(), facts)).toBe(true);
    // A saved title the board wrote differently still matches by its id.
    expect(bestJobMatch(page, [job({ title: "Software Engineer I - Merch Tools" })], [], undefined, { facts })?.id).toBe("j1");
  });

  it("without the server's ids, the title and place in the address still say it", () => {
    expect(bestJobMatch(page, [job({ refs: [] })])?.id).toBe("j1");
  });

  it("the same requisition number at another company is never this page", () => {
    const other = job({ company: "Harbor Lane Foods" });
    expect(bestJobMatch(page, [other], [], undefined, { facts })).toBeNull();
    expect(sharedRef(page, other, facts)).toBe(false);
  });

  it("another requisition at the same company is never this page", () => {
    expect(bestJobMatch(page, [job({ title: "Data Engineer", refs: ["req:55999"] })], [], undefined, { facts })).toBeNull();
  });
});

describe("the saved address with an application step on its end", () => {
  it("is that job (Jobvite on its own host, ids in letters)", () => {
    const saved = job({ url: "https://jobs.example-careers.test/brightfen/job/oQwErTy1", company: "Brightfen Credit Union", title: "Billing Analyst", refs: [] });
    expect(underAddress(saved.url, `${saved.url}/apply`)).toBe(true);
    expect(bestJobMatch({ url: `${saved.url}/apply`, title: "Brightfen Careers" }, [saved])?.id).toBe("j1");
    expect(bestJobMatch({ url: "https://jobs.example-careers.test/brightfen/job/oOther12/apply", title: "Brightfen Careers" }, [saved])).toBeNull();
    // A site's root is no posting.
    expect(underAddress("https://jobs.example-careers.test/brightfen", "https://jobs.example-careers.test/brightfen/apply")).toBe(false);
  });

  it("Jobvite's and JazzHR's own posting ids", () => {
    expect(postingKey("https://jobs.jobvite.com/brightfen/job/oQwErTy1/apply")?.key).toBe(postingKey("https://jobs.jobvite.com/brightfen/job/oQwErTy1")?.key);
    expect(postingKey("https://jobs.jobvite.com/brightfen/job/oQwErTy1")?.sure).toBe(true);
    expect(postingKey("https://quillmere.applytojob.com/apply/Ab3dE5fG7h/Mobile-App-Builder")?.key).toBe("jazzhr:quillmere.applytojob.com:ab3de5fg7h");
    expect(postingLevelId("https://quillmere.applytojob.com/apply/Ab3dE5fG7h/Mobile-App-Builder")).toBe("ab3de5fg7h");
  });
});

describe("real application pages say which job they are", () => {
  it("Greenhouse: its title and company", () => {
    const facts = pageFacts(real("greenhouse-b-1.html"));
    expect(facts.titles).toContain("Support Lead (North)");
    expect(facts.company).toBe("Larkspur Data");
    const saved = job({ title: "Support Lead (North)", company: "Larkspur Data, Inc.", url: "https://www.linkedin.com/jobs/view/4000000009/", refs: [] });
    // The page's own address (its job id) is another site's: the words decide.
    const page = { url: "https://job-boards.greenhouse.io/larkspurdata/jobs/7000000001", title: "Job Application for Support Lead (North) at Larkspur Data" };
    expect(bestJobMatch(page, [saved], [], undefined, { facts })?.id).toBe("j1");
    // Another company's job of that title is never it.
    expect(bestJobMatch(page, [job({ title: "Support Lead (North)", company: "Harbor Lane Foods", refs: [] })], [], undefined, { facts })).toBeNull();
  });

  it("JazzHR and Jobvite: the tab title names the job and the company", () => {
    const jz = real("jazzhr-b-1.html");
    const jzPage = { url: "https://quillmere.applytojob.com/apply/Ab3dE5fG7h/Mobile-App-Builder", title: jz.title };
    expect(bestJobMatch(jzPage, [job({ title: "Mobile App Builder", company: "Quillmere Software", url: "https://www.indeed.com/viewjob?jk=ee55", refs: [] })], [], undefined, { facts: pageFacts(jz) })?.id).toBe("j1");
    const jv = real("jobvite-b-1.html");
    const jvPage = { url: "https://jobs.jobvite.com/brightfen/job/oQwErTy1/apply", title: jv.title };
    expect(bestJobMatch(jvPage, [job({ title: "Billing Analyst", company: "Brightfen", url: "https://www.linkedin.com/jobs/view/4000000010/", refs: [] })], [], undefined, { facts: pageFacts(jv) })?.id).toBe("j1");
  });

  it("reads a requisition id from a page's words", () => {
    const doc = new DOMParser().parseFromString("<html><body><h1>Billing Analyst</h1><dl><dt>Job requisition ID</dt><dd>R-55123</dd></dl></body></html>", "text/html");
    expect(pageFacts(doc).refs).toContain("req:55123");
  });
});

describe("never a guess: the likely ones are asked about", () => {
  const ghPage = { url: "https://job-boards.greenhouse.io/larkspurdata/jobs/7000000001", title: "Careers" };

  it("the same title, company unknown: asked, not used", () => {
    const saved = [job({ title: "Support Lead (North)", company: "Larkspur Data", refs: [] })];
    const facts = { titles: ["Support Lead (North)"], company: "", refs: [] };
    expect(bestJobMatch(ghPage, saved, [], undefined, { facts })).toBeNull();
    expect(jobChoices(ghPage, saved, [], facts).map((j) => j.id)).toEqual(["j1"]);
    // Said not to be this page: not asked about again.
    expect(jobChoices(ghPage, saved, ["j1"], facts)).toEqual([]);
  });

  it("two different sure postings: both asked about, neither used", () => {
    const facts = { titles: [], company: "Tidewell Athletics", refs: ["req:55123"] };
    const two = [job(), job({ id: "j2", title: "Data Engineer" })];
    const ranked = rankJobs({ url: "https://careers.tidewell.example/apply", title: "Apply" }, two, facts);
    expect(ranked.filter((r) => r.sure)).toHaveLength(2);
    expect(decideJob(ranked)).toEqual({ job: null, ask: expect.arrayContaining([expect.objectContaining({ id: "j1" }), expect.objectContaining({ id: "j2" })]) });
  });

  it("the user's answer for this page wins, and No still wins over it", () => {
    const page = { url: "https://careers.tidewell.example/apply", title: "Apply" };
    expect(bestJobMatch(page, [job(), job({ id: "j2" })], [], undefined, { confirmed: "j2" })?.id).toBe("j2");
    expect(bestJobMatch(page, [job(), job({ id: "j2" })], ["j2"], undefined, { confirmed: "j2" })).toBeNull();
  });
});
