// Spec 055: My Jobs shows Hybrid and On-site, not only Remote, on every row
// (board cards, the phone list) and in the job's dialog.
import { describe, expect, it } from "vitest";
import { whereParts } from "@/lib/workplace";

describe("whereParts", () => {
  it("a remote job reads Remote", () => {
    expect(whereParts({ workplace: "remote", location: "Fernwick, QX" })).toEqual(["Remote"]);
  });

  it("a hybrid or on-site job keeps its place and says which", () => {
    expect(whereParts({ workplace: "hybrid", location: "Fernwick, QX" })).toEqual(["Fernwick, QX", "Hybrid"]);
    expect(whereParts({ workplace: "onsite", location: "Fernwick, QX" })).toEqual(["Fernwick, QX", "On-site"]);
  });

  it("a posting that doesn't say: its place only, never a guess", () => {
    expect(whereParts({ workplace: "unknown", location: "Fernwick, QX" })).toEqual(["Fernwick, QX"]);
    expect(whereParts({ workplace: "onsite", location: "" })).toEqual(["On-site"]);
  });
});
