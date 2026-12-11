/** Is the posting still open? (spec 070 B): the words, pure. */
import { describe, expect, it } from "vitest";
import { checkedLine, checkedWhen, closedHiddenText, closedLine, postingClosed } from "@/lib/postingCheck";

// 3:14 PM local time on Dec 10, 2026, sent the way the server sends it.
const AT = new Date(2026, 11, 10, 15, 14).toISOString();
const NOW = new Date(2026, 11, 11, 9, 0);

describe("posting check words", () => {
  it("closed only when the check said closed", () => {
    expect(postingClosed({ posting_status: "closed" })).toBe(true);
    expect(postingClosed({ posting_status: "unknown" })).toBe(false);
    expect(postingClosed({ posting_status: "open" })).toBe(false);
    expect(postingClosed({ posting_status: null })).toBe(false);
    expect(postingClosed(undefined)).toBe(false);
  });

  it("says when it was checked", () => {
    expect(checkedWhen(AT, NOW)).toBe("Dec 10, 3:14 PM");
    expect(closedLine({ posting_checked_at: AT }, NOW)).toBe(
      "This posting looks closed (checked Dec 10, 3:14 PM)",
    );
    expect(closedLine({ posting_checked_at: null }, NOW)).toBe("This posting looks closed");
    // Another year: the year is said too.
    expect(checkedWhen(AT, new Date(2027, 0, 2))).toBe("Dec 10, 2026, 3:14 PM");
  });

  it("an open or unknown check says so, with when", () => {
    expect(checkedLine({ posting_status: "open", posting_checked_at: AT }, NOW)).toBe(
      "Still open when checked Dec 10, 3:14 PM",
    );
    expect(checkedLine({ posting_status: "unknown", posting_checked_at: AT }, NOW)).toBe(
      "Couldn't tell if it's open (checked Dec 10, 3:14 PM)",
    );
    expect(checkedLine({ posting_status: null, posting_checked_at: null }, NOW)).toBeNull();
  });

  it("counts the hidden ones", () => {
    expect(closedHiddenText(1)).toBe("1 closed posting hidden");
    expect(closedHiddenText(2)).toBe("2 closed postings hidden");
    expect(closedHiddenText(2, true)).toBe("2 closed postings shown");
  });
});
