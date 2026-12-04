// @vitest-environment happy-dom
// Spec 053 (E): job details read from REAL saved pages (test/real/, structure
// real, names replaced), plus LinkedIn's workplace pill.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractJob } from "../src/extract/index.js";
import { addressText } from "../src/extract/jsonld-map.js";
import { extractLinkedIn } from "../src/extract/linkedin.js";

const here = dirname(fileURLToPath(import.meta.url));
const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const real = (name) => parse(readFileSync(join(here, "real", name), "utf8"));

describe("a posting open in several cities names them all", () => {
  it("Jobvite (real page): both of its places, not only the first", () => {
    const job = extractJob(real("jobvite-e-1.html"), "https://jobs.jobvite.com/corvane/job/o0x8AfwZ");
    expect(job.title).toBe("Senior Technical Support Engineer - Stillwell");
    expect(job.location).toBe("American Fork, Utah, United States; Raleigh, North Carolina, United States");
  });

  it("one place stays one place; the same place twice is named once", () => {
    const at = (city) => ({ address: { addressLocality: city, addressRegion: "QX" } });
    expect(addressText(at("Fernwick"))).toBe("Fernwick, QX");
    expect(addressText([at("Fernwick"), at("Fernwick"), at("Dunmore")])).toBe("Fernwick, QX; Dunmore, QX");
  });

  it("never longer than the app keeps (255)", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ address: { addressLocality: `Town ${i}`, addressRegion: "QX" } }));
    const text = addressText(many);
    expect(text.length).toBeLessThanOrEqual(255);
    expect(text.endsWith("QX")).toBe(true);
  });
});

// LinkedIn's signed-in job page can't be saved here (it needs a sign-in).
// The scrubbed signed-in pages in test/bank/pages (linkedin-3: an "On-site"
// pill button in the top card; linkedin-4: no pill, "This role is remote"
// in the text) keep the real structure, and the bank scores both. The fix
// reads only text pieces that are exactly a workplace word, in the top card
// around the company link (the same markup-free walk placeNear uses), and
// drops the old whole-page scan. Invented markup below for the edge cases.
describe("LinkedIn: the top card's workplace pill, never the whole page", () => {
  const page = (pill) =>
    parse(`<title>Field Technician | Quillon | LinkedIn</title>
      <aside><button>Remote</button><a>Remote jobs near you</a></aside>
      <main><div class="_x1"><h1>Field Technician</h1>
        <div><a href="https://www.linkedin.com/company/quillon/">Quillon</a>
        <span>Fernwick, QX · 2 days ago</span></div>
        ${pill ? `<span>${pill}</span>` : ""}<span>Full-time</span></div>
      <section><h2>About the job</h2><p>Install equipment at customer sites. Remote support tools are a plus.</p></section></main>`);

  it("On-site is not Remote, whatever the page's filters say", () => {
    expect(extractLinkedIn(page("On-site"), "https://www.linkedin.com/jobs/view/1/").is_remote).toBe(false);
  });

  it("Hybrid is not Remote", () => {
    expect(extractLinkedIn(page("Hybrid"), "https://www.linkedin.com/jobs/view/1/").is_remote).toBe(false);
  });

  it("Remote is Remote", () => {
    expect(extractLinkedIn(page("Remote"), "https://www.linkedin.com/jobs/view/1/").is_remote).toBe(true);
  });

  it("no pill: only the title and place decide", () => {
    expect(extractLinkedIn(page(""), "https://www.linkedin.com/jobs/view/1/").is_remote).toBe(false);
  });
});
