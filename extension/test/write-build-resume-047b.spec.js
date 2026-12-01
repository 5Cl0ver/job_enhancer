// Write tab: "Build my résumé" opens the app's builder for the job (spec 047 B).
import { describe, expect, it } from "vitest";
import { buildResumeUrl } from "../panel/src/lib/write.ts";

describe("buildResumeUrl", () => {
  it("the job's page in the app, with the builder open", () => {
    expect(buildResumeUrl("https://app.example.com", "abc-123")).toBe("https://app.example.com/jobs/abc-123?build=resume");
    expect(buildResumeUrl("https://app.example.com/", "a b")).toBe("https://app.example.com/jobs/a%20b?build=resume");
  });
  it("nothing without the app's address or a job", () => {
    expect(buildResumeUrl("", "abc")).toBe("");
    expect(buildResumeUrl("https://app.example.com", "")).toBe("");
  });
});
