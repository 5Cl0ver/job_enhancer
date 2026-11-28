// LinkedIn extraction — the page renders no JSON-LD and randomizes its CSS
// class names, so the <title> tag ("Job Title | Company | LinkedIn") is the only
// stable anchor. These tests lock that in against a synthetic fixture.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Window } from "happy-dom";
import {
  descriptionFrom,
  extractLinkedIn,
  selectedJobId,
  titleFromDocTitle,
} from "../src/extract/linkedin.js";
import { extractJob } from "../src/extract/index.js";
import { extractJobFromPage } from "../panel/src/lib/extractPage.js";

const here = dirname(fileURLToPath(import.meta.url));
function docFrom(fixture) {
  const html = readFileSync(join(here, "fixtures", fixture), "utf8");
  const w = new Window();
  w.document.write(html);
  return w.document;
}

const URL = "https://www.linkedin.com/jobs/view/4200000000/";

describe("titleFromDocTitle", () => {
  it("parses 'Title | Company | LinkedIn' and drops the unread badge", () => {
    expect(titleFromDocTitle("(3) Senior Platform Engineer | Initech, Inc. | LinkedIn")).toEqual({
      title: "Senior Platform Engineer",
      company: "Initech, Inc.",
    });
  });

  it("returns empty for a non-job page so we never save garbage", () => {
    expect(titleFromDocTitle("Feed | LinkedIn")).toEqual({ title: "", company: "" });
    expect(titleFromDocTitle("(12) LinkedIn")).toEqual({ title: "", company: "" });
  });
});

describe("extractLinkedIn — stable against randomized classes", () => {
  it("reads title/company from the <title>, not the hashed classes", () => {
    const job = extractLinkedIn(docFrom("linkedin-jobview.html"), URL);
    expect(job.title).toBe("Senior Platform Engineer");
    expect(job.company).toBe("Initech, Inc.");
    expect(job.location).toBe("Austin, TX");
    expect(job.is_remote).toBe(true);
  });

  it("flows through the extractJob orchestrator for a linkedin host", () => {
    const job = extractJob(docFrom("linkedin-jobview.html"), URL);
    expect(job.title).toBe("Senior Platform Engineer");
    expect(job.company).toBe("Initech, Inc.");
  });

  it("extracts the description from 'About the job', keeping sub-sections", () => {
    const desc = descriptionFrom(docFrom("linkedin-jobview.html"));
    expect(desc).toContain("Employment Type: Full-Time");
    expect(desc).toContain("Requirements"); // survives the sub-heading
    expect(desc).toContain("Kubernetes");
    expect(desc).not.toMatch(/about the job/i); // label stripped
    expect(desc).not.toContain("Set alert for similar jobs"); // sidebar dropped
  });
});

// A search / collections page names the open job only in its details pane:
// the tab title and first <h1> are the results heading (report b3d72ca8).
describe("extractLinkedIn — a search page's selected job", () => {
  const SEARCH = "https://www.linkedin.com/jobs/search/?currentJobId=4200000002&keywords=platform&location=Springfield";

  it("reads the details pane, not the results heading", () => {
    const job = extractJob(docFrom("linkedin-search.html"), SEARCH);
    expect(job.title).toBe("Site Reliability Engineer");
    expect(job.company).toBe("Vellacor Robotics");
    expect(job.location).toBe("Springfield, OR");
    expect(job.description).toContain("robot fleet");
  });

  it("saves the posting's own address, not the search's", () => {
    const job = extractJob(docFrom("linkedin-search.html"), SEARCH);
    expect(job.url).toBe("https://www.linkedin.com/jobs/view/4200000002/");
  });

  it("works on a collections page too", () => {
    const url = "https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4200000002";
    expect(extractJob(docFrom("linkedin-search.html"), url).title).toBe("Site Reliability Engineer");
  });

  it("never saves the results heading when the pane can't be read", () => {
    // The open job (…09) has no pane on the page: nothing, not the heading.
    const url = "https://www.linkedin.com/jobs/search/?currentJobId=4200000009";
    const job = extractJob(docFrom("linkedin-search.html"), url);
    expect(job.title).toBe("");
    expect(job.title).not.toMatch(/jobs in/i);
  });

  it("drops a results heading on a page with no selected job", () => {
    const job = extractJob(docFrom("linkedin-search.html"), "https://www.linkedin.com/jobs/search/?keywords=platform");
    expect(job.title).not.toMatch(/jobs in/i);
  });

  it("finds the selected id only on list pages", () => {
    expect(selectedJobId("https://www.linkedin.com/jobs/search/?currentJobId=4200000002")).toBe("4200000002");
    expect(selectedJobId("https://www.linkedin.com/jobs/view/4200000002/?currentJobId=4200000002")).toBeNull();
    expect(selectedJobId("https://www.linkedin.com/jobs/search/?currentJobId=abc")).toBeNull();
  });
});

// The side panel's inline fallback (injected when no content script answers)
// mirrors the same rule.
describe("extractJobFromPage — a LinkedIn search page", () => {
  function onPage(url, fn) {
    const w = new Window({ url });
    w.document.write(readFileSync(join(here, "fixtures", "linkedin-search.html"), "utf8"));
    const keep = { document: globalThis.document, location: globalThis.location, window: globalThis.window };
    Object.assign(globalThis, { document: w.document, location: w.location, window: w });
    try {
      return fn();
    } finally {
      Object.assign(globalThis, keep);
    }
  }

  it("reads the details pane and the posting's own address", () => {
    const job = onPage("https://www.linkedin.com/jobs/search/?currentJobId=4200000002", extractJobFromPage);
    expect(job.title).toBe("Site Reliability Engineer");
    expect(job.company).toBe("Vellacor Robotics");
    expect(job.url).toBe("https://www.linkedin.com/jobs/view/4200000002/");
  });

  it("leaves the title empty rather than the results heading", () => {
    const job = onPage("https://www.linkedin.com/jobs/search/?currentJobId=4200000009", extractJobFromPage);
    expect(job.title).toBe("");
    const none = onPage("https://www.linkedin.com/jobs/search/?keywords=platform", extractJobFromPage);
    expect(none.title).not.toMatch(/jobs in/i);
  });
});
