import { describe, expect, it, vi } from "vitest";
import { clearLabel, headingOf, rowTime, sections, typeOf } from "@/lib/emailDays";
import { doneStatus } from "@/lib/emailUpdates";
import { deployedBuild } from "@/components/layout/AppUpdateBar";
import type { DetectedEvent } from "@/hooks/useEmailAccount";

const NOW = new Date(2026, 11, 7, 15, 0);
const at = (m: number, d: number, h = 9) => new Date(2026, m, d, h, 14).toISOString();
const row = (id: string, email: string | null, found = at(11, 7)) => ({
  id,
  email_date: email,
  created_at: found,
});

describe("time-order headings (spec 058 E2)", () => {
  it("days for the last week, then months", () => {
    expect(headingOf(at(11, 7), NOW).label).toBe("Today");
    expect(headingOf(at(11, 6), NOW).label).toBe("Yesterday");
    expect(headingOf(at(11, 5), NOW).label).toMatch(/Dec 5/);
    expect(headingOf(at(10, 28), NOW).label).toBe("November 2026");
    expect(rowTime(at(11, 7), NOW)).toMatch(/9:14/);
    expect(rowTime(at(10, 28), NOW)).toBe("Nov 28");
  });

  it("sorts strictly first, so headings never mix", () => {
    const list = [row("a", at(10, 3)), row("b", at(11, 7)), row("c", at(10, 20)), row("d", at(11, 6))];
    const newest = sections(list, "email", "newest", NOW);
    expect(newest.map((s) => [s.label, s.events.map((e) => e.id)])).toEqual([
      ["Today", ["b"]],
      ["Yesterday", ["d"]],
      ["November 2026", ["c", "a"]],
    ]);
    const oldest = sections(list, "email", "oldest", NOW);
    expect(oldest.map((s) => s.label)).toEqual(["November 2026", "Yesterday", "Today"]);
    expect(oldest[0].events.map((e) => e.id)).toEqual(["a", "c"]);
    // No email date: placed by when it was found.
    expect(sections([row("x", null, at(11, 6))], "email", "newest", NOW)[0].label).toBe("Yesterday");
  });

  it("labels, types and what happened in Done", () => {
    expect(clearLabel({ key: "d", label: "Today" }, false)).toBe("Clear today");
    expect(clearLabel({ key: "m", label: "November 2026" }, false)).toBe("Clear all");
    expect(clearLabel({ key: "m", label: "Today" }, true)).toBe("Move back");
    expect(typeOf({ event_type: "assessment" })).toBe("other");
    const d = (x: Partial<DetectedEvent>) => doneStatus({ target_stage: "Applied", ...x } as DetectedEvent);
    expect(d({ status: "applied" })).toBe("Moved to Applied");
    expect(d({ status: "pending" })).toBe("You cleared it");
    expect(d({ status: "hidden" })).toBe("Put away by the app");
  });
});

describe("app updated check", () => {
  it("reads the deployed build id, and ignores anything else", async () => {
    const ok = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ id: "abc-1" }) });
    expect(await deployedBuild(ok as unknown as typeof fetch)).toBe("abc-1");
    expect(ok.mock.calls[0][1]).toEqual({ cache: "no-store" });
    const html = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.reject(new Error("not json")) });
    expect(await deployedBuild(html as unknown as typeof fetch)).toBeNull();
    const gone = vi.fn().mockResolvedValue({ ok: false });
    expect(await deployedBuild(gone as unknown as typeof fetch)).toBeNull();
  });
});
