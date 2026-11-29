// The saved job on its own apply pages (spec 041). Invented data.
// Dayforce's Apply adds a locale and /apply/… to the posting's address
// (…/acme/acmecareers/jobs/12345 → …/en-US/acme/acmecareers/jobs/12345/apply/manualApplication):
// the same posting, so the panel knows the job there and its files go in.
// Never another posting, company or board; never a guess.
import { describe, expect, it } from "vitest";
import { postingKey } from "../src/autofill/hosts.js";
import { isCoverLetterUpload, isResumeUpload } from "../src/autofill/resolve.js";
import { postingIds, postingLevelId, sameApplication, siteOf } from "../src/tabJob.js";
import { bestJobMatch } from "../panel/src/lib/context.ts";
import { defaultEngine, enginesFor, letterProblems } from "../panel/src/lib/write.ts";

const DF = "https://jobs.dayforcehcm.com/acme/acmecareers/jobs/12345";
const DF_STEPS = [
  "https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12345",
  "https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12345/apply?flowSelection=true",
  "https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12345/apply/manualApplication?applicationSource=Manual",
  "https://jobs.dayforcehcm.com/fr-CA/acme/acmecareers/jobs/12345/apply/",
];
const job = (id, url, extra = {}) => ({ id, job_listing_id: `L${id}`, title: "IT Support Technician", company: "Acme", location: "", url, applied: false, ...extra });
// Dayforce's apply pages name neither the job nor the company in their title.
const page = (url, title = "Manual Application | Dayforce Jobs") => ({ url, title });

describe("Dayforce: the posting and its apply steps are one posting", () => {
  it("with or without the locale, /apply and its steps too", () => {
    const key = postingKey(DF);
    expect(key).toMatchObject({ sure: true });
    for (const u of DF_STEPS) expect(postingKey(u)).toEqual(key);
  });

  it("never another posting, company or board", () => {
    for (const u of [
      "https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12346/apply",
      "https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/123450",
      "https://jobs.dayforcehcm.com/en-US/globex/acmecareers/jobs/12345/apply",
      "https://jobs.dayforcehcm.com/en-US/acme/CANDIDATEPORTAL/jobs/12345",
    ]) {
      expect(postingKey(u)?.key).not.toBe(postingKey(DF).key);
    }
    // A board's home or search names no posting.
    expect(postingKey("https://jobs.dayforcehcm.com/en-US/acme/acmecareers")).toBeNull();
    expect(postingKey("https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs?search=it")).toBeNull();
  });

  it("the company is the client, locale or not", () => {
    expect(siteOf(DF)).toBe(siteOf(DF_STEPS[2]));
    expect(siteOf(DF)).not.toBe(siteOf("https://jobs.dayforcehcm.com/globex/acmecareers/jobs/12345"));
  });

  it("the panel knows the saved job on every step (a90e92d8, 7227d1d1)", () => {
    const saved = [job("A", DF)];
    for (const u of DF_STEPS) expect(bestJobMatch(page(u), saved)?.id).toBe("A");
  });

  it("never another saved job on the same board, nor this job on another posting", () => {
    const saved = [job("A", DF), job("B", "https://jobs.dayforcehcm.com/acme/acmecareers/jobs/12399", { title: "Help Desk Analyst" })];
    expect(bestJobMatch(page(DF_STEPS[2]), saved)?.id).toBe("A");
    expect(bestJobMatch(page("https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12399/apply/manualApplication"), saved)?.id).toBe("B");
    // A similar job on the same board (another id): neither, even with A's title on the page.
    expect(bestJobMatch(page("https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12400/apply", "IT Support Technician | Acme"), saved)).toBeNull();
    // Another company's posting with the same number.
    expect(bestJobMatch(page("https://jobs.dayforcehcm.com/en-US/globex/globexjobs/jobs/12345/apply"), saved)).toBeNull();
  });

  it("a learned company link names the posting the same way", () => {
    const learned = "https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12345/apply";
    const saved = [job("A", "https://www.linkedin.com/jobs/view/4100000001/", { company_url: learned })];
    expect(bestJobMatch(page(DF_STEPS[2]), saved)?.id).toBe("A");
    expect(sameApplication(learned, DF_STEPS[2])).toBe(true);
    expect(sameApplication(learned, "https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12346/apply")).toBe(false);
    expect(bestJobMatch(page("https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12346/apply"), saved)).toBeNull();
  });
});

describe("a title and company on the page never beat an address that names another posting", () => {
  const titled = (url) => page(url, "IT Support Technician | Acme");
  it("a learned company link to another posting at the same company", () => {
    const saved = [job("A", "https://www.linkedin.com/jobs/view/4100000001/", { company_url: "https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12345/apply" })];
    expect(bestJobMatch(titled("https://jobs.dayforcehcm.com/en-US/acme/acmecareers/jobs/12400"), saved)).toBeNull();
    const wd = [job("W", "https://www.linkedin.com/jobs/view/4100000002/", { company_url: "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Portland-OR/IT-Support-Technician_JR-1234/apply" })];
    expect(bestJobMatch(titled("https://acme.wd5.myworkdayjobs.com/en-US/External/job/Portland-OR/IT-Support-Technician_JR-1299"), wd)).toBeNull();
    // Its own posting still matches.
    expect(bestJobMatch(titled("https://acme.wd5.myworkdayjobs.com/en-US/External/job/Portland-OR/IT-Support-Technician_JR-1234/apply/applyManually"), wd)?.id).toBe("W");
  });
  it("another board of the same Dayforce client", () => {
    expect(bestJobMatch(titled("https://jobs.dayforcehcm.com/en-US/acme/CANDIDATEPORTAL/jobs/12400"), [job("A", DF)])).toBeNull();
  });
  it("a page naming no posting still goes by its title and company", () => {
    expect(bestJobMatch(page("https://acme.example/careers/apply", "IT Support Technician | Acme"), [job("A", DF)])?.id).toBe("A");
  });
});

describe("addresses, more shapes", () => {
  it("a locale like es-419, only as the first part", () => {
    expect(postingKey("https://jobs.dayforcehcm.com/es-419/acme/acmecareers/jobs/12345/apply")).toEqual(postingKey(DF));
    expect(siteOf("https://jobs.dayforcehcm.com/es-419/acme/acmecareers/jobs/12345")).toBe(siteOf(DF));
    expect(siteOf("https://jobs.dayforcehcm.com/acme/en-US/x")).toBe(siteOf(DF));
  });
  it("iCIMS's id is strong with or without a slash after it; Dayforce's ends at its number", () => {
    expect(postingIds("https://careers-acme.icims.com/jobs/12345").strong).toEqual(["icims_job=12345"]);
    expect(postingLevelId("https://careers-acme.icims.com/jobs/12345")).toBe("12345");
    expect(postingLevelId(DF)).toBe("12345");
    expect(postingLevelId("https://jobs.dayforcehcm.com/acme/acmecareers/jobs/12345abc")).toBeNull();
  });
});

describe("iCIMS: the posting and its steps share its id", () => {
  const IC = "https://careers-acme.icims.com/jobs/12345/it-analyst/job?mode=job";
  it("the same posting through login and the candidate steps", () => {
    for (const u of ["https://careers-acme.icims.com/jobs/12345/it-analyst/candidate?mode=apply", "https://careers-acme.icims.com/jobs/12345/login"]) {
      expect(postingKey(u)).toEqual(postingKey(IC));
      expect(bestJobMatch(page(u, "Candidate Profile"), [job("A", IC)])?.id).toBe("A");
    }
  });
  it("never another posting or another company's site", () => {
    expect(postingKey("https://careers-acme.icims.com/jobs/12346/it-analyst/job")?.key).not.toBe(postingKey(IC).key);
    expect(postingKey("https://careers-globex.icims.com/jobs/12345/it-analyst/job")?.key).not.toBe(postingKey(IC).key);
    expect(postingKey("https://careers-acme.icims.com/jobs/search?ss=1")).toBeNull();
  });
});

describe("Dayforce's cover letter box (1c84611a)", () => {
  // As Dayforce draws it: a hidden file box under "Cover Letter", no label of
  // its own; the page has a clear résumé box, so no unclear one is the résumé's (scan.js).
  const box = (id, section) => ({ kind: "file", question: "", hints: { id, name: "file", accept: "doc,docx,pdf,rtf", section, area: section, unclearUploads: 99 } });
  it("is the cover letter's, never the résumé's", () => {
    const letter = box("jobPostingApplication_files_coverLetter", "Cover Letter");
    expect(isCoverLetterUpload(letter)).toBe(true);
    expect(isResumeUpload(letter)).toBe(false);
    const resume = box("jobPostingApplication_files_resume", "Resume Upload");
    expect(isResumeUpload(resume)).toBe(true);
    expect(isCoverLetterUpload(resume)).toBe(false);
    expect(isResumeUpload(box("jobPostingApplication_files_additionalDocument", "Additional Documents"))).toBe(false);
  });
});

describe("Write: only a way that can work (af92cafe)", () => {
  it("the free AI only while it's on; Myself for a cover letter", () => {
    expect(enginesFor("cover_letter", false)).toEqual(["claude", "self"]);
    expect(enginesFor("resume", false)).toEqual(["claude"]);
    expect(enginesFor("cover_letter", true)).toEqual(["nvidia", "claude", "self"]);
  });
  it("until the user picks: the free AI while it's on, else Myself for a letter, else My Claude", () => {
    expect(defaultEngine(enginesFor("cover_letter", true))).toBe("nvidia");
    expect(defaultEngine(enginesFor("cover_letter", false))).toBe("self");
    expect(defaultEngine(enginesFor("resume", false))).toBe("claude");
  });
});


describe("a letter that would go onto real applications unseen", () => {
  it("a [placeholder], an AI's note before or after it, ** or # marks", () => {
    expect(letterProblems("Hi [Hiring Manager],\n\nThe role fits.\n\nWren")).toEqual(["It still has a placeholder: [Hiring Manager]."]);
    expect(letterProblems("Here's your cover letter:\n\nHi Jordan,\nThe role fits.")).toEqual(["Its first line is a note from the AI, not the letter."]);
    expect(letterProblems("Sure! Here it is.\nHi Jordan,\nThe role fits.")).toHaveLength(1);
    expect(letterProblems("Hi Jordan,\nThe role fits.\nWren\nLet me know if you'd like changes.")).toEqual(["Its last line is a note from the AI, not the letter."]);
    expect(letterProblems("**Hi Jordan,**\nThe role fits.")).toEqual(["It has ** or # marks that would show in the letter."]);
    expect(letterProblems("Hi {{name}},\nThe role fits.")).toHaveLength(1);
  });
  it("a plain letter is fine", () => {
    expect(letterProblems("Hi Jordan,\n\nHere is what I bring: five years of help desk work.\n\nWren Calloway")).toEqual([]);
    expect(letterProblems("Sure-footed with printers, I keep offices running.\nWren")).toEqual([]);
  });
});

describe("a letter that names another saved job's company", () => {
  const ctx = { company: "Globex Inc.", others: ["Acme Corp", "Initech", "Remote Inc"] };
  it("is said before saving: likely written for that job", () => {
    expect(letterProblems("Hi Jordan,\nI'd love to bring my help desk work to Acme.\nWren", ctx)).toEqual(["This letter mentions Acme Corp, not Globex Inc."]);
  });
  it("never when it names this job's company too, or only common words", () => {
    expect(letterProblems("Hi Jordan,\nAcme taught me a lot; Globex is where I want to grow.\nWren", ctx)).toEqual([]);
    expect(letterProblems("Hi Jordan,\nI work remote and keep offices running.\nWren", ctx)).toEqual([]);
    expect(letterProblems("Hi Jordan,\nI keep offices running.\nWren", ctx)).toEqual([]);
    // No company known for this job: nothing to compare.
    expect(letterProblems("Hi Jordan,\nAcme taught me a lot.\nWren", { others: ["Acme Corp"] })).toEqual([]);
  });
  it("whole words only", () => {
    expect(letterProblems("Hi Jordan,\nI built Acmesoft tools.\nWren", ctx)).toEqual([]);
  });
});

describe("which company a letter names, more shapes", () => {
  it("accents never hide a name", () => {
    expect(letterProblems("Hi Jordan,\nI'd love to join Cafe Lumiere Deli.\nWren", { company: "Northwind Labs", others: ["Café Lumière Deli"] })).toEqual([
      "This letter mentions Café Lumière Deli, not Northwind Labs.",
    ]);
  });
  it("this job's first own word is enough to be named", () => {
    expect(letterProblems("Hi Jordan,\nNorthwind's help desk, and Acme before it.\nWren", { company: "Northwind Labs Holdings", others: ["Acme Corp"] })).toEqual([]);
  });
  it("another company only by its whole name, a one-word one only with its capital", () => {
    const ctx = { company: "Northwind Labs", others: ["Target", "Blue Origin"] };
    expect(letterProblems("Hi Jordan,\nI hit every target on time, origin stories aside.\nWren", ctx)).toEqual([]);
    expect(letterProblems("Hi Jordan,\nI want to work at Target.\nWren", ctx)).toEqual(["This letter mentions Target, not Northwind Labs."]);
    expect(letterProblems("Hi Jordan,\nBlue skies and Origin aside.\nWren", ctx)).toEqual([]);
  });
  it("two-letter names in capitals (HP, 3M), as whole words", () => {
    const ctx = { company: "Northwind Labs", others: ["HP Inc.", "3M"] };
    expect(letterProblems("Hi Jordan,\nI fixed HP printers.\nWren", ctx)).toEqual(["This letter mentions HP Inc, not Northwind Labs."]);
    expect(letterProblems("Hi Jordan,\nhp is not a company here; 3m of cable.\nWren", ctx)).toEqual([]);
  });
});

describe("this job's company is named only as a name", () => {
  it("'general' or 'home' in prose don't name General Gadgetry or The Home Harbor Co", () => {
    expect(letterProblems("Hi Jordan,\nIn general I fix Acme printers.\nWren", { company: "General Gadgetry", others: ["Acme Corp"] })).toEqual(["This letter mentions Acme Corp, not General Gadgetry."]);
    expect(letterProblems("Hi Jordan,\nI work from home on Acme tools.\nWren", { company: "The Home Harbor Co", others: ["Acme Corp"] })).toEqual(["This letter mentions Acme Corp, not The Home Harbor Co."]);
    expect(letterProblems("Hi Jordan,\nGeneral Gadgetry, after Acme, is next.\nWren", { company: "General Gadgetry", others: ["Acme Corp"] })).toEqual([]);
  });
});
