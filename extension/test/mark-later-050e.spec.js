// Spec 050 E — My Jobs' Mark applied waits in the background for its Undo
// time, then is sent; Undo in time and nothing is sent.
import { afterEach, describe, expect, it, vi } from "vitest";
import { UNDO_MS, createLaterMarks } from "../src/background/markLater.js";

afterEach(() => vi.useRealTimers());

describe("Mark applied, later", () => {
  it(`is sent once after ${UNDO_MS / 1000} s`, async () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => {});
    const marks = createLaterMarks({ run });
    expect(marks.schedule({ id: "s1", title: "Help Desk Analyst" })).toBe(true);
    expect(marks.isPending("s1")).toBe(true);
    await vi.advanceTimersByTimeAsync(UNDO_MS - 10);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ id: "s1", title: "Help Desk Analyst" });
    expect(marks.isPending("s1")).toBe(false);
    // Too late to take back: says so.
    expect(marks.cancel("s1")).toBe(false);
  });

  it("Undo in time: never sent", async () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => {});
    const marks = createLaterMarks({ run });
    marks.schedule({ id: "s1" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(marks.cancel("s1")).toBe(true);
    await vi.advanceTimersByTimeAsync(UNDO_MS * 2);
    expect(run).not.toHaveBeenCalled();
  });

  it("a second press starts the time over and sends once; jobs are apart; no id, nothing", async () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => {});
    const marks = createLaterMarks({ run });
    marks.schedule({ id: "s1" });
    await vi.advanceTimersByTimeAsync(3000);
    marks.schedule({ id: "s1" });
    marks.schedule({ id: "s2" });
    expect(marks.schedule({})).toBe(false);
    await vi.advanceTimersByTimeAsync(UNDO_MS + 10);
    expect(run.mock.calls.map(([j]) => j.id).sort()).toEqual(["s1", "s2"]);
  });

  it("a send that fails never throws out of the timer", async () => {
    vi.useFakeTimers();
    const marks = createLaterMarks({ run: async () => Promise.reject(new Error("offline")) });
    marks.schedule({ id: "s1" });
    await vi.advanceTimersByTimeAsync(UNDO_MS + 10);
    expect(marks.isPending("s1")).toBe(false);
  });
});
