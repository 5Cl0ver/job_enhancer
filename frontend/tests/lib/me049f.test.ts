// Spec 049 F: where old addresses go, the follow-up line, the Apply chooser's
// ways and the follow-up days box — the pure rules.
import { describe, expect, it } from "vitest";
import { ME, ME_GROUPS, ME_NAMES, newMePath } from "@/lib/me";
import { followUpLine } from "@/lib/checkIn";
import { applyWays } from "@/components/apply/ApplyChooser";
import { parseFollowUpDays } from "@/components/settings/AccountCards";
import { ME_PAGES, areaFor, isTopLevel, pageFor, subPageTitle, upFor } from "@/components/layout/nav";

describe("old addresses land on the right page of Me (FR-008, 061 FR-011)", () => {
  it("each Settings part", () => {
    expect(newMePath("/settings")).toBe(ME.account);
    expect(newMePath("/settings", "", "#appearance")).toBe(`${ME.account}#appearance`);
    expect(newMePath("/settings", "", "#resumes")).toBe(ME.resumes);
    expect(newMePath("/settings", "", "#cover-letters")).toBe(ME.letters);
    expect(newMePath("/settings", "", "#profile")).toBe(ME.profile);
    expect(newMePath("/settings", "", "#claude")).toBe(ME.boost);
    expect(newMePath("/settings", "", "#email")).toBe(ME.email);
    expect(newMePath("/settings", "", "#export")).toBe(`${ME.account}#export`);
    expect(newMePath("/settings", "", "#report")).toBe(`${ME.account}#report`);
    expect(newMePath("/settings", "", "#delete")).toBe(`${ME.account}#delete`);
    expect(newMePath("/settings/", "", "#nothing-like-it")).toBe(ME.account);
  });

  it("Autofill memory's parts go to their short pages; a search opens My answers", () => {
    expect(newMePath("/autofill", "?q=phone", "#answers")).toBe("/me/answers?q=phone#answers");
    expect(newMePath("/autofill")).toBe("/me/profile");
    expect(newMePath("/autofill", "", "#looking-for")).toBe("/me/wants#looking-for");
    expect(newMePath("/autofill", "", "#more")).toBe("/me/answers#screening");
    expect(newMePath("/autofill", "", "#resume")).toBe("/me/resumes#details");
    expect(newMePath("/job-catcher", "", "#update")).toBe("/me/job-catcher#update");
    expect(newMePath("/me/ai", "", "#boost")).toBe("/me/boost#boost");
  });

  it("anything else is left alone", () => {
    expect(newMePath("/jobs", "?folder=a", "")).toBe("/jobs?folder=a");
  });

  it("Me's groups: at most four, each page with a page in the nav", () => {
    expect(ME_GROUPS.map((g) => g.label)).toEqual(["About me", "My files", "Connected", "Account"]);
    expect(ME_GROUPS.flatMap((g) => g.parts.map((p) => ME_NAMES[p]))).toEqual([
      "Profile",
      "What I want",
      "My answers",
      "Résumés",
      "Cover letters",
      "Job Catcher",
      "Smart boost",
      "Email",
      "Account",
    ]);
    for (const part of Object.keys(ME_NAMES) as (keyof typeof ME_NAMES)[]) {
      const to = ME[part];
      expect(pageFor(to)?.label).toBe(ME_NAMES[part]);
      expect(areaFor(to)).toBe("/me");
      expect(isTopLevel(to)).toBe(false);
      expect(subPageTitle(to)).toBe(ME_NAMES[part]);
      expect(upFor(to)).toBe(part === "resumeSkills" ? ME.resumes : "/me");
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
