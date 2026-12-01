// The bot's pace and daily limits (spec 046 C, FR-011): pure rules.
import { describe, expect, it } from "vitest";
import { countPosting, dailyLimit, dailyPageLimit, dayOf, pageLimit, roomToday, usedToday, waitMs, waitsFor } from "../../src/bot/pace.js";

describe("results pages per day", () => {
  it("has a fixed, safe cap per site, LinkedIn lowest", () => {
    expect(dailyPageLimit("indeed")).toBe(30);
    expect(dailyPageLimit("ziprecruiter")).toBe(30);
    expect(dailyPageLimit("linkedin")).toBe(10);
    expect(dailyPageLimit("linkedin")).toBeLessThan(dailyPageLimit("indeed"));
  });

  it("counts pages across runs in a day store of their own", () => {
    const at = new Date(2026, 10, 30, 9, 0).getTime();
    let store = null;
    for (let i = 0; i < 10; i++) store = countPosting(store, "linkedin", at);
    expect(roomToday(store, "linkedin", dailyPageLimit("linkedin"), at)).toBe(0);
    expect(roomToday(store, "indeed", dailyPageLimit("indeed"), at)).toBe(30);
  });
});

describe("waits", () => {
  it("defaults to 8–15 s a page and 6–12 s a posting", () => {
    expect(waitsFor({})).toEqual({ page: [8000, 15000], posting: [6000, 12000] });
  });

  it("takes the order's minimums inside the safe range only", () => {
    expect(waitsFor({ min_wait_ms_page: 20000, min_wait_ms_posting: 9000 })).toEqual({ page: [20000, 37500], posting: [9000, 18000] });
    // Never faster than the floor, whatever the order says.
    expect(waitsFor({ min_wait_ms_page: 100, min_wait_ms_posting: 0 })).toEqual({ page: [5000, 9375], posting: [4000, 8000] });
    expect(waitsFor({ min_wait_ms_page: "fast" }).page[0]).toBe(8000);
    expect(waitsFor({ min_wait_ms_page: 999999 }).page[0]).toBe(60000);
  });

  it("picks a wait inside the range", () => {
    expect(waitMs([8000, 15000], () => 0)).toBe(8000);
    expect(waitMs([8000, 15000], () => 0.5)).toBe(11500);
    expect(waitMs([8000, 15000], () => 0.9999999)).toBeLessThanOrEqual(15000);
    expect(waitMs([8000, 15000], () => -3)).toBe(8000); // a bad random never goes under
  });
});

describe("limits", () => {
  it("daily postings per site, LinkedIn kept lower", () => {
    expect(dailyLimit("indeed", {})).toBe(40);
    expect(dailyLimit("indeed", { posting_limit: 500 })).toBe(80);
    expect(dailyLimit("linkedin", { posting_limit: 500 })).toBe(30);
    expect(dailyLimit("ziprecruiter", { posting_limit: 0 })).toBe(0);
  });

  it("pages per search", () => {
    expect(pageLimit("indeed", {})).toBe(3);
    expect(pageLimit("indeed", { page_limit: 9 })).toBe(5);
    expect(pageLimit("linkedin", { page_limit: 9 })).toBe(3);
    expect(pageLimit("indeed", { page_limit: 0 })).toBe(1);
  });
});

describe("daily count across runs", () => {
  const morning = new Date(2026, 10, 30, 9, 0).getTime();
  const evening = new Date(2026, 10, 30, 21, 0).getTime();
  const tomorrow = new Date(2026, 11, 1, 8, 0).getTime();

  it("counts every posting of the day, per site", () => {
    let store = null;
    store = countPosting(store, "indeed", morning);
    store = countPosting(store, "indeed", morning);
    store = countPosting(store, "ziprecruiter", evening);
    expect(store).toEqual({ day: "2026-11-30", sites: { indeed: 2, ziprecruiter: 1 } });
    expect(usedToday(store, "indeed", evening)).toBe(2);
    expect(roomToday(store, "indeed", 3, evening)).toBe(1);
  });

  it("stops at the limit, and starts again the next day", () => {
    let store = null;
    for (let i = 0; i < 40; i++) store = countPosting(store, "indeed", morning);
    expect(roomToday(store, "indeed", 40, evening)).toBe(0);
    expect(roomToday(store, "indeed", 40, tomorrow)).toBe(40);
    // Yesterday's counts are dropped, so the store never grows.
    expect(countPosting(store, "linkedin", tomorrow)).toEqual({ day: "2026-12-01", sites: { linkedin: 1 } });
  });

  it("names the day in the user's own time", () => {
    expect(dayOf(new Date(2026, 0, 5, 23, 59).getTime())).toBe("2026-01-05");
  });
});
