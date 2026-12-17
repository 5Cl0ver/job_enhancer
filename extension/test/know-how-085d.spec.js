// @vitest-environment happy-dom
// Spec 085-D, shared know-how: on which hiring system a kind of box holds
// only when typed, served by the app (GET /v1/fill-rules/know-how). The
// hints are checked word by word (anything else is dropped), apply only to
// their own system and widget, never start at rung 3, and only reorder the
// ladder: a box a hint gets wrong is still put back and filled the usual
// way. Invented people and sites only.
import { describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { HOLD_OUT, firstRung, hintsFor, validateKnowHow } from "../src/autofill/knowHow.js";
import { KNOW_HOW_KEY, createFillKnowHow } from "../src/background/fillKnowHow.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { createSession } from "../src/autofill/session.js";
import { cleanRecord } from "../src/autofill/fillRecord.js";
import { createFillRecords } from "../src/background/fillRecords.js";

const HINT = { system: "workday", widget: "textarea", driver: null, start: "typed" };

describe("validateKnowHow: only Job Catcher's own words get through", () => {
  it("keeps a good hint and drops any with an unknown key, a host, a value or rung 3", () => {
    const v = validateKnowHow({
      enabled: true,
      hints: [
        HINT,
        { ...HINT, host: "acme.example.com" },
        { ...HINT, value: "Ran the night dock." },
        { ...HINT, start: "trusted" },
        { ...HINT, widget: "combobox" },
        { ...HINT, system: "generic" },
        { ...HINT, system: "Acme Careers" },
        { ...HINT, driver: "has space" },
        { ...HINT, driver: "react_select" },
        "workday:text",
      ],
    });
    expect(v).toEqual({ ok: true, enabled: true, hints: [HINT, { ...HINT, driver: "react_select" }] });
  });

  it("off serves nothing; a body that isn't the shape at all is refused whole", () => {
    expect(validateKnowHow({ enabled: false, hints: [HINT] })).toEqual({ ok: true, enabled: false, hints: [] });
    expect(validateKnowHow(null).ok).toBe(false);
    expect(validateKnowHow({ hints: [HINT] }).ok).toBe(false);
    expect(validateKnowHow({ enabled: true, hints: "x" }).ok).toBe(false);
  });
});

describe("firstRung: a hint applies only to its own system, widget and driver", () => {
  const hints = [HINT, { system: "icims", widget: "text", driver: null, start: "typed" }];
  it("typed for the hinted widget on its system; nothing elsewhere", () => {
    const here = hintsFor(hints, "workday");
    expect(firstRung(here, { widget: "textarea", typedKind: true })).toBe("typed");
    expect(firstRung(here, { widget: "text", typedKind: true })).toBeNull();
    expect(firstRung(here, { widget: "textarea", driver: "react_select", typedKind: true })).toBeNull();
    expect(firstRung(hintsFor(hints, "greenhouse"), { widget: "textarea", typedKind: true })).toBeNull();
    // Every unknown site is "generic": never one hint for all of them.
    expect(hintsFor([{ ...HINT, system: "generic" }], "generic")).toEqual([]);
  });

  it("never for a box Job Catcher doesn't type, nor a place box picked from its suggestions", () => {
    const here = hintsFor(hints, "workday");
    expect(firstRung(here, { widget: "textarea", typedKind: false })).toBeNull();
    expect(firstRung(here, { widget: "textarea", typedKind: true, place: true })).toBeNull();
  });
});

describe("the background holds the last good answer", () => {
  const disk = () => {
    const held = {};
    return { held, get: async (k) => (k in held ? { [k]: held[k] } : {}), set: async (o) => Object.assign(held, o) };
  };
  const reply = (status, body, etag = '"e1"') => ({ status, ok: status >= 200 && status < 300, json: async () => body, headers: { get: () => etag } });

  it("fresh, then a 304 keeps it; a bad body never replaces it; off forgets it", async () => {
    const storage = disk();
    const fetch = vi.fn(async () => reply(200, { enabled: true, hints: [HINT] }));
    const kh = createFillKnowHow({ api: "https://api.example", fetch, storage });
    expect(await kh.current()).toEqual([]); // never fetched: no hints
    expect(await kh.refresh()).toBe("fresh");
    expect(fetch.mock.calls[0][0]).toBe("https://api.example/v1/fill-rules/know-how");
    expect(await kh.current()).toEqual([HINT]);
    fetch.mockImplementationOnce(async () => reply(304, null));
    expect(await kh.refresh()).toBe("unchanged");
    expect(fetch.mock.calls[1][1].headers).toEqual({ "If-None-Match": '"e1"' });
    fetch.mockImplementationOnce(async () => reply(200, { hints: "nope" }));
    expect(await kh.refresh()).toBe("invalid");
    expect(await kh.current()).toEqual([HINT]);
    fetch.mockImplementationOnce(async () => reply(200, { enabled: false, hints: [] }, '"e2"'));
    expect(await kh.refresh()).toBe("off");
    expect(await kh.current()).toEqual([]);
    expect(storage.held[KNOW_HOW_KEY]).toMatchObject({ enabled: false, hints: [] });
  });
});

// ---- The fill: typed first, and still read back ------------------------------

const PAGE = "https://acme.wd5.myworkdayjobs.com/en-US/careers/job/apply";
const ANSWER = "Ran the night dock.";
function form() {
  const w = new Window({ url: PAGE });
  const doc = w.document;
  doc.body.innerHTML = `<form><label for="sum">Summary of qualifications</label><textarea id="sum"></textarea></form>`;
  return { doc, sum: doc.getElementById("sum") };
}
const copy = (knowHow) => ({
  values: profileValues({ first_name: "Marisol" }, "marisol@example.com"),
  answers: [{ question_key: "summary of qualifications", question_text: "Summary of qualifications", answer: ANSWER }],
  site: "acme.wd5.myworkdayjobs.com",
  knowHow,
});
// `random`: a roll at or above HOLD_OUT uses the hints (the usual fill); under it, the fill is held out.
const session = (doc, random = () => 0.99) => createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: () => true, random });
/** What the page saw first: a key (typed like a person) or a value set by script. */
function firstSeen(el) {
  const seen = [];
  el.addEventListener("keydown", () => seen.push("key"));
  el.addEventListener("input", (e) => seen.push(e.inputType === "insertText" ? "typed" : "set"));
  return seen;
}

describe("a fill with a hint: typed first, still checked", () => {
  it("with a hint for its system and widget, the box is typed first (no set write) and the record says typed", async () => {
    const { doc, sum } = form();
    const seen = firstSeen(sum);
    const s = session(doc);
    await s.fillKnown(copy([HINT]));
    expect(sum.value).toBe(ANSWER);
    expect(seen[0]).toBe("key");
    expect(seen).not.toContain("set");
    expect(s.fillOutcomes().find((b) => b.widget === "textarea")).toMatchObject({ outcome: "verified", method: "typed", hinted: true });
  });

  it("without one (or another system's), rung 1 first, as before", async () => {
    for (const hints of [[], [{ ...HINT, system: "icims" }]]) {
      const { doc, sum } = form();
      const seen = firstSeen(sum);
      const s = session(doc);
      await s.fillKnown(copy(hints));
      expect(sum.value).toBe(ANSWER);
      expect(seen[0]).toBe("set");
      expect(s.fillOutcomes().find((b) => b.widget === "textarea")).toMatchObject({ outcome: "verified", method: "set" });
    }
  });

  it("a hint that is wrong here (the page takes no typed keys) is put back and filled the usual way", async () => {
    const { doc, sum } = form();
    // The page takes the keys over and drops them: typing leaves the box empty.
    sum.addEventListener("keydown", (e) => e.preventDefault());
    const s = session(doc);
    await s.fillKnown(copy([HINT]));
    expect(sum.value).toBe(ANSWER);
    expect(s.fillOutcomes().find((b) => b.widget === "textarea")).toMatchObject({ outcome: "verified", method: "set" });
  });

  it("a box that keeps nothing: typed once (not again by the ladder), left empty for the user, never half-filled", async () => {
    const { doc, sum } = form();
    let keys = 0;
    sum.addEventListener("keydown", () => keys++);
    sum.addEventListener("blur", () => (sum.value = ""));
    const s = session(doc);
    await s.fillKnown(copy([HINT]));
    await s.verifySettled({ wait: 0 });
    expect(sum.value).toBe("");
    expect(keys).toBe(ANSWER.length);
    expect(s.fillOutcomes().find((b) => b.widget === "textarea")).toMatchObject({ method: null });
  });
});

// ---- No echo: a box typed because of a hint never counts for it --------------

describe("the record says which boxes a hint typed, and some fills go without hints", () => {
  it("a box without a hint carries no mark; one typed under a hint says hinted, through the last look", async () => {
    const { doc } = form();
    const s = session(doc);
    await s.fillKnown(copy([]));
    expect(s.fillOutcomes().find((b) => b.widget === "textarea")).not.toHaveProperty("hinted");
    const { doc: doc2 } = form();
    const s2 = session(doc2);
    await s2.fillKnown(copy([HINT]));
    const rec = cleanRecord({ client_record_id: "fr_0123456789ab", host: "acme.wd5.myworkdayjobs.com", system: "workday", boxes: s2.fillOutcomes() });
    expect(rec.boxes.find((b) => b.widget === "textarea")).toMatchObject({ method: "typed", hinted: true });
    // Anything but true is dropped, never sent.
    const odd = cleanRecord({ client_record_id: "fr_0123456789ab", host: "acme.example", boxes: [{ meaning: "city", widget: "text", source: "profile", outcome: "verified", method: "typed", hinted: "yes" }] });
    expect(odd.boxes[0]).not.toHaveProperty("hinted");
  });

  it("a hint that was tried and didn't hold still marks the box (it says nothing fair about set either)", async () => {
    const { doc, sum } = form();
    sum.addEventListener("keydown", (e) => e.preventDefault());
    const s = session(doc);
    await s.fillKnown(copy([HINT]));
    expect(s.fillOutcomes().find((b) => b.widget === "textarea")).toMatchObject({ outcome: "verified", method: "set", hinted: true });
  });

  it("a held-out fill (a roll under HOLD_OUT) uses no hint: rung 1 first, no mark, so the hint keeps being tested", async () => {
    expect(HOLD_OUT).toBeGreaterThan(0);
    expect(HOLD_OUT).toBeLessThan(0.5);
    const { doc, sum } = form();
    const seen = firstSeen(sum);
    const s = session(doc, () => HOLD_OUT / 2);
    await s.fillKnown(copy([HINT]));
    expect(sum.value).toBe(ANSWER);
    expect(seen[0]).toBe("set");
    const box = s.fillOutcomes().find((b) => b.widget === "textarea");
    expect(box).toMatchObject({ outcome: "verified", method: "set" });
    expect(box).not.toHaveProperty("hinted");
  });
});

// ---- Consent: "Help others fill faster" off, the record says so -------------

describe("each record says whether the person shared when it was made and when it went", () => {
  const REC = { client_record_id: "fr_0123456789ab", host: "acme.wd5.myworkdayjobs.com", system: "workday", boxes: [{ meaning: "city", widget: "text", source: "profile", outcome: "verified", method: "typed" }] };
  function setup(on) {
    let list = [];
    const posted = [];
    const q = createFillRecords({
      store: { get: async () => list, set: async (next) => void (list = next) },
      post: async (body) => (posted.push(body), "sent"),
      install: async () => ({ install_id: "install-abc123", version: "0.85.0" }),
      owner: async () => "wren@example.com",
      sharing: async () => on.value,
    });
    return { q, posted };
  }

  it("on when made and when sent: shared true", async () => {
    const on = { value: true };
    const { q, posted } = setup(on);
    await q.keep(1, 0, { record: REC, final: true });
    await q.flush();
    expect(posted[0].shared).toBe(true);
  });

  it("off when made, or turned off before it went: shared false (never counted)", async () => {
    for (const [atMake, atSend] of [
      [false, true],
      [true, false],
      [false, false],
    ]) {
      const on = { value: atMake };
      const { q, posted } = setup(on);
      await q.keep(1, 0, { record: REC });
      on.value = atSend;
      await q.keep(1, 0, { record: REC, final: true });
      await q.flush();
      expect(posted[0].shared).toBe(false);
    }
  });

  it("no way to ask (or the ask fails): shared false", async () => {
    let list = [];
    const posted = [];
    const q = createFillRecords({
      store: { get: async () => list, set: async (next) => void (list = next) },
      post: async (body) => (posted.push(body), "sent"),
      install: async () => ({ install_id: "install-abc123", version: "0.85.0" }),
      sharing: async () => {
        throw new Error("storage gone");
      },
    });
    await q.keep(1, 0, { record: REC, final: true });
    await q.flush();
    expect(posted[0].shared).toBe(false);
  });
});
