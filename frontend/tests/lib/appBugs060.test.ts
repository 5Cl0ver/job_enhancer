// Spec 060: a result card shows the pay its page copy has (the pay the saved
// job gets), next to its other facts. Invented data.
import { describe, expect, it } from "vitest";
import { findingFacts } from "@/lib/scout";

const base = { level: "mid", years_asked: 3, location: "Springfield, IL", posted: "2 days ago" };

describe("a result's facts", () => {
  it("show the pay from the page copy", () => {
    expect(findingFacts({ ...base, salary_min: 81000, salary_max: 92000, salary_period: "yearly" })).toBe(
      "Mid · 3+ yrs · Springfield, IL · $81,000 – $92,000 · 2 days ago",
    );
    expect(findingFacts({ ...base, salary_min: 30, salary_max: 35, salary_period: "hourly" })).toBe(
      "Mid · 3+ yrs · Springfield, IL · $30 – $35 /hr · 2 days ago",
    );
  });

  it("say nothing about pay when the page listed none", () => {
    expect(findingFacts(base)).toBe("Mid · 3+ yrs · Springfield, IL · 2 days ago");
    expect(findingFacts({ ...base, salary_min: null, salary_max: null, salary_period: null })).toBe(
      "Mid · 3+ yrs · Springfield, IL · 2 days ago",
    );
  });
});
