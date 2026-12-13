import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: {} }) }));

import { ME_PAGES, SIDEBAR, areaFor, isTopLevel, pageFor, subPageTitle } from "@/components/layout/nav";
import { sectionForPath } from "@/lib/bugs";
import { findsLine } from "@/lib/checkIn";
import {
  FIND,
  boardsLink,
  botFromSearchLink,
  draftFromSearch,
  newFindPath,
  searchSentence,
} from "@/lib/find";

describe("old addresses land on the right Find view (FR-008)", () => {
  it.each([
    ["/search", "", "/find"],
    ["/search/", "", "/find"],
    ["/search", "?q=help+desk&location=Springfield%2C+IL", "/find/boards?q=help+desk&location=Springfield%2C+IL"],
    ["/search", "?q=analyst&remote_only=true&page=2", "/find/boards?q=analyst&remote_only=true&page=2"],
    ["/search", "?tab=scout", "/find/claude"],
    ["/search", "?tab=scout&view=start", "/find/claude"],
    ["/search", "?tab=scout&view=results&run=r1&status=new&type=t1", "/find/results?run=r1&status=new&type=t1"],
    ["/search", "?tab=scout&view=results", "/find/results"],
    ["/search", "?tab=scout&view=history&run=r1", "/find/history?run=r1"],
    ["/search", "?tab=scout&view=types", "/me/resumes/skills#types"],
    ["/search", "?tab=scout&view=instructions", "/find/claude?view=rules"],
    ["/bots", "", "/find/bots"],
    ["/bots/", "", "/find/bots"],
    ["/matches", "", "/find/results?from=saved"],
  ])("%s%s → %s", (path, search, to) => {
    expect(newFindPath(path, search)).toBe(to);
  });

  it("leaves any other address alone", () => {
    expect(newFindPath("/jobs", "?view=board")).toBe("/jobs?view=board");
  });
});

describe("Find's links", () => {
  it("a board search, pre-filled", () => {
    expect(boardsLink("help desk", "Springfield, IL")).toBe(
      "/find/boards?q=help+desk&location=Springfield%2C+IL",
    );
    expect(boardsLink("nurse")).toBe("/find/boards?q=nurse");
  });

  it("a saved search becomes a bot with its title and place", () => {
    expect(botFromSearchLink({ id: "s 1" })).toBe("/bots/new?search=s%201");
    expect(
      draftFromSearch({ name: " Analyst ", q: " data analyst ", location: "Springfield, IL", remote_only: true }),
    ).toEqual({
      name: "Analyst",
      titles: ["data analyst"],
      place: { text: "Springfield, IL" },
      remote: "only",
    });
    expect(draftFromSearch({ name: "x", q: "", location: null, remote_only: false })).toEqual({
      name: "x",
      titles: [],
      place: null,
      remote: "any",
    });
  });

  it("says a saved search plainly", () => {
    expect(searchSentence({ q: "help desk", location: "Maplecrest, TX", remote_only: true })).toBe(
      "“help desk” · Maplecrest, TX · remote only",
    );
    expect(searchSentence({ q: "nurse", location: null, remote_only: false })).toBe("“nurse”");
  });
});

describe("navigation (contracts/navigation.md)", () => {
  it("the sidebar is Today · My Jobs · Find · Inbox · Me, plus Admin (spec 061)", () => {
    expect(SIDEBAR.map((i) => i.label)).toEqual(["Today", "My Jobs", "Find", "Inbox", "Me", "Admin"]);
    expect(SIDEBAR.find((i) => i.label === "Admin")?.adminOnly).toBe(true);
  });

  it("lights the right area on inner pages", () => {
    expect(areaFor("/jobs")).toBe("/jobs");
    expect(areaFor("/jobs/123")).toBe("/jobs");
    expect(areaFor("/find/results")).toBe(FIND.home);
    expect(areaFor("/find/bots")).toBe(FIND.home);
    expect(areaFor("/bots/new")).toBe(FIND.home);
    expect(areaFor("/bots/runs/r1")).toBe(FIND.home);
    expect(areaFor("/email-updates")).toBe("/email-updates");
    for (const page of ME_PAGES) expect(areaFor(page.to)).toBe("/me");
    expect(areaFor("/me")).toBe("/me");
    expect(areaFor("/admin/bugs")).toBe("/admin");
  });

  it("page titles are the nav labels; Find's views are top level", () => {
    expect(pageFor("/find/history")?.label).toBe("Find");
    expect(pageFor("/me/resumes")?.label).toBe("Résumés");
    expect(pageFor("/me/resumes/skills")?.label).toBe("Pieces, types & skills");
    expect(isTopLevel("/find/boards")).toBe(true);
    expect(isTopLevel("/jobs/1")).toBe(false);
    expect(subPageTitle("/bots/b1/edit")).toBe("Edit bot");
    expect(subPageTitle("/bots/runs/r1")).toBe("Bot run");
  });

  it("bug reports from Find guess the right section", () => {
    expect(sectionForPath("/find")).toBe("scout");
    expect(sectionForPath("/find/claude")).toBe("scout");
    expect(sectionForPath("/bots/new")).toBe("scout");
    expect(sectionForPath("/find/boards")).toBe("app");
  });
});

describe("Today's line", () => {
  // Spec 050: one count, worded like Needs you and the Results list it opens.
  it("counts the found jobs to look at", () => {
    expect(findsLine({ to_review: 14 })).toBe("14 found jobs to look at");
    expect(findsLine({ to_review: 1 })).toBe("1 found job to look at");
    expect(findsLine({ to_review: 0 })).toBeNull();
    expect(findsLine(undefined)).toBeNull();
  });
});
