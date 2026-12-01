// Site checks on saved check pages (spec 046 C, US4 / FR-012): every check is
// seen within the page it shows on, and a job page is never called a check.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { detectCheck } from "../../src/bot/checks.js";
import { CHECK_PAGES, NOT_CHECKS } from "./pages/checks.js";

const here = dirname(fileURLToPath(import.meta.url));
function docFrom(html) {
  // Saved pages only: no script, frame or style is ever fetched.
  const w = new Window({
    settings: { disableJavaScriptFileLoading: true, disableJavaScriptEvaluation: true, disableIframePageLoading: true, disableCSSFileLoading: true, handleDisabledFileLoadingAsSuccess: true },
  });
  w.document.write(html);
  return w.document;
}

describe("detectCheck", () => {
  for (const [name, page] of Object.entries(CHECK_PAGES)) {
    it(`sees the ${name} page as a ${page.kind} check`, () => {
      expect(detectCheck(docFrom(page.html), page.url)?.kind).toBe(page.kind);
    });
  }

  for (const [name, page] of Object.entries(NOT_CHECKS)) {
    it(`leaves ${name} alone`, () => {
      expect(detectCheck(docFrom(page.html), page.url)).toBeNull();
    });
  }

  it("never calls a saved board page a check", () => {
    const pages = [
      ["pages/indeed-results.html", "https://www.indeed.com/jobs?q=help+desk"],
      ["pages/linkedin-results.html", "https://www.linkedin.com/jobs/search/?keywords=platform"],
      ["pages/ziprecruiter-results.html", "https://www.ziprecruiter.com/jobs-search?search=help+desk"],
      ["../fixtures/ziprecruiter-serp.html", "https://www.ziprecruiter.com/Jobs/IT/-in-Beaverton,OR"],
      ["../fixtures/linkedin-jobview.html", "https://www.linkedin.com/jobs/view/4200000002/"],
      ["../fixtures/indeed-jsonld.html", "https://www.indeed.com/viewjob?jk=abc"],
    ];
    for (const [file, url] of pages) {
      expect(detectCheck(docFrom(readFileSync(join(here, file), "utf8")), url), file).toBeNull();
    }
  });

  it("a sign-in address is a wall even before the page draws", () => {
    expect(detectCheck(docFrom("<html><body></body></html>"), "https://www.linkedin.com/checkpoint/challenge/x")?.kind).toBe("sign_in");
    expect(detectCheck(docFrom("<html><body></body></html>"), "https://secure.indeed.com/auth?continue=x")?.kind).toBe("sign_in");
  });
});
