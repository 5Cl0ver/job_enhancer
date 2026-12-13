// 071 C-2: every answer is learned, signed in or not. Answers the app can't
// take now wait in chrome.storage.local (they survive a browser restart),
// are merged into the copy autofill fills from (the next box asking fills at
// once, even with no account), and are sent on sign-in / back online / a
// timer / the panel opening. Invented answers only.
import { describe, expect, it, vi } from "vitest";
import { KEY_MAX, QUEUE_ALARM, QUEUE_KEY, createAnswerQueue, keepTimer, mergeQueued, ownerFrom, ownerlessCount, ownerlessList, signedOutCopy, visibleTo } from "../src/background/answerQueue.js";
import { refusedStatus, saveInChunks } from "../src/background/answerSaves.js";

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
    expect(await q1.flush(null)).toEqual({ sent: 0, left: 1, dropped: 0, stale: 0 });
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
  it("answers given signed out are never sent by themselves; added to the account (the panel's Add), they go and leave the queue", async () => {
    const storage = disk();
    const save = vi.fn(async () => ({ saved: 2 }));
    const q = createAnswerQueue({ storage, save });
    await q.add([SHIFT, TOOL], { owner: null });
    expect(await q.flush(OWNER)).toEqual({ sent: 0, left: 0, dropped: 0, stale: 0 });
    expect(save).not.toHaveBeenCalled();
    expect(ownerlessCount(await q.read())).toBe(2);
    expect(await q.adopt(OWNER)).toBe(2);
    expect(ownerlessCount(await q.read())).toBe(0);
    expect(await q.flush(OWNER)).toEqual({ sent: 2, left: 0, dropped: 0, stale: 0 });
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
    expect(await q.flush(OWNER)).toEqual({ sent: 1, left: 1, dropped: 0, stale: 0 });
    expect((await q.pending(OWNER)).map((e) => e.question_key)).toEqual([TOOL.question_key]);
  });

  it("offline (the save throws): all stay", async () => {
    const q = createAnswerQueue({ storage: disk(), save: async () => { throw new Error("offline"); } });
    await q.add([SHIFT], { owner: OWNER });
    expect(await q.flush(OWNER)).toEqual({ sent: 0, left: 1, dropped: 0, stale: 0 });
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
    expect(await q.flush(OWNER)).toEqual({ sent: 0, left: 0, dropped: 0, stale: 0 });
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

  it("signed in, only the account's own waiting answers fill; signed out, only the ones given signed out (review B2)", () => {
    const entries = [{ ...SHIFT, answer: "Days", owner: null, at: 9 }, { ...SHIFT, owner: OWNER, at: 3 }];
    expect(mergeQueued({ answers: [] }, entries, OWNER).answers.map((a) => a.answer)).toEqual(["Nights"]);
    expect(signedOutCopy(entries).answers.map((a) => a.answer)).toEqual(["Days"]);
    // A sign-in that only expired: that account's own, never the signed-out ones.
    expect(signedOutCopy(entries, OWNER).answers.map((a) => a.answer)).toEqual(["Nights"]);
    expect(visibleTo({ owner: null }, OWNER)).toBe(false);
    expect(visibleTo({ owner: OWNER }, null)).toBe(false);
  });

  it("an app answer changed after the waiting one was given wins (review B1)", () => {
    const at = Date.parse("2026-12-11T10:00:00Z");
    const copy = (when) => ({ answers: [{ question_key: "desired salary", question_text: "Desired salary?", answer: "95k", updated_at: when }] });
    const waiting = [{ question_key: "desired salary", question_text: "Desired salary?", answer: "80k", owner: OWNER, at }];
    expect(mergeQueued(copy("2026-12-11T10:05:00+00:00"), waiting, OWNER).answers.map((a) => a.answer)).toEqual(["95k"]);
    // The app's answer is the older one: the waiting answer fills.
    expect(mergeQueued(copy("2026-12-11T09:55:00+00:00"), waiting, OWNER).answers.map((a) => a.answer)).toEqual(["80k"]);
    // No date on the app's answer: the waiting one (newer by rule: the save drops older waiting ones, below).
    expect(mergeQueued({ answers: [{ question_key: "desired salary", answer: "95k" }] }, waiting, OWNER).answers.map((a) => a.answer)).toEqual(["80k"]);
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
    await q.add([SHIFT, TOOL], { owner: OWNER });
    expect((await q.forget(SHIFT.question_key, OWNER)).answer).toBe("Nights");
    expect(await q.forget("not here", OWNER)).toBeNull();
    await q.flush(OWNER);
    expect(save.mock.calls[0][0].map((a) => a.question_key)).toEqual([TOOL.question_key]);
  });

  it("takes back every waiting entry for the question (the account's and a signed-out one), after a send under way (review S6)", async () => {
    let release;
    const save = vi.fn(() => new Promise((r) => (release = () => r({ saved: 1 }))));
    const storage = disk();
    const q = createAnswerQueue({ storage, save });
    await q.add([SHIFT], { owner: null });
    await q.add([{ ...SHIFT, answer: "Days" }], { owner: OWNER });
    const flushing = q.flush(OWNER);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    let forgotten = null;
    const undo = q.forget(SHIFT.question_key, OWNER).then((x) => (forgotten = x));
    await new Promise((r) => setTimeout(r, 20));
    expect(forgotten).toBeNull(); // waits for the send
    release();
    await flushing;
    await undo;
    // The account's was sent before the Undo (the caller then restores it on the app); the signed-out one is taken back.
    expect(forgotten?.owner ?? null).toBeNull();
    expect(storage.held[QUEUE_KEY]).toEqual([]);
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

describe("settle: a newer answer the app took drops the older waiting one (review B1)", () => {
  it("queued 80k (save failed), then 95k saved straight away: 80k never fills again nor is sent", async () => {
    let t = 100;
    const save = vi.fn(async () => ({ saved: 1 }));
    const q = createAnswerQueue({ storage: disk(), save, now: () => t });
    const SALARY = { question_key: "desired salary", question_text: "Desired salary?", answer: "80k" };
    await q.add([SALARY], { owner: OWNER });
    await q.add([{ ...SALARY, answer: "70k" }], { owner: null });
    t = 200;
    // The direct save of 95k started at 150, after both were given.
    await q.settle([SALARY.question_key], OWNER, 150);
    expect(await q.read()).toEqual([]);
    expect(mergeQueued({ answers: [{ ...SALARY, answer: "95k" }] }, await q.read(), OWNER).answers.map((a) => a.answer)).toEqual(["95k"]);
    await q.flush(OWNER);
    expect(save).not.toHaveBeenCalled();
  });

  it("a waiting answer given after the save started stays", async () => {
    let t = 300;
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}), now: () => t });
    await q.add([{ question_key: "desired salary", question_text: "Desired salary?", answer: "99k" }], { owner: OWNER });
    await q.settle(["desired salary"], OWNER, 250);
    expect((await q.read()).map((e) => e.answer)).toEqual(["99k"]);
  });

  it("another account's waiting answer is never touched", async () => {
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}) });
    await q.add([SHIFT], { owner: "ash@example.com" });
    await q.settle([SHIFT.question_key], OWNER, Date.now() + 1);
    expect(await q.read()).toHaveLength(1);
  });
});

describe("sign-out and Don't add (review B2)", () => {
  it("drop(owner) and drop(null): the account's and the signed-out ones go; another account's stay", async () => {
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}) });
    await q.add([SHIFT], { owner: OWNER });
    await q.add([TOOL], { owner: null });
    await q.add([TOOL], { owner: "ash@example.com" });
    expect(await q.drop(OWNER)).toBe(1);
    expect(await q.drop(null)).toBe(1);
    expect((await q.read()).map((e) => e.owner)).toEqual(["ash@example.com"]);
  });

  it("adopt keeps one per question for the account: the newest", async () => {
    let t = 1;
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}), now: () => t++ });
    await q.add([{ ...SHIFT, answer: "Days" }], { owner: OWNER });
    await q.add([SHIFT], { owner: null }); // newer, given signed out
    await q.adopt(OWNER);
    expect((await q.read()).map((e) => `${e.owner}:${e.answer}`)).toEqual([`${OWNER}:Nights`]);
  });
});

describe("poison answers (review S5)", () => {
  it("a piece the app refuses is split until the bad answer is alone: it's refused, every other one saved", async () => {
    const answers = Array.from({ length: 7 }, (_, i) => ({ question_key: `q${i}`, answer: i === 4 ? "BAD" : `a${i}` }));
    const calls = [];
    const out = await saveInChunks(answers, async (chunk) => {
      calls.push(chunk.length);
      return chunk.some((a) => a.answer === "BAD") ? "refused" : true;
    });
    expect(out.saved).toBe(6);
    expect(out.failed).toEqual([]);
    expect(out.refused.map((a) => a.question_key)).toEqual(["q4"]);
    expect(calls.length).toBeLessThanOrEqual(7);
  });

  it("not now (signed out, offline, too many) is never 'refused'", () => {
    for (const st of [401, 403, 408, 429, 500, 503]) expect(refusedStatus(st)).toBe(false);
    for (const st of [400, 413, 422]) expect(refusedStatus(st)).toBe(true);
  });

  it("flush drops a refused answer (counted) and keeps sending the rest", async () => {
    const q = createAnswerQueue({ storage: disk(), save: async () => ({ saved: 1, refused: [TOOL.question_key] }) });
    await q.add([SHIFT, TOOL], { owner: OWNER });
    expect(await q.flush(OWNER)).toEqual({ sent: 1, left: 0, dropped: 1, stale: 0 });
    expect(await q.read()).toEqual([]);
  });

  it("a question's key is never longer than the app takes", async () => {
    const q = createAnswerQueue({ storage: disk(), save: async () => ({}) });
    await q.add([{ question_key: "k".repeat(400), question_text: "Long?", answer: "Yes" }], { owner: OWNER });
    expect((await q.read())[0].question_key).toHaveLength(KEY_MAX);
  });
});

describe("re-check: a dead session never owns the queue", () => {
  it("the account owns answers only while its session is still held (signed in, or a refresh to come back with)", () => {
    expect(ownerFrom({ je_email: "Wren@Example.com", je_token: "t" })).toBe(OWNER);
    // Token expired, refresh still held: only offline, still the account's.
    expect(ownerFrom({ je_email: OWNER, je_refresh: "r" })).toBe(OWNER);
    // A 401 / revoke removed the session but left the email: no one's (signed out).
    expect(ownerFrom({ je_email: OWNER })).toBeNull();
    expect(ownerFrom({})).toBeNull();
  });
});

describe("re-check: a waiting answer never overwrites a newer one from another computer", () => {
  it("flush skips and drops an entry older than the app's answer for that question; sends the rest", async () => {
    const save = vi.fn(async () => ({ saved: 1 }));
    const at = Date.parse("2026-12-11T10:00:00Z");
    const q = createAnswerQueue({ storage: disk(), save, now: () => at });
    await q.add([{ question_key: "desired salary", question_text: "Desired salary?", answer: "80k" }, TOOL], { owner: OWNER });
    const held = [{ question_key: "desired salary", answer: "95k", updated_at: "2026-12-11T11:00:00+00:00" }, { question_key: TOOL.question_key, answer: "Hammer", updated_at: "2026-12-11T09:00:00+00:00" }];
    expect(await q.flush(OWNER, { held })).toEqual({ sent: 1, left: 0, dropped: 0, stale: 1 });
    expect(save.mock.calls[0][0].map((a) => a.question_key)).toEqual([TOOL.question_key]);
    expect(await q.read()).toEqual([]);
  });

  it("the same after Add (adopted answers go through the same check)", async () => {
    const save = vi.fn(async () => ({ saved: 1 }));
    const at = Date.parse("2026-12-11T10:00:00Z");
    const q = createAnswerQueue({ storage: disk(), save, now: () => at });
    await q.add([{ question_key: "desired salary", question_text: "Desired salary?", answer: "80k" }], { owner: null });
    await q.adopt(OWNER);
    const out = await q.flush(OWNER, { held: [{ question_key: "desired salary", answer: "95k", updated_at: "2026-12-11T11:00:00+00:00" }] });
    expect(out).toMatchObject({ sent: 0, stale: 1 });
    expect(save).not.toHaveBeenCalled();
  });
});

describe("074 C: profile answers given signed out", () => {
  const LINKEDIN = { question_key: "profile:linkedin_url", question_text: "LinkedIn Profile", answer: "https://www.linkedin.example/in/wren", value: "https://www.linkedin.example/in/wren" };
  const RELOCATE = { question_key: "profile:willing_to_relocate", question_text: "Willing to relocate?", answer: "true", value: true };

  it("fill the profile's box signed out, never as an answer", async () => {
    const q = createAnswerQueue({ storage: disk(), save: vi.fn() });
    await q.add([LINKEDIN, RELOCATE, TOOL], { owner: null });
    const copy = signedOutCopy(await q.read());
    expect(copy.profile).toEqual({ linkedin_url: LINKEDIN.value, willing_to_relocate: true });
    expect(copy.answers.map((a) => a.question_key)).toEqual([TOOL.question_key]);
  });

  it("never over the account's own profile value", () => {
    const entries = [{ ...LINKEDIN, owner: OWNER, at: 1 }];
    const copy = mergeQueued({ profile: { linkedin_url: "https://kept.example" }, answers: [] }, entries, OWNER);
    expect(copy.profile.linkedin_url).toBe("https://kept.example");
  });

  it("the card names each one, newest per question", async () => {
    let t = 1;
    const q = createAnswerQueue({ storage: disk(), save: vi.fn(), now: () => t++ });
    await q.add([LINKEDIN], { owner: null });
    await q.add([TOOL], { owner: null });
    await q.add([{ ...LINKEDIN, answer: "https://www.linkedin.example/in/wren-2", value: "https://www.linkedin.example/in/wren-2" }], { owner: null });
    await q.add([SHIFT], { owner: OWNER }); // the account's own: not on the card
    expect(ownerlessList(await q.read())).toEqual([
      { question_text: "Which tool do you use most?", answer: "Torque wrench", profile: false },
      // 079 A: the card says it goes to the profile.
      { question_text: "LinkedIn Profile", answer: "https://www.linkedin.example/in/wren-2", profile: true },
    ]);
  });

  it("Add: profile answers go to the profile (typed values kept), the rest to the answers; a failed profile save stays", async () => {
    const save = vi.fn(async (answers) => ({ saved: answers.length }));
    const saveProfile = vi.fn(async () => ({ error: "Couldn't save your profile" }));
    const q = createAnswerQueue({ storage: disk(), save, saveProfile });
    await q.add([LINKEDIN, RELOCATE, TOOL], { owner: null });
    await q.adopt(OWNER);
    expect(await q.flush(OWNER)).toMatchObject({ sent: 1, left: 2 });
    expect(save).toHaveBeenCalledWith([{ question_key: TOOL.question_key, question_text: TOOL.question_text, answer: TOOL.answer }]);
    expect(saveProfile).toHaveBeenCalledWith({ linkedin_url: LINKEDIN.value, willing_to_relocate: true });
    saveProfile.mockResolvedValue({ ok: true });
    expect(await q.flush(OWNER)).toMatchObject({ sent: 2, left: 0 });
    expect(save).toHaveBeenCalledTimes(1); // never a profile key sent as an answer
  });
});
