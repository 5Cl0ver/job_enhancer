// @vitest-environment happy-dom
// Which saved job an application page is (053 B): a job saved from a board
// (its address, its way of writing the company) known on the company's own
// application by its requisition id, its title and company, or the saved
// address with an Apply step on its end; never a guess between two, and the
// likely ones asked about. The page's own words come from REAL saved pages
// (test/real: structure real, text replaced). Invented companies, places
// and ids throughout.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addressNamesJob, answerLasts, bestJobMatch, companyKey, decideJob, jobChoices, placeFits, rankJobs, sameCompany, sharedRef, titleFit, titleInTab, underAddress } from "../panel/src/lib/context.ts";
import { labelledIds, refIds, urlRefIds } from "../src/jobRefs.js";
import { pageFacts } from "../src/pageFacts.js";
import { postingKey } from "../src/autofill/hosts.js";
import { postingLevelId } from "../src/tabJob.js";

const here = dirname(fileURLToPath(import.meta.url));
const real = (name) => new DOMParser().parseFromString(readFileSync(join(here, "real", name), "utf8"), "text/html");
const docOf = (body, title = "") => new DOMParser().parseFromString(`<html><head><title>${title}</title></head><body>${body}</body></html>`, "text/html");

const job = (over) => ({
  id: "j1",
  job_listing_id: "l1",
  title: "Platform Engineer I",
  company: "Quillfeather Gear",
  location: "12 Example Way, Lakemont, ZZ 00000",
  url: "https://www.indeed.com/viewjob?jk=aa11bb22cc33dd44",
  applied: false,
  refs: ["req:55123"],
  ...over,
});
const WD = "https://quillfeather.wd1.myworkdayjobs.com/en-US/careers/job/Lakemont-Zedland/Platform-Engineer-I_R-55123";

describe("a posting's own ids", () => {
  it("reads requisition ids and labelled job ids from a saved job's text", () => {
    expect(refIds("Location\nLakemont\nJob ID\nR-55123\n\nJoin the team")).toEqual(["req:55123"]);
    expect(refIds("Requisition ID: JR-1001-2")).toEqual(["req:1001-2"]);
    expect(refIds("Job ID: 48213 · posted today")).toEqual(["id:48213"]);
    expect(refIds("Position #: AB-9921")).toEqual(["id:ab9921"]);
    // A year, a salary, a zip code and a short R-number are no posting.
    expect(refIds("Since 2019, $85,000 a year, Lakemont ZZ 00000, R2 unit")).toEqual([]);
  });

  it("an address names its posting only by a requisition id or its system's own posting id", () => {
    expect(urlRefIds(`${WD}/apply/applyManually`)).toContain("req:55123");
    expect(urlRefIds("https://job-boards.greenhouse.io/larkspurdata/jobs/7000000001")).toEqual(["post:7000000001"]);
    // Zips, dates and company or session ids in the query are no posting (review of #143).
    expect(urlRefIds("https://careers.lakemont.example/jobs/search?location=97201&posted=20241105")).toEqual([]);
    expect(urlRefIds("https://myjobs.adp.com/quillcareers/cx/job-details?ccId=19000101_000001")).toEqual([]);
    expect(urlRefIds("https://careers.lakemont.example/jobs/a1b2c3d4-0000-4000-8000-000000012345/apply").every((x) => !/^id:/.test(x))).toBe(true);
  });
});

describe("company names written two ways", () => {
  it("are one company with legal words, a unit code or more words taken off", () => {
    expect(companyKey("QUILLFEATHER GEAR, Inc. – XYZ")).toBe("quillfeather gear");
    expect(companyKey("The Quillmere Company, LLC")).toBe("quillmere");
    expect(sameCompany("QUILLFEATHER GEAR, Inc. – XYZ", "Quillfeather Gear")).toBe(true);
    expect(sameCompany("Relmont, Inc.", "Relmont")).toBe(true);
    expect(sameCompany("Brightfenhealth", "Brightfen Health Solutions")).toBe(true);
    expect(sameCompany("Larkspur Data Group", "Larkspur Data")).toBe(true);
  });
  it("are never two companies that only start alike", () => {
    expect(sameCompany("Larkspur", "Larkspur Robotics")).toBe(false);
    expect(sameCompany("Quillfeather Gear", "Quillfeather Marine")).toBe(false);
    expect(sameCompany("Global", "Global Services")).toBe(false);
  });
});

describe("titles", () => {
  it("are the same job with extras aside, never another level", () => {
    expect(titleFit("IT Systems Engineer (Corporate IT)", "IT Systems Engineer")).toBe("same");
    expect(titleFit("Platform Engineer I", "Platform Engineer II")).toBe("no");
    expect(titleFit("Senior Data Analyst", "Data Analyst")).toBe("no");
    expect(titleFit("Billing Analyst, Revenue", "Billing Analyst")).toBe("close");
  });

  it("a tab title names the saved title only as a title of its own (review of #143)", () => {
    expect(titleInTab("Software Engineer at Acme", "Software Engineer")).toBe(true);
    expect(titleInTab("Acme Careers - Apply for Software Engineer", "Software Engineer")).toBe(true);
    expect(titleInTab("Senior Software Engineer | Acme", "Software Engineer")).toBe(false);
    expect(titleInTab("Software Engineer Manager - Acme", "Software Engineer")).toBe(false);
    const saved = [job({ title: "Software Engineer", company: "Acme", refs: [], url: "https://www.linkedin.com/jobs/view/4000000021/" })];
    for (const title of ["Senior Software Engineer | Acme", "Software Engineer Manager - Acme"]) {
      expect(bestJobMatch({ url: "https://careers.acme.example/jobs/88/apply", title }, saved)).toBeNull();
    }
    expect(bestJobMatch({ url: "https://careers.acme.example/jobs/88/apply", title: "Software Engineer | Acme" }, saved)?.id).toBe("j1");
  });

  it("a street address names its city", () => {
    expect(placeFits("12 Example Way, Lakemont, ZZ 00000", "Lakemont Zedland")).toBe(true);
    expect(placeFits("12 Example Way, Lakemont, ZZ 00000", "Riverbend, ZZ")).toBe(false);
  });
});

describe("a Workday application for a job saved from a board (the requisition-id report)", () => {
  const page = { url: `${WD}/apply/applyManually`, title: "Careers" };
  const facts = { titles: [], company: "QUILLFEATHER GEAR, Inc. – XYZ", refs: [] };

  it("is the saved job: its requisition id is in the address and in the saved text", () => {
    expect(bestJobMatch(page, [job()], [], undefined, { facts })?.id).toBe("j1");
    expect(sharedRef(page, job(), facts)).toBe(true);
    // A saved title the board wrote differently still matches by its id.
    expect(bestJobMatch(page, [job({ title: "Platform Engineer I - Tools" })], [], undefined, { facts })?.id).toBe("j1");
  });

  it("without the server's ids, the title and place in the address still say it", () => {
    expect(bestJobMatch(page, [job({ refs: [] })])?.id).toBe("j1");
  });

  it("the same requisition number at another company is never this page", () => {
    const other = job({ company: "Harbor Lane Foods" });
    expect(bestJobMatch(page, [other], [], undefined, { facts })).toBeNull();
    expect(sharedRef(page, other, facts)).toBe(false);
  });

  it("the page's own requisition isn't the job's: never it, even with the same title and company", () => {
    expect(bestJobMatch(page, [job({ refs: ["req:55999"] })], [], undefined, { facts })).toBeNull();
    expect(jobChoices(page, [job({ refs: ["req:55999"] })], [], facts)).toEqual([]);
  });

  it("only the ADDRESS naming the job's id teaches its link; words on the page never do", () => {
    expect(addressNamesJob(page.url, job())).toBe(true);
    const plain = { url: "https://careers.quillfeather.example/apply", title: "Apply | Quillfeather Gear" };
    const fromWords = { titles: [], company: "Quillfeather Gear", refs: ["req:55123"] };
    expect(sharedRef(plain, job(), fromWords)).toBe(true);
    expect(addressNamesJob(plain.url, job())).toBe(false);
  });
});

describe("numbers in an address are no posting (review of #143)", () => {
  it("one search address with a zip and a date never makes Engineer I the Engineer II page", () => {
    const search = "https://careers.lakemont.example/jobs/search?location=97201&posted=20241105";
    const saved = [job({ title: "Engineer I", company: "Lakemont Works", url: search, refs: [] })];
    expect(bestJobMatch({ url: search, title: "Engineer II | Lakemont Works" }, saved)).toBeNull();
  });

  it("two ADP postings at one company share a company id, never a posting", () => {
    const ccId = "ccId=19000101_000001";
    const saved = [job({ title: "Data Clerk", company: "Quill Co", url: `https://myjobs.adp.com/quillcareers/cx/job-details?reqId=9000001&${ccId}`, refs: [] })];
    expect(bestJobMatch({ url: `https://myjobs.adp.com/quillcareers/cx/job-details?reqId=9000002&${ccId}`, title: "Careers" }, saved)).toBeNull();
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

  it("never a sign-in, sign-up or search page under it", () => {
    const saved = "https://jobs.example-careers.test/brightfen/job/oQwErTy1";
    for (const step of ["login", "signin", "register", "search", "candidate"]) expect(underAddress(saved, `${saved}/${step}`)).toBe(false);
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
    const saved = job({ title: "Support Lead (North)", company: "Larkspur Data, Inc.", url: "https://www.linkedin.com/jobs/view/4000000009/", refs: [], location: "" });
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

  it("reads its own requisition id from its header, never another job's further down", () => {
    const filler = "<p>" + "Words about the team and the role. ".repeat(80) + "</p>";
    const doc = docOf(`<main><section><h1>Billing Analyst</h1><dl><dt>Job requisition ID</dt><dd>R-55123</dd></dl></section>${filler}<aside><h2>Similar jobs</h2><p>Billing Lead · Job ID: R-55999</p><p>Job ID: 48213</p></aside></main>`);
    const facts = pageFacts(doc);
    expect(facts.refs).toEqual(["req:55123"]);
    expect(labelledIds("Job requisition ID R-55123")).toEqual(["req:55123"]);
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
    const facts = { titles: [], company: "Quillfeather Gear", refs: ["req:55123"] };
    const two = [job(), job({ id: "j2", title: "Data Engineer" })];
    const ranked = rankJobs({ url: "https://careers.quillfeather.example/apply", title: "Apply" }, two, facts);
    expect(ranked.filter((r) => r.sure)).toHaveLength(2);
    expect(decideJob(ranked)).toEqual({ job: null, ask: expect.arrayContaining([expect.objectContaining({ id: "j1" }), expect.objectContaining({ id: "j2" })]) });
  });

  it("one title at one company in two places: two postings, asked about; the page's place picks one", () => {
    const page = { url: "https://careers.quillfeather.example/apply", title: "Platform Engineer I | Quillfeather Gear" };
    const two = [job({ refs: [], location: "Lakemont, ZZ" }), job({ id: "j2", refs: [], location: "Riverbend, ZZ" })];
    expect(bestJobMatch(page, two, [], undefined, { facts: { titles: ["Platform Engineer I"], company: "Quillfeather Gear", refs: [] } })).toBeNull();
    expect(decideJob(rankJobs(page, two, { titles: ["Platform Engineer I"], company: "Quillfeather Gear", refs: [] })).ask.map((j) => j.id).sort()).toEqual(["j1", "j2"]);
    const placed = { titles: ["Platform Engineer I"], company: "Quillfeather Gear", location: "Riverbend, ZZ", refs: [] };
    expect(decideJob(rankJobs({ ...page, title: "Apply" }, two, placed)).job?.id).toBe("j2");
  });

  it("a saved job that is another posting on this same system is never asked about", () => {
    const page = { url: "https://jobs.jobvite.com/brightfen/job/oNew9999/apply", title: "Brightfen Careers" };
    const sibling = job({ title: "Billing Analyst", company: "Brightfen", url: "https://jobs.jobvite.com/brightfen/job/oQwErTy1", refs: [] });
    expect(jobChoices(page, [sibling], [], { titles: [], company: "Brightfen", refs: [] })).toEqual([]);
  });

  it("the user's answer for this page wins, and No still wins over it", () => {
    const page = { url: "https://careers.quillfeather.example/apply", title: "Apply" };
    expect(bestJobMatch(page, [job(), job({ id: "j2" })], [], undefined, { confirmed: "j2" })?.id).toBe("j2");
    expect(bestJobMatch(page, [job(), job({ id: "j2" })], ["j2"], undefined, { confirmed: "j2" })).toBeNull();
  });

  it("an answer is kept for the page only when its address names one posting", () => {
    expect(answerLasts("https://jobs.jobvite.com/brightfen/job/oQwErTy1/apply")).toBe(true);
    expect(answerLasts(`${WD}/apply`)).toBe(true);
    expect(answerLasts("https://careers.quillfeather.example/apply")).toBe(false);
    expect(answerLasts("https://careers.quillfeather.example/jobs/search?location=97201")).toBe(false);
  });
});
