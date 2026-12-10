/** A saved job's steps in one line, with times, each step said once (067). */
import { describe, expect, it } from "vitest";
import { stageFacts } from "@/lib/jobFacts";

const NOW = new Date(2026, 11, 10, 15, 0);
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString();

describe("stageFacts", () => {
  it("says when it was saved and applied, and not 'In Applied since' the same moment", () => {
    const line = stageFacts("Applied", { created_at: at(8, 9), applied_at: at(8, 15, 14), last_stage_change: at(8, 15, 14) }, NOW);
    expect(line).toMatch(/^Saved .*Dec 8, 9:00.* · Applied .*Dec 8, 3:14/);
    expect(line).not.toMatch(/In Applied since/);
  });
  it("adds where it is now when it moved since", () => {
    const line = stageFacts("Interview", { created_at: at(8, 9), applied_at: at(8, 15), last_stage_change: at(10, 10, 5) }, NOW);
    expect(line).toMatch(/In Interview since Today, 10:05/);
  });
  it("a job never moved says only when it was saved", () => {
    expect(stageFacts("Interested", { created_at: at(9, 8), applied_at: null, last_stage_change: at(9, 8) }, NOW)).toMatch(
      /^Saved Yesterday, 8:00 [AP]M$/,
    );
  });
});
