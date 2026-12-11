// 071 C-2: every answer is learned, signed in or not. Answers the app can't
// take now wait in chrome.storage.local (they survive a browser restart),
// are merged into the copy autofill fills from (the next box asking fills at
// once, even with no account), and are sent on sign-in / back online / a
// timer / the panel opening. Invented answers only.
import { describe, expect, it, vi } from "vitest";
import { QUEUE_ALARM, QUEUE_KEY, createAnswerQueue, keepTimer, mergeQueued, signedOutCopy } from "../src/background/answerQueue.js";

/** chrome.storage.local as a disk: what's set stays for the next "browser". */
function disk(start = {}) {
  const held = { ...start };
  return {
    held,
    get: async (key) => (key in held ? { [key]: structuredClone(held[key]) } : {}),
    set: async (items) => Object.assign(held, structuredClone(items)),
  };
}
const SHIFT = { question_key: "which shift would you prefer", question_text: "Which shift would you prefer?", answer: "Nights", options: ["Days", "Nights"], widget: "select", host: "apply.fernbrook.example" };
const TOOL = { question_key: "which tool do you use most", question_text: "Which tool do you use most?", answer: "Torque wrench" };
const OWNER = "wren@example.com";

describe("answer queue: a signed-out answer is never lost", () => {
  it("survives a browser restart and fills the next page (the old per-tab session list was gone)", async () => {
    const storage = disk();
    const save = vi.fn(async () => ({ error: "NOT_SIGNED_IN" }));
    // Browser 1: signed out, the user answers.
    const q1 = createAnswerQueue({ storage, save });
    await q1.add([SHIFT], { owner: null });
    expect(await q1.flush(null)).toEqual({ sent: 0, left: 1 });
    expect(save).not.toHaveBeenCalled(); // signed out: nothing is sent, all stays
    // Browser restarted: a new worker, the same disk.
    const q2 = createAnswerQueue({ storage, save });
    const copy = signedOutCopy(await q2.read());
    expect(copy.answers).toEqual([{ question_key: SHIFT.question_key, question_text: SHIFT.question_text, answer: "Nights", options: ["Days", "Nights"], widget: "select", host: "apply.fernbrook.example" }]);
    expect(copy.profile).toEqual({});
    expect(copy.email).toBe("");
  });

  it("no cap of 40: a long application's answers all wait", async () => {
    const q = createAnswerQueue({ storage: disk(), save: async () => ({ error: "x" }) });
    await q.add(Array.from({ length: 120 }, (_, i) => ({ question_key: `question ${i}`, question_text: `Question ${i}?`, answer: `Answer ${i}` })));
    expect((await q.pending(null)).length).toBe(120);
  });

  it("one entry per question: the newest answer wins", async () => {
    let t = 1;
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}), now: () => t++ });
    await q.add([SHIFT]);
    await q.add([{ ...SHIFT, answer: "Days" }]);
    const list = await q.pending(null);
    expect(list).toHaveLength(1);
    expect(list[0].answer).toBe("Days");
  });

  it("two answers given at once are both kept (writes in order)", async () => {
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}) });
    await Promise.all([q.add([SHIFT]), q.add([TOOL])]);
    expect((await q.pending(null)).map((e) => e.question_key).sort()).toEqual([TOOL.question_key, SHIFT.question_key].sort());
  });

  it("never a secret, never an empty answer", async () => {
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}) });
    const n = await q.add([{ question_key: "verification code", question_text: "Enter the verification code we sent", answer: "482913" }, { question_key: "empty", question_text: "Empty?", answer: "  " }, TOOL]);
    expect(n).toBe(1);
    expect((await q.pending(null)).map((e) => e.question_key)).toEqual([TOOL.question_key]);
  });
});

describe("flush: sent on sign-in, back online, a timer, the panel opening", () => {
  it("on sign-in the signed-out answers go to the account, and leave the queue", async () => {
    const storage = disk();
    const save = vi.fn(async () => ({ saved: 2 }));
    const q = createAnswerQueue({ storage, save });
    await q.add([SHIFT, TOOL], { owner: null });
    expect(await q.flush(OWNER)).toEqual({ sent: 2, left: 0 });
    expect(save).toHaveBeenCalledTimes(1);
    const sent = save.mock.calls[0][0];
    expect(sent.map((a) => a.question_key).sort()).toEqual([SHIFT.question_key, TOOL.question_key].sort());
    // Never who or when: only what the app takes.
    for (const a of sent) {
      expect(a).not.toHaveProperty("owner");
      expect(a).not.toHaveProperty("at");
    }
    expect(storage.held[QUEUE_KEY]).toEqual([]);
  });

  it("a piece the app refused stays for the next try; the rest leave", async () => {
    const q = createAnswerQueue({ storage: disk(), save: async () => ({ error: "Couldn't save answers", failed: [TOOL.question_key], partly: true }) });
    await q.add([SHIFT, TOOL], { owner: OWNER });
    expect(await q.flush(OWNER)).toEqual({ sent: 1, left: 1 });
    expect((await q.pending(OWNER)).map((e) => e.question_key)).toEqual([TOOL.question_key]);
  });

  it("offline (the save throws): all stay", async () => {
    const q = createAnswerQueue({ storage: disk(), save: async () => { throw new Error("offline"); } });
    await q.add([SHIFT], { owner: OWNER });
    expect(await q.flush(OWNER)).toEqual({ sent: 0, left: 1 });
  });

  it("a newer answer given while a flush was out stays (never lost to the older one's success)", async () => {
    let t = 1;
    let release;
    const storage = disk();
    const q = createAnswerQueue({ storage, now: () => t++, save: () => new Promise((r) => (release = () => r({ saved: 1 }))) });
    await q.add([SHIFT], { owner: OWNER });
    const flushing = q.flush(OWNER);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    await q.add([{ ...SHIFT, answer: "Days" }], { owner: OWNER });
    release();
    await flushing;
    const left = await q.pending(OWNER);
    expect(left).toHaveLength(1);
    expect(left[0].answer).toBe("Days");
  });

  it("one flush at a time", async () => {
    let release;
    const save = vi.fn(() => new Promise((r) => (release = () => r({ saved: 1 }))));
    const q = createAnswerQueue({ storage: disk(), save });
    await q.add([SHIFT], { owner: OWNER });
    const a = q.flush(OWNER);
    const b = q.flush(OWNER);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    release();
    expect(await a).toEqual(await b);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("one account's waiting answers are never sent or filled for another", async () => {
    const save = vi.fn(async () => ({ saved: 1 }));
    const q = createAnswerQueue({ storage: disk(), save });
    await q.add([SHIFT], { owner: "ash@example.com" });
    expect(await q.flush(OWNER)).toEqual({ sent: 0, left: 0 });
    expect(save).not.toHaveBeenCalled();
    expect(mergeQueued({ answers: [] }, await q.read(), OWNER)).toEqual({ answers: [] });
    expect(signedOutCopy(await q.read())).toBeNull();
    await q.drop("ash@example.com");
    expect(await q.read()).toEqual([]);
  });
});

describe("mergeQueued: the copy a fill uses", () => {
  it("a waiting answer wins over the app's older one for the same question", () => {
    const copy = { profile: { first_name: "Wren" }, answers: [{ question_key: SHIFT.question_key, question_text: SHIFT.question_text, answer: "Days" }, TOOL] };
    const out = mergeQueued(copy, [{ ...SHIFT, owner: OWNER, at: 5 }], OWNER);
    expect(out.profile).toEqual({ first_name: "Wren" });
    expect(out.answers.find((a) => a.question_key === SHIFT.question_key).answer).toBe("Nights");
    expect(out.answers).toHaveLength(2);
    expect(copy.answers[0].answer).toBe("Days"); // the held copy itself is never changed
  });

  it("a signed-out answer and the account's own for one question: the newest", () => {
    const out = mergeQueued({ answers: [] }, [{ ...SHIFT, answer: "Days", owner: null, at: 9 }, { ...SHIFT, owner: OWNER, at: 3 }], OWNER);
    expect(out.answers).toHaveLength(1);
    expect(out.answers[0].answer).toBe("Days");
  });

  it("nothing waiting: the copy as it was", () => {
    const copy = { answers: [TOOL] };
    expect(mergeQueued(copy, [], OWNER)).toBe(copy);
  });
});

describe("forget: a card's Undo takes a waiting answer back", () => {
  it("never sent once forgotten", async () => {
    const save = vi.fn(async () => ({ saved: 1 }));
    const q = createAnswerQueue({ storage: disk(), save });
    await q.add([SHIFT, TOOL]);
    expect((await q.forget(SHIFT.question_key)).answer).toBe("Nights");
    expect(await q.forget("not here")).toBeNull();
    await q.flush(OWNER);
    expect(save.mock.calls[0][0].map((a) => a.question_key)).toEqual([TOOL.question_key]);
  });
});

describe("keepTimer: the retry timer only while answers wait", () => {
  it("made once when answers wait, cleared when none", async () => {
    const alarms = { get: vi.fn(async () => null), create: vi.fn(async () => {}), clear: vi.fn(async () => true) };
    await keepTimer(alarms, 3);
    expect(alarms.create).toHaveBeenCalledWith(QUEUE_ALARM, expect.objectContaining({ periodInMinutes: expect.any(Number) }));
    alarms.get.mockResolvedValue({ name: QUEUE_ALARM });
    await keepTimer(alarms, 3);
    expect(alarms.create).toHaveBeenCalledTimes(1);
    await keepTimer(alarms, 0);
    expect(alarms.clear).toHaveBeenCalledWith(QUEUE_ALARM);
  });
});
