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
  viewLink,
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
      location: "",
    });
  });

  it("reads 'Title · Company · Place' tab titles, the place only when it is one (spec 052)", () => {
    expect(titleFromDocTitle("Welder · Quillworks · Fernwick, QX | LinkedIn")).toEqual({
      title: "Welder",
      company: "Quillworks",
      location: "Fernwick, QX",
    });
    expect(titleFromDocTitle("Welder | Quillworks | 2 days ago | LinkedIn").location).toBe("");
  });

  it("returns empty for a non-job page so we never save garbage", () => {
    expect(titleFromDocTitle("Feed | LinkedIn")).toEqual({ title: "", company: "", location: "" });
    expect(titleFromDocTitle("(12) LinkedIn")).toEqual({ title: "", company: "", location: "" });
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
  const SEARCH = "https://www.linkedin.com/jobs/search/?currentJobId=4200000002&keywords=platform&location=Fernwick";

  it("reads the details pane, not the results heading", () => {
    const job = extractJob(docFrom("linkedin-search.html"), SEARCH);
    expect(job.title).toBe("Site Reliability Engineer");
    expect(job.company).toBe("Vellacor Robotics");
    expect(job.location).toBe("Fernwick, QX");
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

  it("a title link outside any heading (as on LinkedIn's signed-out pane) still counts", () => {
    const doc = docFrom("linkedin-search.html");
    const h1 = doc.querySelector("._t24");
    h1.replaceWith(...h1.childNodes);
    expect(extractJob(doc, SEARCH).title).toBe("Site Reliability Engineer");
  });

  it("the pane shows another job: nothing of it is read under this job's address", () => {
    // The open job is …01 (its card is in the list); the pane still shows …02.
    const url = "https://www.linkedin.com/jobs/search/?currentJobId=4200000001";
    const job = extractJob(docFrom("linkedin-search.html"), url);
    expect(job).toMatchObject({ title: "", company: "", location: "", description: "" });
    expect(job.url).toBe("https://www.linkedin.com/jobs/view/4200000001/");
  });

  it("never saves the results heading when the pane can't be read", () => {
    const url = "https://www.linkedin.com/jobs/search/?currentJobId=4200000009";
    const job = extractJob(docFrom("linkedin-search.html"), url);
    expect(job.title).toBe("");
    expect(job.description).toBe("");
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

  it("a job's link: plain or with a title slug, never a longer id", () => {
    const re = viewLink("4200000002");
    expect(re.test("/jobs/view/4200000002/")).toBe(true);
    expect(re.test("https://www.linkedin.com/jobs/view/site-reliability-engineer-at-vellacor-robotics-4200000002?trk=x")).toBe(true);
    expect(re.test("/jobs/view/42000000021/")).toBe(false);
    expect(re.test("/jobs/view/14200000002/")).toBe(false);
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
    expect(job.location).toBe("Fernwick, QX");
    expect(job.description).toContain("robot fleet");
    expect(job.url).toBe("https://www.linkedin.com/jobs/view/4200000002/");
  });

  it("the pane shows another job: no title, place or description from it", () => {
    const job = onPage("https://www.linkedin.com/jobs/search/?currentJobId=4200000001", extractJobFromPage);
    expect(job.title).toBe("");
    expect(job.location).toBe("");
    expect(job.description).toBe("");
    const none = onPage("https://www.linkedin.com/jobs/search/?currentJobId=4200000009", extractJobFromPage);
    expect(none.title).toBe("");
    expect(none.description).toBe("");
    const nothing = onPage("https://www.linkedin.com/jobs/search/?keywords=platform", extractJobFromPage);
    expect(nothing.title).not.toMatch(/jobs in/i);
  });
});

// The open job's place is read piece by piece from its top card, never from
// its title ("Software Engineer, ML Platform", "Manager, IT"), never run into
// it, and however deeply LinkedIn wraps the pane (review of spec 041).
describe("a search page's open job: its place and pane, whatever the markup", () => {
  const SEARCH = "https://www.linkedin.com/jobs/search/?currentJobId=4200000002";
  const titled = (title) => {
    const doc = docFrom("linkedin-search.html");
    doc.querySelector("._t24 a").textContent = title;
    return doc;
  };
  function inline(doc, url) {
    const w = new Window({ url });
    w.document.write(doc.documentElement.outerHTML);
    const keep = { document: globalThis.document, location: globalThis.location, window: globalThis.window };
    Object.assign(globalThis, { document: w.document, location: w.location, window: w });
    try {
      return extractJobFromPage();
    } finally {
      Object.assign(globalThis, keep);
    }
  }

  for (const title of ["Software Engineer, ML Platform", "Manager, IT", "Director, QA"]) {
    it(`a title like "${title}" is never the place`, () => {
      const doc = titled(title);
      expect(extractJob(doc, SEARCH)).toMatchObject({ title, location: "Fernwick, QX" });
      expect(inline(doc, SEARCH)).toMatchObject({ title, location: "Fernwick, QX" });
    });
  }

  it("a box around the title and the place: the place alone, not 'WelderFernwick, QX'", () => {
    const doc = titled("Welder");
    const h1 = doc.querySelector("._t24");
    const meta = doc.querySelector("._meta");
    const wrap = doc.createElement("div");
    h1.replaceWith(wrap);
    wrap.append(h1, meta);
    expect(extractJob(doc, SEARCH).location).toBe("Fernwick, QX");
    expect(inline(doc, SEARCH).location).toBe("Fernwick, QX");
  });

  it("a pane wrapped 14 deep still gives company, place and description", () => {
    const doc = docFrom("linkedin-search.html");
    let link = doc.querySelector("._t24 a");
    for (let i = 0; i < 14; i++) {
      const span = doc.createElement("span");
      link.replaceWith(span);
      span.append(link);
    }
    const details = doc.querySelector("._details");
    for (let i = 0; i < 14; i++) {
      const div = doc.createElement("div");
      while (details.firstChild) div.append(details.firstChild);
      details.append(div);
    }
    for (const job of [extractJob(doc, SEARCH), inline(doc, SEARCH)]) {
      expect(job.company).toBe("Vellacor Robotics");
      expect(job.location).toBe("Fernwick, QX");
      expect(job.description).toContain("robot fleet");
    }
  });

  it("another job's 'Remote' card never makes the open job remote", () => {
    const doc = docFrom("linkedin-search.html");
    expect(extractJob(doc, SEARCH).is_remote).toBe(false);
    expect(inline(doc, SEARCH).is_remote).toBe(false);
  });
});

// A job's own page (spec 052, three reports): the title's last words were run
// into the place ("Support Services Fernwick, QX") because the whole top
// card's text was searched. The place is now read piece by piece.
describe("a job's own page: the place alone, never the title's tail", () => {
  const VIEW = "https://www.linkedin.com/jobs/view/4200000099/";
  function page(top) {
    const w = new Window({ url: VIEW });
    w.document.write(`<title>Desktop Specialist I - IT Support Services | Quillworks Clinic | LinkedIn</title>
      <main><div class="_top">${top}</div>
      <section><div><h2>About the job</h2></div><p>Fix laptops. Visit Fernwick, QX clinics.</p></section>
      <section><h2>Similar jobs</h2><p>Help Desk, Tarnfield, QX</p></section></main>`);
    return w.document;
  }
  const org = '<a href="https://www.linkedin.com/company/quillworks/">Quillworks Clinic</a>';

  it("title, company and place side by side", () => {
    const doc = page(`${org}<p class="_x"> Desktop Specialist I - IT Support Services </p><div><span>Fernwick, QX</span><span> · 3 days ago</span></div>`);
    expect(extractJob(doc, VIEW)).toMatchObject({ title: "Desktop Specialist I - IT Support Services", location: "Fernwick, QX" });
  });

  it("one line 'Title · Company · Place'", () => {
    const doc = page(`${org}<span>Desktop Specialist I - IT Support Services · Quillworks Clinic · Fernwick, QX (Hybrid) · 1 week ago</span>`);
    expect(extractJob(doc, VIEW).location).toBe("Fernwick, QX");
  });

  for (const title of ["Manager, IT", "Engineer, ML Platform", "Sr. Associate"]) {
    it(`a title like "${title}" next to the place is never read into it`, () => {
      const doc = page(`${org}<p>${title}</p> <span>Fernwick, QX · 2 days ago</span>`);
      doc.querySelector("title").textContent = `${title} | Quillworks Clinic | LinkedIn`;
      expect(extractJob(doc, VIEW).location).toBe("Fernwick, QX");
    });
  }

  it("a place written in full, and none at all", () => {
    const full = page(`${org}<span>Fernwick, Quexo, United States (Remote)</span>`);
    expect(extractJob(full, VIEW).location).toBe("Fernwick, Quexo, United States");
    const metro = page(`${org}<span>Greater Fernwick Area · Reposted 1 day ago</span>`);
    expect(extractJob(metro, VIEW).location).toBe("Greater Fernwick Area");
    // Never from the description or the sidebar.
    const none = page(`${org}<span>3 days ago</span>`);
    expect(extractJob(none, VIEW).location).toBe("");
  });
});
