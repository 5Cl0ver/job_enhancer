// Spec 087 PR 4, learning (T402 T403 T404 T405 T406 T408): read-back learns
// only what the user did (never a site default, never Job Catcher's own
// fill, never a hidden or secret box); learnings wait in the background's
// session storage, so a content script orphaned by an update loses nothing;
// "Use it" says whether the card was the AI's and what it showed; the
// review rows carry their pair, a box fingerprint and their source; a row
// a "same" link filled can be undone; a changed answer offers "Use this new
// answer everywhere?" or "Update your profile?", never by itself. Invented
// people only.
import { describe, expect, it, vi } from "vitest";
import { readBack, trivialAnswer } from "../src/autofill/readBack.js";
import { LEARN_KEY, MAX_TRIES, createLearnQueue, pushLearnings, routeOf } from "../src/background/learnQueue.js";
import { onceVerdictBody, cardOf } from "../src/autofill/answerOnce.js";
import { SOURCES, sourceOf } from "../src/autofill/fillRecord.js";
import { logBox, createReviewLog, serverVerdict } from "../src/background/reviewLog.js";
import { reviewBoxes } from "../src/autofill/reviewSnap.js";
import { answerOffer, sameLinkFor } from "../panel/src/lib/sources.ts";

/** chrome.storage.session, in memory. */
function memory() {
  const data = {};
  return {
    data,
    get: async (k) => {
      if (k == null) return { ...data };
      const keys = Array.isArray(k) ? k : [k];
      return Object.fromEntries(keys.filter((x) => x in data).map((x) => [x, structuredClone(data[x])]));
    },
    set: async (o) => Object.assign(data, structuredClone(o)),
    remove: async (k) => {
      for (const x of Array.isArray(k) ? k : [k]) delete data[x];
    },
  };
}

const box = (over = {}) => ({
  id: "b1",
  question: "Where would you be able to work from?",
  kind: "text",
  options: [],
  now: "Anywhere in the Pacific Northwest",
  atLoad: "",
  filled: null,
  touched: true,
  hidden: false,
  secret: false,
  link: false,
  ...over,
});

// ── T402: read-back ─────────────────────────────────────────────────────
describe("read-back learns only what the user did (T402)", () => {
  it("a missed box the user typed in is a typed learning", () => {
    expect(readBack([box()])).toEqual([
      { type: "typed", question: "Where would you be able to work from?", kind: "text", options: [], value: "Anywhere in the Pacific Northwest" },
    ]);
  });

  it("skips untouched boxes, site defaults, Job Catcher's own fills, hidden and secret boxes", () => {
    const skipped = [
      box({ touched: false }),
      box({ atLoad: "Anywhere in the Pacific Northwest" }), // the site's default
      box({ filled: "Anywhere in the Pacific Northwest" }), // ours, left as it was
      box({ hidden: true }),
      box({ secret: true }),
      box({ now: "" }),
      box({ question: "" }),
    ];
    expect(readBack(skipped)).toEqual([]);
  });

  it("a trivial answer (Yes / No, 3 characters or fewer) never makes a link", () => {
    for (const v of ["Yes", "no", "N/A", "abc", "  y  "]) {
      expect(trivialAnswer(v)).toBe(true);
      expect(readBack([box({ now: v })])).toEqual([]);
    }
    expect(trivialAnswer("Portland")).toBe(false);
  });

  it("a box a 'same' link filled that the user changed is an edit, with no value", () => {
    const out = readBack([box({ link: true, filled: "Yes", now: "No", kind: "radio", options: ["Yes", "No"] })]);
    expect(out).toEqual([{ type: "edited", question: "Where would you be able to work from?" }]);
  });

  it("a link fill left as it was says nothing", () => {
    expect(readBack([box({ link: true, filled: "Yes", now: "yes " })])).toEqual([]);
  });
});

// ── T403: the learn queue ───────────────────────────────────────────────
describe("learnings survive an orphaned content script (T403)", () => {
  it("each kind goes to its own route", () => {
    expect(routeOf({ type: "typed" })).toBe("/v1/answers/answer-once/typed");
    expect(routeOf({ type: "edited" })).toBe("/v1/answers/answer-once/edited");
    expect(routeOf({ type: "verdict" })).toBe("/v1/answers/answer-once/verdict");
    expect(routeOf({ type: "update" })).toBe("/v1/answers/answer-once/update-answer");
    expect(routeOf({ type: "anything else" })).toBe(null);
  });

  it("a pushed learning is kept in session storage until the app took it", async () => {
    const storage = memory();
    const post = vi.fn(async () => null); // the server asleep
    const q = createLearnQueue({ storage, post, now: () => 1 });
    await q.push([{ type: "typed", question: "Where would you be able to work from?", kind: "text", options: [], value: "Anywhere in the Pacific Northwest" }], { site: "jobs.alpha.example" });
    await q.flush();
    expect(post).toHaveBeenCalledTimes(1);
    expect(storage.data[LEARN_KEY]).toHaveLength(1);
    expect(storage.data[LEARN_KEY][0].tries).toBe(1);
  });

  it("the background flushes what an orphaned copy pushed before it died", async () => {
    const storage = memory();
    // The content script pushed, then its extension updated away.
    const first = createLearnQueue({ storage, post: async () => null, now: () => 1 });
    await first.push([{ type: "edited", question: "Are you open to relocating?" }], {});
    // The service worker restarts: a fresh queue on the same storage.
    const posted = [];
    const again = createLearnQueue({ storage, post: async (path, body) => (posted.push([path, body]), { ok: true }), now: () => 2 });
    await again.flush();
    expect(posted).toEqual([["/v1/answers/answer-once/edited", { question: "Are you open to relocating?" }]]);
    expect(storage.data[LEARN_KEY] || []).toEqual([]);
  });

  it("a learning that keeps failing is dropped after a few tries", async () => {
    const storage = memory();
    const q = createLearnQueue({ storage, post: async () => null, now: () => 1 });
    await q.push([{ type: "edited", question: "Are you open to relocating?" }], {});
    for (let i = 0; i < MAX_TRIES + 1; i++) await q.flush();
    expect(storage.data[LEARN_KEY] || []).toEqual([]);
  });

  it("the same learning twice waits once", async () => {
    const storage = memory();
    const q = createLearnQueue({ storage, post: async () => null, now: () => 1 });
    const item = { type: "edited", question: "Are you open to relocating?" };
    await q.push([item], {});
    await q.push([item], {});
    expect(storage.data[LEARN_KEY]).toHaveLength(1);
  });

  it("the typed value and the question are capped; unknown kinds are dropped", async () => {
    const storage = memory();
    const q = createLearnQueue({ storage, post: async () => null, now: () => 1 });
    await q.push([{ type: "typed", question: "Q".repeat(900), kind: "text", options: [], value: "v".repeat(5000) }, { type: "steal", value: "x" }], {});
    const [kept] = storage.data[LEARN_KEY];
    expect(storage.data[LEARN_KEY]).toHaveLength(1);
    expect(kept.body.question.length).toBeLessThanOrEqual(300);
    expect(kept.body.value.length).toBeLessThanOrEqual(2000);
  });

  it("the content side never throws when its extension is gone", async () => {
    const dead = () => {
      throw new Error("Extension context invalidated.");
    };
    await expect(pushLearnings(dead, [{ type: "edited", question: "Q?" }], {})).resolves.toBe(false);
    const live = vi.fn(async () => ({ ok: true }));
    await expect(pushLearnings(live, [{ type: "edited", question: "Q?" }], { site: "a.example" })).resolves.toBe(true);
    expect(live).toHaveBeenCalledWith({ type: "learnPush", items: [{ type: "edited", question: "Q?" }], site: "a.example" });
    await expect(pushLearnings(live, [], {})).resolves.toBe(false);
  });
});

// ── T404: Use it says what the card was ─────────────────────────────────
describe("a card's verdict (T404)", () => {
  const d = { decision: "card", field_key: "custom.k1", value: "Yes", score: 0.42, source: "ai", from: { site: "jobs.alpha.example", wording: "Are you open to relocating?", answered_at: "2026-12-01T10:00:00Z" } };

  it("the card keeps its likeness and whether the AI raised it", () => {
    expect(cardOf(d)).toMatchObject({ field_key: "custom.k1", score: 0.42, from_ai: true, wording: "Are you open to relocating?" });
    expect(cardOf({ ...d, source: "rules" }).from_ai).toBe(false);
  });

  it("Use it sends same by you, with the past wording, the likeness and from_ai", () => {
    const card = cardOf(d);
    expect(onceVerdictBody(card, "same", "Would you consider moving to another city?")).toEqual({
      type: "answerOnceVerdict",
      question: "Would you consider moving to another city?",
      field_key: "custom.k1",
      verdict: "same",
      from_ai: true,
      score: 0.42,
      past_wording: "Are you open to relocating?",
    });
  });

  it("never a value", () => {
    const body = onceVerdictBody(cardOf(d), "different", "Would you move?");
    expect(JSON.stringify(body)).not.toContain('"Yes"');
  });
});

// ── T406: the review rows ────────────────────────────────────────────────
describe("review rows carry their pair, fingerprint and source (T406)", () => {
  const raw = {
    id: "pt",
    question: "Can you work PST business hours?",
    kind: "radio",
    value: "Yes",
    source: "learned",
    layer: "meaning",
    origin: { kind: "your_answer", site: "jobs.alpha.example", answered_at: "2026-12-03T10:00:00Z" },
    pair: { field_key: "custom.k1", wording: "Are you comfortable working Pacific hours?" },
  };

  it("logBox keeps the pair, a fingerprint and the source", () => {
    const b = logBox(raw, 0);
    expect(b.pair).toEqual({ field_key: "custom.k1", wording: "Are you comfortable working Pacific hours?" });
    expect(b.source).toBe("learned");
    expect(b.fp).toMatch(/^[0-9a-f]{8}$/);
    expect(logBox({ ...raw, id: "other" }, 0).fp).toBe(b.fp); // same question + kind
    expect(logBox({ ...raw, kind: "text" }, 0).fp).not.toBe(b.fp);
  });

  it("a bad pair is dropped", () => {
    expect(logBox({ ...raw, pair: { field_key: "DROP TABLE", wording: 3 } }, 0).pair).toBeUndefined();
  });

  it("the frame's snapshot hands on the fill entry's pair and the profile key", () => {
    const fields = [
      { id: "pt", question: raw.question, kind: "radio", hints: {} },
      { id: "ph", question: "Phone", kind: "text", hints: {} },
    ];
    const entries = {
      pt: { value: "Yes", source: "learned", origin: raw.origin, once: { field_key: "custom.k1", wording: "Are you comfortable working Pacific hours?", value: "Yes" } },
      ph: { value: "503-555-0100", source: "profile" },
    };
    const got = reviewBoxes(fields, {
      read: (f) => ({ pt: "Yes", ph: "503-555-0199" })[f.id],
      filledEntry: (id) => entries[id],
      secret: () => false,
      sensitive: () => false,
      profileKey: (f) => (f.id === "ph" ? "phone" : null),
    });
    expect(got[0].pair).toEqual({ field_key: "custom.k1", wording: "Are you comfortable working Pacific hours?" });
    expect(got[0]).not.toHaveProperty("pair.value");
    expect(got[1].profile_key).toBe("phone");
    expect(got[1].changed).toBe(true);
  });

  it("Right / Not the same go to the app as the user's word on the pair", async () => {
    const storage = memory();
    const log = createReviewLog({ storage, now: () => 10 });
    await log.note(3, { url: "https://jobs.beta.example/apply", boxes: [raw] });
    const b = await log.verdict(3, { page: 1, id: "pt", frame: 0 }, "not_same");
    expect(serverVerdict(b, "not_same", "jobs.beta.example")).toEqual({
      type: "verdict",
      question: "Can you work PST business hours?",
      field_key: "custom.k1",
      verdict: "different",
      by: "you",
      site: "jobs.beta.example",
      past_wording: "Are you comfortable working Pacific hours?",
    });
    expect(serverVerdict({ ...b, pair: undefined }, "right", "x")).toBe(null);
  });

  it("a row a 'same' link filled says so, with its pair", () => {
    const pairs = [
      { id: "p1", question: "Can you work PST  business hours?", field_key: "custom.k1", verdict: "same", by: "you", updated_at: "2026-12-05T10:00:00Z" },
      { id: "p2", question: "Other?", field_key: "custom.k2", verdict: "same", by: "you", updated_at: "2026-12-05T10:00:00Z" },
    ];
    const row = { question: "can you work pst business hours?", origin: { kind: "profile" }, empty: false };
    expect(sameLinkFor(row, pairs)?.id).toBe("p1");
    expect(sameLinkFor({ ...row, origin: { kind: "you_typed" } }, pairs)).toBe(null);
    expect(sameLinkFor(row, [{ ...pairs[0], by: "ai" }])).toBe(null);
    expect(sameLinkFor(row, [{ ...pairs[0], verdict: "different" }])).toBe(null);
  });
});

// ── T405: what a changed answer offers ──────────────────────────────────
describe("a changed answer offers, never overwrites (T405)", () => {
  const changed = { origin: { kind: "you_typed" }, shown_value: "No", empty: false, question: "Are you open to relocating?" };
  it("a custom answer: Use this new answer everywhere?", () => {
    expect(answerOffer({ ...changed, pair: { field_key: "custom.k1" } })).toEqual({ kind: "everywhere", label: "Use this new answer everywhere?", field_key: "custom.k1" });
  });
  it("a profile answer: Update your profile?", () => {
    expect(answerOffer({ ...changed, pair: { field_key: "contact.phone" } })).toEqual({ kind: "profile_field", label: "Update your profile?", field_key: "contact.phone" });
    expect(answerOffer({ ...changed, profile_key: "phone" })).toEqual({ kind: "profile", label: "Update your profile?", key: "phone" });
  });
  it("nothing for an untouched row, an empty one or a masked one", () => {
    expect(answerOffer({ ...changed, origin: { kind: "profile" }, profile_key: "phone" })).toBe(null);
    expect(answerOffer({ ...changed, empty: true, shown_value: "", profile_key: "phone" })).toBe(null);
    expect(answerOffer({ ...changed, shown_value: "••••", profile_key: "phone" })).toBe(null);
    expect(answerOffer({ ...changed, shown_value: "(your saved answer)", pair: { field_key: "custom.k1" } })).toBe(null);
    expect(answerOffer({ ...changed })).toBe(null);
  });
});

// ── T408 ─────────────────────────────────────────────────────────────────
describe("fill record sources (T408)", () => {
  it("keeps answer_anywhere, pair and ai_map", () => {
    for (const s of ["answer_anywhere", "pair", "ai_map"]) {
      expect(SOURCES).toContain(s);
      expect(sourceOf(s)).toBe(s);
    }
    expect(sourceOf("made_up")).toBe("none");
  });
});

// ── review fixes: FR-8's "another site" is the page's site; an edit after
// "Use it" is learned (card-only), so the old answer never fills again ──
describe("review fixes (087 PR 4)", () => {
  const d = { decision: "card", field_key: "custom.k1", value: "Yes", score: 0.42, source: "ai", from: { site: "jobs.alpha.example", wording: "Are you open to relocating?", answered_at: "2026-12-01T10:00:00Z" } };

  it("Use it never names the past answer's site as the confirming site: the background reads the page's own", () => {
    const body = onceVerdictBody(cardOf(d), "same", "Would you consider moving to another city?", 7);
    expect(body.site).toBeUndefined();
    expect(body.tabId).toBe(7);
  });

  it("a box filled by Use it that the user then changed is an edit (the pair goes card-only)", async () => {
    const { Window } = await import("happy-dom");
    const { createSession } = await import("../src/autofill/session.js");
    const w = new Window({ url: "https://jobs.beta.example/apply" });
    w.document.write('<form><label for="q1">Which kind of team culture suits you best?</label><input type="text" id="q1" name="q1"></form>');
    let edited = false;
    const s = createSession({
      doc: w.document,
      send: async (msg) => {
        if (msg.type === "answerOnce") {
          const decisions = {};
          for (const row of msg.rows) decisions[row.id] = { box: row.id, decision: "card", why: "unsure", field_key: "custom.k1", value: "Small teams that ship often", score: 0.8, source: "rules", from: { site: "jobs.alpha.example", wording: "Where do you want to work?" } };
          return { ok: true, on: true, decisions };
        }
        return { ok: true };
      },
      visible: () => true,
      userEdited: () => edited,
    });
    const { leftovers } = await s.fillKnown({ values: {}, answers: [], taught: [] });
    const once = await s.answerOnce(leftovers, {});
    expect(once.asked).toBe(1);
    const f = leftovers.find((x) => /culture/.test(x.question));
    expect((await s.useText(f.id, "Small teams that ship often")).ok).toBe(true);
    // The user changes the value "Use it" put in.
    const el = w.document.getElementById("q1");
    el.value = "Large teams with mentoring";
    edited = true;
    const learned = s.readBackNow();
    expect(learned).toEqual([{ type: "edited", question: expect.stringContaining("culture") }]);
  });
});
