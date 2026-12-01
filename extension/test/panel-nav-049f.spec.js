// The side panel's bottom bar and "Open app" (spec 049 F): the app's words.
import { describe, expect, it } from "vitest";
import { PANEL_TABS, myJobsUrl } from "../panel/src/lib/nav.ts";

describe("panel tabs", () => {
  it("are This page · My Jobs · Write · Me, in that order", () => {
    expect(PANEL_TABS.map((t) => t.label)).toEqual(["This page", "My Jobs", "Write", "Me"]);
    expect(PANEL_TABS.map((t) => t.view)).toEqual(["page", "jobs", "write", "me"]);
  });
});

describe("Open app", () => {
  it("lands on the app's My Jobs (Today on top), never the old /saved", () => {
    expect(myJobsUrl("https://app.example.com")).toBe("https://app.example.com/jobs");
    expect(myJobsUrl("https://app.example.com/")).toBe("https://app.example.com/jobs");
  });
  it("nothing without the app's address", () => {
    expect(myJobsUrl("")).toBe("");
  });
});
