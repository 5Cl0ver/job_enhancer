// Spec 060 (PR B): quick cards. The questions a fill leaves for the user,
// with a hint from their own kept answers (no network); the suggest client
// (personal questions never sent, off = no request, one request a step, any
// failure is silence); which rows get a card and what a tap sends; the
// deck's place and keys. Invented people only.
import { describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { panelSource } from "../src/autofill/fillRecord.js";
import { createSession } from "../src/autofill/session.js";
import { SUGGEST_MAX, askable, createSuggester, looksPersonal } from "../src/background/suggest.js";
import { buildCards, cardMode, deckReducer, hintLine, keyAction, sameChoice, sureCards, toAsk, viaOf } from "../panel/src/lib/quickCards.ts";

const VALUES = profileValues({ first_name: "Wren", last_name: "Calloway", phone: "555-010-4477" }, "wren@example.com");
const page = (html, url = "https://jobs.larkhollow.example/apply/3") => {
  const w = new Window({ url });
  w.document.body.innerHTML = `<form>${html}</form>`;
  return w.document;
};
const select = (id, label, options) => `<label for="${id}">${label}</label><select id="${id}"><option value="">Please select</option>${options.map((o) => `<option>${o}</option>`).join("")}</select>`;
const text = (id, label) => `<label for="${id}">${label}</label><input id="${id}">`;
const VETERAN = { question_key: "@sensitive_veteran", question_text: "Are you a protected veteran?", answer: "I am not a protected veteran", options: ["I am a protected veteran", "I am not a protected veteran"] };
const WEEKENDS = { question_key: "are you able to work weekends regularly", question_text: "Are you able to work weekends regularly?", answer: "Yes", options: ["Yes", "No"] };

function session(html, saved = []) {
  const doc = page(html);
  const sent = [];
  const s = createSession({
    doc,
    send: async (msg) => {
      sent.push(msg);
      return { ok: true };
    },
    visible: () => true,
    userEdited: () => false,
  });
  return { doc, s, sent, fill: () => s.fillKnown({ values: VALUES, answers: saved, taught: [] }) };
}
const needOf = (s, label) => s.report().need_you.find((n) => n.label === label);

describe("a local hint, from the user's own kept answers (no network)", () => {
  it("a kept answer no choice here matches: the hint is that answer, with the question it answered", async () => {
    const { s, doc, fill } = session(select("vet", "Veteran status", ["I am a veteran", "I am not a veteran"]), [VETERAN]);
    await fill();
    expect(doc.getElementById("vet").selectedIndex).toBe(0); // nothing written
    expect(needOf(s, "Veteran status")).toMatchObject({
      reason: "no_option_match",
      personal: true,
      own_ok: true,
      hint: { how: "kept", answer: "I am not a protected veteran", question: "Are you a protected veteran?" },
    });
  });

  it("a near wording of a kept question: the hint is its answer with the old question, never filled", async () => {
    const { s, doc, fill } = session(select("wk", "Are you able to work weekends?", ["Yes", "No"]), [WEEKENDS]);
    await fill();
    expect(doc.getElementById("wk").selectedIndex).toBe(0);
    expect(needOf(s, "Are you able to work weekends?")).toMatchObject({
      reason: "unknown",
      personal: false,
      hint: { how: "near", answer: "Yes", question: "Are you able to work weekends regularly?" },
    });
  });

  it("a new question has no hint; every row says whether it is personal", async () => {
    const { s, fill } = session(text("sch", "What is your preferred work schedule?") + select("sp", "Will you now or in the future require sponsorship?", ["Yes", "No"]) + select("g", "Gender", ["Man", "Woman"]), []);
    await fill();
    const plain = needOf(s, "What is your preferred work schedule?");
    expect(plain.personal).toBe(false);
    expect(plain.hint).toBeUndefined();
    expect(plain.own_ok).toBeUndefined();
    for (const label of ["Will you now or in the future require sponsorship?", "Gender"]) expect(needOf(s, label)).toMatchObject({ personal: true, own_ok: true });
  });
});

describe("a card's tap on a personal question: that very choice, kept as the user's own", () => {
  it("fills the tapped choice, keeps it under the status and under the very question, and the next fill needs no tap", async () => {
    const html = select("vet", "Veteran status", ["I am a veteran", "I am not a veteran"]);
    const { s, doc, sent, fill } = session(html, [VETERAN]);
    await fill();
    const need = needOf(s, "Veteran status");
    const r = await s.fix(need.id, "I am not a veteran", { own: true, via: "hint" });
    expect(r.ok).toBe(true);
    expect(doc.getElementById("vet").selectedOptions[0].textContent).toBe("I am not a veteran");
    const kept = sent.filter((m) => m.type === "saveCustomAnswers").flatMap((m) => m.answers);
    expect(kept.map((a) => a.question_key).sort()).toEqual(["@own:veteran status", "@sensitive_veteran"]);
    for (const a of kept) expect(a).toMatchObject({ answer: "I am not a veteran", options: ["I am a veteran", "I am not a veteran"], widget: "select" });
    expect(s.report().need_you).toEqual([]);
    // The fill record: answered in the panel from the user's earlier answer; never a value.
    expect(s.fillOutcomes()).toEqual([{ meaning: "veteran", widget: "select", source: "learned", outcome: "left_no_answer", reason_code: "answered_in_panel" }]);

    // Next visit: the kept answers fill it — and this very question's own
    // answer still does after another site's wording became the status answer.
    for (const answers of [kept, [VETERAN, kept.find((a) => a.question_key.startsWith("@own:"))]]) {
      const next = session(html, answers);
      await next.fill();
      expect(next.doc.getElementById("vet").selectedOptions[0].textContent).toBe("I am not a veteran");
      expect(next.s.report().need_you).toEqual([]);
    }
  });

  it("only a choice saying exactly that: a near word never picks a self-identification choice", async () => {
    const { s, doc, sent, fill } = session(select("vet", "Veteran status", ["I am a veteran", "I am not a veteran"]), [VETERAN]);
    await fill();
    const need = needOf(s, "Veteran status");
    for (const near of ["not a veteran", "veteran", "No"]) expect((await s.fix(need.id, near, { own: true })).ok).toBe(false);
    expect(doc.getElementById("vet").selectedIndex).toBe(0);
    expect(sent.filter((m) => m.type === "saveCustomAnswers")).toEqual([]);
  });

  it("`own` means nothing on an everyday question, and a secret box is never answered from a card", async () => {
    const { s, sent, fill } = session(select("wk", "Can you work weekends?", ["Yes", "No"]) + text("code", "Enter the verification code"), []);
    await fill();
    const need = needOf(s, "Can you work weekends?");
    expect((await s.fix(need.id, "Yes", { own: true, via: "ai" })).ok).toBe(true);
    const kept = sent.filter((m) => m.type === "saveCustomAnswers").flatMap((m) => m.answers);
    expect(kept.map((a) => a.question_key)).toEqual(["can you work weekends"]);
    // From an AI suggestion: the record says so.
    expect(s.fillOutcomes().find((b) => b.source === "ai")).toMatchObject({ outcome: "left_no_answer", reason_code: "answered_in_panel" });
    const code = s.scan().find((f) => /code/i.test(f.question));
    expect(await s.fix(code.id, "123456", { own: true })).toMatchObject({ ok: false, reason: "secret" });
  });

  it("a tap the site re-writes comes back with what the re-check found, so the card can say so", async () => {
    const { s, doc, fill } = session(text("sch", "What is your preferred work schedule?"), []);
    const box = doc.getElementById("sch");
    box.addEventListener("input", () => (box.value = box.value.toUpperCase()));
    await fill();
    const r = await s.fix(needOf(s, "What is your preferred work schedule?").id, "Weekdays");
    expect(r).toMatchObject({ ok: true, verify: "changed" });
    expect(s.report().entries[0]).toMatchObject({ verify: "changed", unsure: true });
  });

  it("where a panel answer came from, for the record", () => {
    expect([panelSource("ai"), panelSource("hint"), panelSource(""), panelSource("anything")]).toEqual(["ai", "learned", "none", "none"]);
  });
});

describe("the suggest client", () => {
  const q = (id, question, options = [], personal = false) => ({ id, question, options, widget: "select", personal });
  const make = (answer, on = true) => {
    const post = vi.fn(async (body) => (typeof answer === "function" ? answer(body) : answer));
    const s = createSuggester({ isOn: async () => on, post, wait: async () => {}, debounceMs: 0 });
    return { s, post };
  };

  it("personal questions are never sent: by the page reader's mark, and by their own words", () => {
    const sent = askable([
      q("1", "Can you travel for work?", ["Yes", "No"]),
      q("2", "Veteran status", ["Yes", "No"], true), // marked personal
      { id: "3", question: "Which shift do you prefer?", options: [] }, // not marked either way: an older page reader
      q("4", "Are you a protected veteran?"), // marked wrong: its words say it
      q("5", "Desired salary"),
      q("6", "Will you require sponsorship?"),
      q("7", "Please select", ["Male", "Female"]),
      q("8", "Enter the code we sent"),
      q("9", "Signature"),
      q("10", "Date"),
      q("11", "Do you need any accommodation?"),
      q("12", "Pick one", ["x".repeat(121)]), // a choice too long to send whole
      q("13", "Can you travel for work?", ["Yes", "No"]), // the same question again
    ]);
    expect(sent.map((x) => x.id)).toEqual(["1"]);
    expect(sent[0]).toEqual({ id: "1", question: "Can you travel for work?", options: ["Yes", "No"], widget: "select" });
    expect(looksPersonal("How many years have you driven a forklift?")).toBe(false);
    expect(looksPersonal("")).toBe(true);
  });

  it("at most 20 questions a request", () => {
    expect(askable(Array.from({ length: 30 }, (_, i) => q(String(i), `Everyday question number ${i}?`)))).toHaveLength(SUGGEST_MAX);
  });

  it("Smart boost off: no request at all", async () => {
    const { s, post } = make({ available: true, suggestions: [] }, false);
    expect(await s.ask(1, [q("a", "Can you travel for work?")])).toEqual({ on: false, suggestions: {} });
    expect(post).not.toHaveBeenCalled();
  });

  it("one request a step: the same questions again, or fewer once some are answered, ask nothing new", async () => {
    const { s, post } = make((body) => ({ available: true, suggestions: body.questions.filter((x) => x.id === "a").map((x) => ({ id: x.id, answer: "Yes", from_question: "Willing to travel?", from_answer: "Yes", source: "answer", confidence: "high" })) }));
    const all = [q("a", "Can you travel for work?", ["Yes", "No"]), q("b", "Which shift do you prefer?")];
    const first = await s.ask(1, all, "jobs.example.com");
    expect(first).toEqual({ on: true, suggestions: { a: { answer: "Yes", from_question: "Willing to travel?", from_answer: "Yes", source: "answer", confidence: "high" } } });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toEqual({ host: "jobs.example.com", questions: all.map(({ personal, ...rest }) => rest) });
    await s.ask(1, all);
    expect((await s.ask(1, [all[1]])).suggestions).toEqual({});
    // The same question under another box id (the step drawn again): still known.
    expect((await s.ask(1, [q("z", "Can you travel for work?", ["Yes", "No"])])).suggestions.z.answer).toBe("Yes");
    expect(post).toHaveBeenCalledTimes(1);
    // Another tab is another application.
    await s.ask(2, all);
    expect(post).toHaveBeenCalledTimes(2);
    s.forget(1);
    await s.ask(1, all);
    expect(post).toHaveBeenCalledTimes(3);
  });

  it("asks made close together are sent once", async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const post = vi.fn(async () => ({ available: true, suggestions: [] }));
    const s = createSuggester({ isOn: async () => true, post, wait: () => gate });
    const a = s.ask(1, [q("a", "Can you travel for work?")]);
    const b = s.ask(1, [q("a", "Can you travel for work?"), q("b", "Which shift do you prefer?")]);
    release();
    await Promise.all([a, b]);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0].questions.map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("a failure, a cap or 'off' is silence, and is not asked again", async () => {
    for (const answer of [null, { available: false, reason: "unavailable", suggestions: [] }, () => Promise.reject(new Error("offline"))]) {
      const { s, post } = make(answer);
      expect(await s.ask(1, [q("a", "Can you travel for work?")])).toEqual({ on: true, suggestions: {} });
      await s.ask(1, [q("a", "Can you travel for work?")]);
      expect(post).toHaveBeenCalledTimes(1);
    }
    const off = make({ available: false, reason: "off", suggestions: [] });
    expect(await off.s.ask(1, [q("a", "Can you travel for work?")])).toEqual({ on: false, suggestions: {} });
  });

  it("an answer that isn't one of the question's choices, or is for a question never asked, is dropped", async () => {
    const { s } = make({
      available: true,
      suggestions: [
        { id: "a", answer: "Sometimes", from_question: "x", from_answer: "y", confidence: "high" },
        { id: "nope", answer: "Yes", from_question: "x", from_answer: "y" },
        { id: "b", answer: "Mornings", from_question: "Which shift?", from_answer: "Mornings", confidence: "weird" },
      ],
    });
    const out = await s.ask(1, [q("a", "Can you travel for work?", ["Yes", "No"]), q("b", "Preferred schedule?")]);
    expect(out.suggestions).toEqual({ b: { answer: "Mornings", from_question: "Which shift?", from_answer: "Mornings", source: "answer", confidence: "medium" } });
  });
});

describe("cards", () => {
  const need = (over) => ({ id: "f1", frameId: 0, label: "Can you work weekends?", kind: "select", reason: "unknown", options: ["Please select", "Yes", "No"], personal: false, ...over });

  it("which rows get a card", () => {
    expect(cardMode(need({}))).toBe("answer");
    expect(cardMode(need({ kind: "text", options: [] }))).toBe("answer");
    expect(cardMode(need({ reason: "no_data", key: "phone", kind: "text" }))).toBe("profile");
    expect(cardMode(need({ reason: "sensitive", own_ok: true, personal: true }))).toBe("own");
    expect(cardMode(need({ reason: "no_option_match", only_you: true, own_ok: true, personal: true }))).toBe("own");
    // A personal question with no choices to tap, or one nobody may answer from the panel: on the page.
    expect(cardMode(need({ reason: "sensitive", own_ok: true, options: [] }))).toBeNull();
    expect(cardMode(need({ reason: "sensitive" }))).toBeNull();
    for (const reason of ["secret", "consent", "essay", "check_entry", "add_entries", "choose_files", "not_added"]) expect(cardMode(need({ reason }))).toBeNull();
    expect(cardMode(need({ kind: "file", reason: "no_data" }))).toBeNull();
  });

  it("a hint marks the choice that says exactly it, never a near one", () => {
    const [near] = buildCards([need({ hint: { how: "near", answer: "yes", question: "Are you able to work weekends?" } })]);
    expect(near).toMatchObject({ mode: "answer", choices: ["Yes", "No"], pick: "Yes", hint: { how: "near" } });
    expect(hintLine(near.hint)).toBe("From your answer to “Are you able to work weekends?”");
    expect(viaOf(near, "Yes")).toBe("hint");
    expect(viaOf(near, "No")).toBeUndefined();
    const [kept] = buildCards([need({ label: "Veteran status", options: ["I am a veteran", "I am not a veteran"], reason: "no_option_match", own_ok: true, personal: true, hint: { how: "kept", answer: "I am not a protected veteran" } })]);
    expect(kept).toMatchObject({ mode: "own", pick: null });
    expect(hintLine(kept.hint)).toBe("You answered “I am not a protected veteran” before");
    expect(sameChoice(["Yes, up to 25%", "No"], "Yes")).toBeNull();
  });

  it("an AI suggestion: only on a plain card with no hint of its own, only one of its choices; a local hint wins", () => {
    const s = { answer: "Yes", from_question: "Willing to work weekends?", from_answer: "Yes", source: "answer", confidence: "high" };
    const [c] = buildCards([need({})], { "0:f1": s });
    expect(c).toMatchObject({ pick: "Yes", hint: { how: "ai", sure: true, question: "Willing to work weekends?" } });
    expect(hintLine(c.hint)).toBe("Suggested from your answer to “Willing to work weekends?”");
    expect(viaOf(c, "Yes")).toBe("ai");
    expect(buildCards([need({})], { "0:f1": { ...s, answer: "Maybe" } })[0].hint).toBeNull();
    expect(buildCards([need({ hint: { how: "near", answer: "No" } })], { "0:f1": s })[0]).toMatchObject({ pick: "No", hint: { how: "near" } });
    // Never on a personal question, a profile box, or a row an older page reader didn't mark.
    for (const over of [{ personal: true }, { personal: undefined }, { reason: "sensitive", own_ok: true, personal: true }, { reason: "no_data", key: "willing_to_relocate" }]) {
      expect(buildCards([need(over)], { "0:f1": s })[0].hint).toBeNull();
    }
  });

  it("what is asked of the AI: plain cards, not personal, with no hint", () => {
    const cards = buildCards([
      need({ id: "a" }),
      need({ id: "b", personal: true }),
      need({ id: "c", personal: undefined }),
      need({ id: "d", hint: { how: "near", answer: "Yes" } }),
      need({ id: "e", reason: "sensitive", own_ok: true, personal: true }),
      need({ id: "f", reason: "no_data", key: "phone", kind: "text" }),
      need({ id: "g", reason: "essay", kind: "textarea" }),
    ]);
    expect(toAsk(cards)).toEqual([{ id: "0:a", question: "Can you work weekends?", options: ["Yes", "No"], widget: "select", personal: false }]);
  });

  it("'Use all' takes only sure suggestions: never a local hint, never a medium one", () => {
    const s = (confidence) => ({ answer: "Yes", from_question: "q", from_answer: "Yes", source: "answer", confidence });
    const cards = buildCards([need({ id: "a" }), need({ id: "b" }), need({ id: "c", hint: { how: "near", answer: "Yes" } }), need({ id: "d" })], { "0:a": s("high"), "0:b": s("medium") });
    expect(sureCards(cards).map((c) => c.key)).toEqual(["0:a"]);
  });

  it("the deck stays on its card; when that one is answered, the next takes its place", () => {
    let d = deckReducer({ key: null, index: 0 }, { type: "sync", keys: ["a", "b", "c"] });
    expect(d).toEqual({ key: "a", index: 0 });
    d = deckReducer(d, { type: "next", keys: ["a", "b", "c"] });
    expect(d).toEqual({ key: "b", index: 1 });
    // "a" was answered in the list below: still on "b".
    d = deckReducer(d, { type: "sync", keys: ["b", "c"] });
    expect(d).toEqual({ key: "b", index: 0 });
    // "b" answered on the card: "c" is next.
    d = deckReducer(d, { type: "sync", keys: ["c"] });
    expect(d).toEqual({ key: "c", index: 0 });
    expect(deckReducer(d, { type: "next", keys: ["c"] })).toBe(d);
    expect(deckReducer({ key: "a", index: 0 }, { type: "prev", keys: ["a", "b", "c"] })).toEqual({ key: "c", index: 2 });
    expect(deckReducer(d, { type: "sync", keys: [] })).toEqual({ key: null, index: 0 });
  });

  it("keys: 1-9 pick a choice button, → skips, never while typing", () => {
    const [c] = buildCards([need({})]);
    expect(keyAction({ key: "2" }, c, false, 2)).toEqual({ type: "pick", value: "No" });
    expect(keyAction({ key: "3" }, c, false, 2)).toBeNull();
    expect(keyAction({ key: "1" }, c, false, 0)).toBeNull(); // a long list: its search box, no numbers
    expect(keyAction({ key: "ArrowRight" }, c, false, 2)).toEqual({ type: "skip" });
    expect(keyAction({ key: "1" }, c, true, 2)).toBeNull();
    expect(keyAction({ key: "ArrowRight" }, c, true, 2)).toBeNull();
    expect(keyAction({ key: "1", ctrlKey: true }, c, false, 2)).toBeNull();
    expect(keyAction({ key: "1" }, null, false, 2)).toBeNull();
  });
});
