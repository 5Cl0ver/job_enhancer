import { describe, expect, it } from "vitest";
import type { ResumeRecord } from "@/hooks/useAI";
import { jobResumeShown, resumeNames } from "@/lib/resumeChoice";

// Invented files. A job's résumé picker and its View name the same file Job
// Catcher uploads (spec 053), and two files with one name are told apart.
const row = (id: string, filename: string, over: Partial<ResumeRecord> = {}): ResumeRecord => ({
  id,
  user_id: "u",
  filename,
  mime_type: "application/pdf",
  file_size_bytes: 4,
  is_active: false,
  created_at: "2026-11-02T10:00:00Z",
  ...over,
});
const usual = row("usual", "Wren_Calloway_Resume.pdf", { is_active: true });
const typed = row("typed", "Wren_Data.pdf");
const own = row("own", "Wren_Tailored.pdf");
const rows = [usual, typed, own];
const tracks = [{ id: "t1", name: "Data", resume_id: "typed" }];

describe("the résumé a job uploads", () => {
  it("is its own, else its résumé type's, else the usual one", () => {
    expect(jobResumeShown({ resume_id: "own", track_id: "t1" }, rows, tracks)).toMatchObject({ resume: own, from: "job" });
    expect(jobResumeShown({ track_id: "t1" }, rows, tracks)).toMatchObject({ resume: typed, from: "type", typeName: "Data" });
    expect(jobResumeShown({}, rows, tracks)).toMatchObject({ resume: usual, from: "usual" });
  });

  it("is the usual one when that was picked on purpose, whatever the type", () => {
    expect(jobResumeShown({ track_id: "t1", resume_usual: true }, rows, tracks)).toMatchObject({ resume: usual, from: "usual" });
  });
});

describe("résumé names", () => {
  it("tell two files with one name apart by the day each was added", () => {
    const twins = [row("a", "Resume.pdf", { created_at: "2026-03-03T10:00:00Z" }), row("b", "Resume.pdf", { created_at: "2026-04-09T10:00:00Z" }), row("c", "Other.pdf")];
    const names = resumeNames(twins);
    expect(names.get("a")).toBe("Resume.pdf · added Mar 3");
    expect(names.get("b")).toBe("Resume.pdf · added Apr 9");
    expect(names.get("c")).toBe("Other.pdf");
    expect(new Set(names.values()).size).toBe(3);
  });

  it("and two added the same day by a number", () => {
    const names = resumeNames([row("a", "Resume.pdf"), row("b", "Resume.pdf", { created_at: "2026-11-02T11:00:00Z" })]);
    expect(names.get("a")).toBe("Resume.pdf · added Nov 2");
    expect(names.get("b")).toBe("Resume.pdf · added Nov 2 (2)");
  });
});
