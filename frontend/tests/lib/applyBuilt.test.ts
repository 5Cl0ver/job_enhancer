import { describe, expect, it } from "vitest";
import type { RunFiles } from "@/lib/apply";
import { builtFilesOkBody, builtLetterOn, builtResumeOn, matchLine, plainText } from "@/lib/applyBuilt";

const MASTER = { id: "m1", filename: "Master.pdf", from: "master" as const };
const FILES: RunFiles = {
  resume: MASTER,
  letter: null,
  no_letter: false,
  ok_at: null,
  built: {
    resume: { filename: "Built.pdf", markdown: "# Quinn", before: 54, after: 78 },
    letter: { filename: "Cover letter.pdf", text: "Hello", words: 1 },
  },
  note: null,
};

describe("Apply for me: files built for the job (049 C)", () => {
  it("says the match before and after", () => {
    expect(matchLine({ before: 54, after: 78 })).toBe("Built for this job: match 54% → 78%");
  });

  it("reads a built résumé as plain lines", () => {
    expect(plainText("# Quinn Harlow\n> Analyst\n**Tools:** SQL\n- Wrote reports")).toBe(
      "Quinn Harlow\nAnalyst\nTools: SQL\n• Wrote reports",
    );
  });

  it("the built résumé goes until it is swapped", () => {
    expect(builtResumeOn(FILES, false, null)).toBe(true);
    expect(builtResumeOn(FILES, true, null)).toBe(false); // Use my master résumé
    expect(builtResumeOn(FILES, false, "r9")).toBe(false); // picked another for the job
    expect(builtResumeOn({ ...FILES, built: null }, false, null)).toBe(false);
  });

  it("the built letter goes unless the job got one, or No letter", () => {
    expect(builtLetterOn(FILES, { jobLetterId: null, choice: null })).toBe(true);
    expect(builtLetterOn(FILES, { jobLetterId: "cl9", choice: null })).toBe(false);
    expect(builtLetterOn(FILES, { jobLetterId: null, choice: "none" })).toBe(false);
  });

  it("the OK leaves a built file's id out, and names any other pick", () => {
    const pick = { resumeOn: true, letterOn: true, resume: MASTER, letter: null, choice: null };
    expect(builtFilesOkBody(pick)).toEqual({});
    // Use my master résumé instead: its id, even though it was the proposal.
    expect(builtFilesOkBody({ ...pick, resumeOn: false })).toEqual({ resume_id: "m1" });
    expect(builtFilesOkBody({ ...pick, letterOn: false, choice: "none" })).toEqual({ no_letter: true });
    const own = { id: "cl9", filename: "Mine.pdf", from: "job" as const };
    expect(builtFilesOkBody({ ...pick, letterOn: false, letter: own, choice: "use" })).toEqual({
      cover_letter_id: "cl9",
    });
    // No built letter and none picked: wait.
    expect(builtFilesOkBody({ ...pick, letterOn: false })).toBeNull();
  });
});
