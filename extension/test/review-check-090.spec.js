// Spec 090 FR-605: Review says why a box is to check ("Check: The page
// changed it…"), never a bare "Not sure"; a box the page kept as filled is
// never flagged. Made-up boxes only.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { logBox } from "../src/background/reviewLog.js";

describe("Review flags with a reason (FR-605)", () => {
  it("an unsure fill carries why", () => {
    const b = logBox({ id: "ph", question: "Phone", kind: "text", value: "(503) 555-0188", source: "profile", unsure: true, check_note: "The page changed what was filled: check it" }, 0);
    expect(b.sure).toBe(false);
    expect(b.why).toBe("The page changed what was filled: check it");
  });
  it("a sure fill has no flag and no why", () => {
    const b = logBox({ id: "ph", question: "Phone", kind: "text", value: "503-555-0188", source: "profile" }, 0);
    expect(b.sure).toBe(true);
    expect(b.why).toBeUndefined();
  });
  it("the panel says Check, with the reason, never 'Not sure'", () => {
    const review = readFileSync(new URL("../panel/src/views/Review.tsx", import.meta.url), "utf8");
    expect(review).not.toMatch(/>Not sure</);
    expect(review).toMatch(/Check: \$\{row\.why\}/);
  });
});
