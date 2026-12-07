// "Report a problem" is about the page the person picks (spec 054 D4): the
// pages seen lately, newest first, as their site and path only.
import { describe, expect, it } from "vitest";
import { RECENT_PAGES_MAX, addRecentPage, isRecentPlace, pageChoiceLabel } from "../src/background/recentPages.js";
import { ownerReport, placeOf, userReport } from "../src/background/bugReports.js";

describe("pages seen lately", () => {
  it("keeps the newest first, once each, and only so many", () => {
    let list = [];
    list = addRecentPage(list, { place: "jobs.example.com/apply/1", title: "Apply · Orbitly" });
    list = addRecentPage(list, { place: "careers.example.org/job/7", title: "Desk Tech" });
    list = addRecentPage(list, { place: "jobs.example.com/apply/1", title: "Apply · Orbitly (step 2)" });
    expect(list).toEqual([
      { place: "jobs.example.com/apply/1", title: "Apply · Orbitly (step 2)" },
      { place: "careers.example.org/job/7", title: "Desk Tech" },
    ]);
    for (let i = 0; i < 20; i++) list = addRecentPage(list, { place: `site${i}.example.com/`, title: "" });
    expect(list).toHaveLength(RECENT_PAGES_MAX);
    expect(list[0].place).toBe("site19.example.com/");
  });

  it("skips pages with no place (chrome://, the panel) and bad lists", () => {
    expect(addRecentPage(null, { place: "", title: "Extensions" })).toEqual([]);
    expect(addRecentPage([{ place: "" }, null], { place: "a.example.com/" })).toEqual([{ place: "a.example.com/", title: "" }]);
  });

  it("knows which places were seen", () => {
    const list = addRecentPage([], { place: "careers.example.org/job/7" });
    expect(isRecentPlace(list, "careers.example.org/job/7")).toBe(true);
    expect(isRecentPlace(list, "other.example.org/")).toBe(false);
    expect(isRecentPlace(list, "")).toBe(false);
  });
});

describe("a report about a page picked from the list", () => {
  const url = "https://career5.example.eu/portalcareer?company=X&token=abc";
  it("names the picked page, not the one showing", () => {
    const picked = "jobs.example.com/apply/1";
    expect(ownerReport({ what: "Box empty", url, version: "0.60.0", place: picked }).place).toBe(picked);
    expect(userReport({ what: "Box empty", url, version: "0.60.0", place: picked }).place).toBe(picked);
  });

  it("names the page showing when nothing else was picked", () => {
    expect(userReport({ what: "Box empty", url, version: "0.60.0" }).place).toBe(placeOf(url));
    expect(ownerReport({ what: "Box empty", url, version: "0.60.0", place: "" }).place).toBe("career5.example.eu/portalcareer");
  });
});

describe("a page's choice in the list (spec 056 D3)", () => {
  it("says its path beside its title, so one-title pages can be told apart", () => {
    expect(pageChoiceLabel({ place: "tracker.example.com/me/profile", title: "Example Tracker" })).toBe("Example Tracker (/me/profile)");
    expect(pageChoiceLabel({ place: "tracker.example.com/jobs", title: "Example Tracker" })).toBe("Example Tracker (/jobs)");
  });

  it("names a site's home page by its site, and a page with no title by its place", () => {
    expect(pageChoiceLabel({ place: "careers.example.org/", title: "Careers" })).toBe("Careers (careers.example.org/)");
    expect(pageChoiceLabel({ place: "careers.example.org/job/7", title: "" })).toBe("careers.example.org/job/7");
  });
});
