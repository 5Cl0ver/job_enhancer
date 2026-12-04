/**
 * Spec 053 (E): the job's place and pay in words, and reads that never hang.
 * Invented data.
 */
import { describe, expect, it, vi } from "vitest";
import { withDeadline } from "@/lib/api";
import { payFrom } from "@/lib/utils";
import { placeLine, showsRemote, workplaceOf } from "@/lib/workplace";

describe("where the job is worked", () => {
  it("the server's reading wins over the remote flag", () => {
    expect(workplaceOf({ is_remote: true, workplace: "onsite", location: "Fernwick, QX" })).toBe("onsite");
    expect(workplaceOf({ is_remote: true, workplace: "hybrid" })).toBe("hybrid");
    expect(showsRemote({ is_remote: true, workplace: "hybrid" })).toBe(false);
    expect(workplaceOf({ is_remote: true, workplace: "unknown" })).toBeNull();
  });

  it("a job read before 053 falls back to its title, place and flag", () => {
    expect(workplaceOf({ is_remote: true, title: "Analyst (Hybrid)" })).toBe("hybrid");
    expect(workplaceOf({ is_remote: true, title: "Analyst" })).toBe("remote");
    expect(workplaceOf({ is_remote: false, title: "Analyst" })).toBeNull();
  });

  it("names every place, or the states a remote job is open in", () => {
    expect(
      placeLine({ location: "Fernwick, QX", places: ["Fernwick, QX", "Dunmore, ZV"], workplace: "hybrid" }),
    ).toBe("Fernwick, QX · Dunmore, ZV");
    expect(
      placeLine({ location: "Fernwick, QX", remote_states: ["AZ", "OR", "WA"], workplace: "remote" }),
    ).toBe("Remote in 3 states: AZ, OR, WA");
    // States listed, but the job isn't remote: its place stays.
    expect(placeLine({ location: "Fernwick, QX", remote_states: ["AZ"], workplace: "onsite" })).toBe("Fernwick, QX");
    expect(placeLine({ location: "Fernwick, QX" })).toBe("Fernwick, QX");
  });
});

describe("where the pay comes from", () => {
  it("says it in words", () => {
    expect(payFrom("posting")).toBe("from the posting");
    expect(payFrom("listing")).toBe("the job site's number");
    expect(payFrom(null)).toBe("");
  });
});

describe("a read that never answers", () => {
  it("fails after its deadline, so the page can say so", async () => {
    vi.useFakeTimers();
    let aborted = false;
    const read = withDeadline(
      (signal) =>
        new Promise<string>(() => {
          signal.addEventListener("abort", () => (aborted = true));
        }),
      1000,
    );
    const failed = expect(read).rejects.toThrow("took too long");
    await vi.advanceTimersByTimeAsync(1000);
    await failed;
    expect(aborted).toBe(true);
    vi.useRealTimers();
  });

  it("an answer in time is passed on", async () => {
    await expect(withDeadline(() => Promise.resolve("ok"), 1000)).resolves.toBe("ok");
  });
});
