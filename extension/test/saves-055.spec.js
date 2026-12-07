// @vitest-environment happy-dom
// Spec 055 row 3: Remote / Hybrid / On-site kept when a job is saved. Every
// job page we have a saved copy of, field by field: Job Catcher's reader and
// the panel's save code must send what backend/tests/fixtures/job_saves_055.json
// says (the backend test then checks the app keeps it). Row 5: limits said in
// plain words, an inner frame never named "nullblank".
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractJob } from "../src/extract/index.js";
import { labeledWorkplace, workplaceWord } from "../src/extract/workplace.js";
import { draftFrom, payloadFrom, workplaceSays, workplaceShown } from "../panel/src/lib/saveJob.ts";
import { friendlyApiError, limitMessage } from "../src/errors.js";
import { bareUrl } from "../src/autofill/recording.js";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const contract = JSON.parse(readFileSync(join(repo, "backend", "tests", "fixtures", "job_saves_055.json"), "utf8"));

describe("every saved job page: what Job Catcher sends, field by field", () => {
  it("covers the sites we have pages for", () => {
    expect(contract.saves.map((s) => s.site)).toEqual([
      "Google Careers",
      "ADP Workforce Now",
      "iCIMS",
      "LinkedIn (job data)",
      "LinkedIn (job page)",
      "Lever",
      "Greenhouse",
      "Indeed",
    ]);
  });

  for (const save of contract.saves) {
    it(`${save.site}: title, company, place, pay, workplace and description`, () => {
      const job = extractJob(parse(readFileSync(join(repo, save.page), "utf8")), save.url);
      // What the person types (ADP never names the employer) goes in the form first.
      const sent = payloadFrom({ ...draftFrom(job, save.url), ...(save.typed || {}) });
      const { description, ...fields } = save.sent;
      expect({ ...sent, description: undefined }).toEqual({ ...fields, description: undefined });
      if (description === null) expect(sent.description).toBeNull();
      else expect(sent.description.startsWith(description), `${save.site} description starts:\n${sent.description.slice(0, 160)}`).toBe(true);
    });
  }
});

describe("the page's own workplace field", () => {
  const page = (body) => parse(`<!doctype html><body>${body}</body>`);

  it("a labeled field in the job's header: 'Work Pattern: Hybrid', a <dt>/<dd> pair, a bold label and a dash", () => {
    expect(labeledWorkplace(page(`<h1>Data Analyst</h1><ul><li><div><span class="sr-only">Work Pattern:</span>Hybrid<span aria-hidden="true"> - </span></div></li></ul>`))).toBe("hybrid");
    expect(labeledWorkplace(page(`<h1>Data Analyst</h1><dl><div><dt>Location Type</dt><dd><span> Onsite</span></dd></div></dl>`))).toBe("onsite");
    expect(labeledWorkplace(page(`<h1>Help Desk</h1><p><b>Work Arrangement</b> - Onsite</p>`))).toBe("onsite");
    expect(labeledWorkplace(page(`<h1>Help Desk</h1><p><strong>Workplace type:</strong> Remote</p>`))).toBe("remote");
  });

  it("the first one after the job's heading: other jobs' cards above it never count", () => {
    const doc = page(`<aside><span>Work Pattern:</span>Remote</aside><h1>Data Analyst</h1><div><span>Work Pattern:</span>Hybrid</div><li><span>Work Pattern:</span>On-site</li>`);
    expect(labeledWorkplace(doc)).toBe("hybrid");
  });

  it("a page with no job heading is never read as a whole (a list's cards carry their own jobs' labels)", () => {
    expect(labeledWorkplace(page(`<ul><li><span>Work Pattern:</span>Hybrid</li><li><span>Work Pattern:</span>Remote</li></ul>`))).toBe("");
  });

  it("'Engineer (Remote)' with an On-site pill: the pill is sent (the app lets the page's field win)", () => {
    const html = readFileSync(join(here, "fixtures", "linkedin-jobview.html"), "utf8");
    const doc = parse(html.replace('<span class="_pill">Remote</span>', '<span class="_pill">On-site</span>'));
    const job = extractJob(doc, "https://www.linkedin.com/jobs/view/3900000001/");
    expect([job.workplace, job.is_remote]).toEqual(["onsite", false]);
    expect(payloadFrom(draftFrom({ ...job, title: "Engineer (Remote)" }, job.url))).toMatchObject({ workplace: "onsite", is_remote: false });
  });

  it("a label with no workplace after it, or a passing word, is nothing", () => {
    expect(labeledWorkplace(page(`<h1>Analyst</h1><p><b>Work Location:</b> Fernwick, QX</p>`))).toBe("");
    expect(labeledWorkplace(page(`<h1>Analyst</h1><p>Our teams are hybrid and remote friendly.</p>`))).toBe("");
    expect(workplaceWord("Onsite 5 days a week")).toBe("onsite");
    expect(workplaceWord("OnSite")).toBe("onsite");
    expect(workplaceWord("Fully remote")).toBe("remote");
    expect(workplaceWord("Fernwick")).toBe("");
  });

  it("LinkedIn's Hybrid or On-site pill is kept as it is, not only a Remote one", () => {
    const html = readFileSync(join(here, "fixtures", "linkedin-jobview.html"), "utf8");
    const url = "https://www.linkedin.com/jobs/view/3900000001/";
    const hybrid = extractJob(parse(html.replace('<span class="_pill">Remote</span>', '<span class="_pill">Hybrid</span>')), url);
    expect([hybrid.workplace, hybrid.is_remote]).toEqual(["hybrid", false]);
    const onsite = extractJob(parse(html.replace('<span class="_pill">Remote</span>', '<span class="_pill">On-site</span>')), url);
    expect([onsite.workplace, onsite.is_remote]).toEqual(["onsite", false]);
  });
});

describe("the panel's form", () => {
  it("a page's remote flag shows Remote but is never sent as the page's field", () => {
    const draft = draftFrom({ title: "Analyst", company: "Quillon", is_remote: true }, "https://jobs.example.com/1");
    expect(workplaceShown(draft)).toBe("remote");
    expect(payloadFrom(draft)).toMatchObject({ is_remote: true, workplace: null });
  });

  it("a choice made in the form is sent", () => {
    const draft = draftFrom({ title: "Analyst", company: "Quillon", is_remote: true }, "https://jobs.example.com/1");
    expect(payloadFrom({ ...draft, workplace: "hybrid", is_remote: false })).toMatchObject({ is_remote: false, workplace: "hybrid" });
  });

  it("the saved card says what was saved, in words", () => {
    expect([workplaceSays("onsite"), workplaceSays("hybrid"), workplaceSays("remote")]).toEqual(["On-site", "Hybrid", "Remote"]);
    expect([workplaceSays("unknown"), workplaceSays(null)]).toEqual(["", ""]);
  });
});

describe("row 5: Save this page for testing", () => {
  it("over the hour's limit: the server's words and when, in the person's own clock", () => {
    const body = JSON.stringify({ detail: "You've sent a lot of pages this hour.", retry_at: "2026-12-07T00:30:00Z" });
    expect(limitMessage(body, { locale: "en-US", timeZone: "America/Los_Angeles" })).toBe("You've sent a lot of pages this hour. Try again at 4:30 PM.");
  });

  it("a bare limiter answer is never shown as it came", () => {
    const raw = JSON.stringify({ error: "Rate limit exceeded: 10 per 1 hour" });
    expect(friendlyApiError(429, raw)).toBe("Too many tries for now. Wait a minute, then try again.");
    expect(friendlyApiError(429, "")).toBe("Too many tries for now. Wait a minute, then try again.");
    expect(friendlyApiError(429, JSON.stringify({ detail: "You've saved a lot of pages. Thanks! That's enough for now." }))).toBe(
      "You've saved a lot of pages. Thanks! That's enough for now.",
    );
  });

  it("an inner frame with no address of its own has none, never 'nullblank'", () => {
    expect(bareUrl("about:blank")).toBe("");
    expect(bareUrl("about:srcdoc")).toBe("");
    expect(bareUrl("https://jobs.example.com/apply?id=1#top")).toBe("https://jobs.example.com/apply");
  });
});
