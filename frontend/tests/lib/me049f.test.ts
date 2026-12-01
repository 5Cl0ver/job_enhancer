// Spec 049 F: where old addresses go, the follow-up line, the Apply chooser's
// ways and the follow-up days box — the pure rules.
import { describe, expect, it } from "vitest";
import { ME, ME_SECTIONS, newMePath } from "@/lib/me";
import { followUpLine } from "@/lib/checkIn";
import { applyWays } from "@/components/apply/ApplyChooser";
import { parseFollowUpDays } from "@/components/settings/AccountCards";
import { ME_PAGES, areaFor, isTopLevel, pageFor, subPageTitle, upFor } from "@/components/layout/nav";

describe("old addresses land in the right part of Me (FR-008)", () => {
  it("each Settings part", () => {
    expect(newMePath("/settings")).toBe(ME.account);
    expect(newMePath("/settings", "", "#appearance")).toBe(ME.account);
    expect(newMePath("/settings", "", "#resumes")).toBe(ME.resumes);
    expect(newMePath("/settings", "", "#cover-letters")).toBe(ME.letters);
    expect(newMePath("/settings", "", "#profile")).toBe(ME.profile);
    expect(newMePath("/settings", "", "#claude")).toBe(ME.ai);
    expect(newMePath("/settings", "", "#email")).toBe(ME.email);
    expect(newMePath("/settings", "", "#export")).toBe(`${ME.account}#export`);
    expect(newMePath("/settings", "", "#report")).toBe(`${ME.account}#report`);
    expect(newMePath("/settings", "", "#delete")).toBe(`${ME.account}#delete`);
    expect(newMePath("/settings/", "", "#nothing-like-it")).toBe(ME.account);
  });

  it("Autofill memory keeps its search and part; Job Catcher keeps #update", () => {
    expect(newMePath("/autofill", "?q=phone", "#answers")).toBe("/me/profile?q=phone#answers");
    expect(newMePath("/autofill")).toBe("/me/profile");
    expect(newMePath("/job-catcher", "", "#update")).toBe("/me/job-catcher#update");
  });

  it("anything else is left alone", () => {
    expect(newMePath("/jobs", "?folder=a", "")).toBe("/jobs?folder=a");
  });

  it("Me's list: seven parts, each with a page in the nav", () => {
    expect(ME_SECTIONS.map((s) => s.name)).toEqual([
      "Profile & answers",
      "Résumés, types & skills",
      "Cover letters & stories",
      "My AI",
      "Email connection",
      "Job Catcher",
      "Account",
    ]);
    for (const s of ME_SECTIONS) {
      expect(pageFor(s.to)?.label).toBe(s.name);
      expect(areaFor(s.to)).toBe("/me");
      expect(isTopLevel(s.to)).toBe(false);
      expect(subPageTitle(s.to)).toBe(s.name);
      expect(upFor(s.to)).toBe("/me");
    }
    for (const p of ME_PAGES) expect(p.up).toBeTruthy();
  });
});

describe("the job page's follow-up line", () => {
  const DAY = 86_400_000;
  const now = Date.parse("2026-12-10T12:00:00Z");
  const at = (daysAgo: number) => new Date(now - daysAgo * DAY).toISOString();

  it("counts down after you apply, using your follow-up days", () => {
    expect(followUpLine({ applied_at: at(2), last_stage_change: at(2) }, "Applied", 7, now)).toBe(
      "Follow up in 5 days if there's no news",
    );
    expect(followUpLine({ applied_at: at(6), last_stage_change: at(6) }, "Applied", 7, now)).toBe(
      "Follow up in 1 day if there's no news",
    );
    expect(followUpLine({ applied_at: null, last_stage_change: at(9) }, "Applied", 7, now)).toBe(
      "Follow up now (9 days, no news)",
    );
    expect(followUpLine({ applied_at: at(3), last_stage_change: at(3) }, "Applied", 3, now)).toBe(
      "Follow up now (3 days, no news)",
    );
  });

  it("nothing before applying, in an interview, or once it's over", () => {
    expect(followUpLine({ applied_at: null, last_stage_change: at(9) }, "Interested", 7, now)).toBeNull();
    expect(followUpLine({ applied_at: at(9), last_stage_change: at(9) }, "Interview", 7, now)).toBeNull();
    expect(followUpLine({ applied_at: at(9), last_stage_change: at(9) }, "Rejected", 7, now)).toBeNull();
    expect(followUpLine({ applied_at: at(9), last_stage_change: at(9) }, "Offer", 7, now)).toBeNull();
  });
});

describe("the Apply chooser's ways", () => {
  it("a saved job: Apply for me, then the posting; my AI only when one is connected", () => {
    expect(applyWays({ saved: true, hasPosting: true, aiConnected: false })).toEqual(["forMe", "posting"]);
    expect(applyWays({ saved: true, hasPosting: true, aiConnected: true })).toEqual(["forMe", "posting", "myAi"]);
  });

  it("a job not saved yet: only the posting", () => {
    expect(applyWays({ saved: false, hasPosting: true, aiConnected: true })).toEqual(["posting"]);
  });

  it("no posting to apply on: nothing", () => {
    expect(applyWays({ saved: true, hasPosting: false, aiConnected: true })).toEqual([]);
  });
});

describe("follow-up days box", () => {
  it("takes a whole number from 1 to 90", () => {
    expect(parseFollowUpDays("7")).toBe(7);
    expect(parseFollowUpDays(" 14 ")).toBe(14);
    expect(parseFollowUpDays("90")).toBe(90);
    expect(parseFollowUpDays("0")).toBeNull();
    expect(parseFollowUpDays("91")).toBeNull();
    expect(parseFollowUpDays("3.5")).toBeNull();
    expect(parseFollowUpDays("")).toBeNull();
    expect(parseFollowUpDays("abc")).toBeNull();
  });
});
