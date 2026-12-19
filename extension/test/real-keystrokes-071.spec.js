// @vitest-environment happy-dom
// 071 B, "Real keystrokes": rung 3 of the write ladder — Chrome's own keys and
// clicks (chrome.debugger), for boxes a page keeps only from a person's real
// input. Here without Chrome: the background's driver with a fake debugger
// (attach / detach, the user's Cancel, the time limits, the exact keys sent),
// the fill engine with a fake driver (when it climbs, when it asks, when it
// never does), the two live-site cause fixes, and the panel's card.
// Invented people and places only.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { HARD_CAP_MS, IDLE_MS, MAX_TEXT, createTrusted, eventsFor, validOp } from "../src/background/trusted.js";
import { dialShort, guardTrusted, hitsTarget, pointInTab, resetTrusted, setTrustedDriver, trustedFor, trustedNow, trustedReach, writeTrusted } from "../src/autofill/widgets.js";
import { createFillPresence } from "../src/background/fillPresence.js";
import { METHODS, cleanRecord } from "../src/autofill/fillRecord.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { createSession } from "../src/autofill/session.js";

const flush = () => new Promise((r) => setTimeout(r, 0));

// ---- 1. The background's driver --------------------------------------------------

/** A fake chrome.debugger: records what's sent; `fail` makes the next command throw. */
function fakeDebugger({ attachFails = false } = {}) {
  const listeners = [];
  const d = {
    attached: new Set(),
    sent: [],
    attachCalls: 0,
    detachCalls: 0,
    fail: false,
    attach: vi.fn(async ({ tabId }, version) => {
      d.attachCalls++;
      if (attachFails) throw new Error("Another debugger is already attached to the tab");
      expect(version).toBe("1.3");
      d.attached.add(tabId);
    }),
    detach: vi.fn(async ({ tabId }) => {
      d.detachCalls++;
      if (!d.attached.has(tabId)) throw new Error("not attached");
      d.attached.delete(tabId);
    }),
    sendCommand: vi.fn(async ({ tabId }, method, params) => {
      if (!d.attached.has(tabId) || d.fail) throw new Error("Detached while handling command.");
      d.sent.push({ method, ...params });
    }),
    onDetach: { addListener: (f) => listeners.push(f) },
    /** The user pressed Cancel on Chrome's bar. */
    cancel(tabId) {
      d.attached.delete(tabId);
      for (const f of listeners) f({ tabId }, "canceled_by_user");
    },
  };
  return d;
}

/** Timers the test moves by hand. */
function fakeTimers() {
  let t = 1_000;
  const pending = new Map();
  let id = 0;
  return {
    now: () => t,
    timer: {
      set: (f, ms) => {
        pending.set(++id, { f, at: t + ms });
        return id;
      },
      clear: (i) => pending.delete(i),
    },
    async advance(ms) {
      t += ms;
      for (const [i, p] of [...pending]) {
        if (p.at <= t) {
          pending.delete(i);
          await p.f();
        }
      }
    },
  };
}

const make = (d, clock = fakeTimers(), extra = {}) => ({ clock, tr: createTrusted({ dbg: d, now: clock.now, timer: clock.timer, settleMs: 0, ...extra }) });

describe("background/trusted.js: Chrome's own input, attached only while a press runs", () => {
  it("attaches once for a press, sends the input, detaches when the press ends", async () => {
    const d = fakeDebugger();
    const { tr } = make(d);
    expect(await tr.run(7, [{ op: "click", x: 40, y: 80 }])).toEqual({ ok: true });
    expect(await tr.run(7, [{ op: "type", text: "06" }])).toEqual({ ok: true });
    expect(d.attachCalls).toBe(1);
    expect(tr.isAttached(7)).toBe(true);
    expect(d.sent.map((e) => e.type)).toEqual(["mouseMoved", "mousePressed", "mouseReleased", "keyDown", "keyUp", "keyDown", "keyUp"]);
    await tr.end(7);
    expect(tr.isAttached(7)).toBe(false);
    expect(d.attached.has(7)).toBe(false);
  });

  it("a click is a left press and release at the point, one click", () => {
    const [move, down, up] = eventsFor({ op: "click", x: 12, y: 340 });
    expect(move).toEqual({ method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: 12, y: 340, button: "none", buttons: 0 } });
    expect(down.params).toEqual({ type: "mousePressed", x: 12, y: 340, button: "left", buttons: 1, clickCount: 1 });
    expect(up.params).toEqual({ type: "mouseReleased", x: 12, y: 340, button: "left", buttons: 0, clickCount: 1 });
  });

  it("typing: each character a key down WITH its text (what inserts it) and a key up; digits and letters with their key codes", () => {
    const ev = eventsFor({ op: "type", text: "a6 é" }).map((e) => e.params);
    expect(ev[0]).toEqual({ type: "keyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, text: "a", unmodifiedText: "a" });
    expect(ev[1]).toEqual({ type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65 });
    expect(ev[2]).toMatchObject({ type: "keyDown", key: "6", code: "Digit6", windowsVirtualKeyCode: 54, text: "6" });
    expect(ev[4]).toMatchObject({ type: "keyDown", key: " ", code: "Space", text: " " });
    // A character with no plain key: its text only, no made-up key code.
    expect(ev[6]).toEqual({ type: "keyDown", key: "é", text: "é", unmodifiedText: "é" });
    expect(ev).toHaveLength(8);
  });

  it("clear: select-all (the editing command; Ctrl, or Cmd on a Mac) then Backspace; named keys", () => {
    const win = eventsFor({ op: "clear" }).map((e) => e.params);
    expect(win[0]).toMatchObject({ type: "rawKeyDown", key: "a", modifiers: 2, commands: ["selectAll"] });
    expect(win[2]).toMatchObject({ type: "rawKeyDown", key: "Backspace", windowsVirtualKeyCode: 8 });
    expect(win.map((e) => e.type)).toEqual(["rawKeyDown", "keyUp", "rawKeyDown", "keyUp"]);
    expect(eventsFor({ op: "clear" }, { mac: true })[0].params.modifiers).toBe(4);
    expect(eventsFor({ op: "key", key: "ArrowDown" })[0].params).toMatchObject({ type: "rawKeyDown", key: "ArrowDown", windowsVirtualKeyCode: 40 });
    expect(eventsFor({ op: "attach" })).toEqual([]);
  });

  it("only its few plain commands: anything else is refused before anything is attached", async () => {
    for (const bad of [{ op: "eval", text: "x" }, { op: "click", x: "1", y: 2 }, { op: "click", x: Number.NaN, y: 2 }, { op: "click", x: -1, y: 2 }, { op: "key", key: "F12" }, { op: "type", text: "" }, { op: "type", text: "x".repeat(MAX_TEXT + 1) }, null]) {
      expect(validOp(bad), JSON.stringify(bad)).toBe(false);
    }
    const d = fakeDebugger();
    const { tr } = make(d);
    expect(await tr.run(3, [{ op: "type", text: "ok" }, { op: "key", key: "F12" }])).toEqual({ ok: false, reason: "invalid" });
    expect(await tr.run(3, [])).toEqual({ ok: false, reason: "invalid" });
    expect(d.attachCalls).toBe(0);
  });

  it("the user's Cancel on Chrome's bar: no for the rest of this press (never a second bar), asked again on the next press", async () => {
    const d = fakeDebugger();
    const { tr } = make(d);
    await tr.run(5, [{ op: "attach" }]);
    d.cancel(5);
    expect(tr.refusedNow(5)).toBe(true);
    expect(await tr.run(5, [{ op: "type", text: "2021" }])).toEqual({ ok: false, reason: "refused" });
    expect(d.attachCalls).toBe(1);
    await tr.end(5);
    expect(await tr.run(5, [{ op: "type", text: "2021" }])).toEqual({ ok: true });
    expect(d.attachCalls).toBe(2);
  });

  it("detached under a command: stops for this press, never attaches again until the next", async () => {
    const d = fakeDebugger();
    const { tr } = make(d);
    await tr.run(9, [{ op: "attach" }]);
    d.fail = true;
    expect((await tr.run(9, [{ op: "type", text: "x" }])).ok).toBe(false);
    d.fail = false;
    expect(await tr.run(9, [{ op: "type", text: "x" }])).toEqual({ ok: false, reason: "failed" });
    expect(d.attachCalls).toBe(1);
    expect(tr.isAttached(9)).toBe(false);
  });

  it("can't attach (another debugger, a page Chrome guards): said once, never retried in the press", async () => {
    const d = fakeDebugger({ attachFails: true });
    const { tr } = make(d);
    expect(await tr.run(2, [{ op: "attach" }])).toEqual({ ok: false, reason: "attach_failed" });
    expect(await tr.run(2, [{ op: "attach" }])).toEqual({ ok: false, reason: "failed" });
    expect(d.attachCalls).toBe(1);
  });

  it("detached when the press goes quiet, and never attached longer than the hard cap", async () => {
    const d = fakeDebugger();
    const { tr, clock } = make(d);
    await tr.run(4, [{ op: "attach" }]);
    await clock.advance(IDLE_MS + 1);
    expect(tr.isAttached(4)).toBe(false);
    // A press that keeps typing past the cap: detached at the cap.
    await tr.end(4);
    await tr.run(4, [{ op: "attach" }]);
    for (let t = 0; t < HARD_CAP_MS; t += IDLE_MS - 1000) {
      await clock.advance(IDLE_MS - 1000);
      if (!tr.isAttached(4)) break;
      await tr.run(4, [{ op: "key", key: "ArrowDown" }]);
    }
    expect(tr.isAttached(4)).toBe(false);
    expect(d.attached.has(4)).toBe(false);
    // Past the cap, never attached again in this press (no second bar).
    const before = d.attachCalls;
    expect((await tr.run(4, [{ op: "attach" }])).ok).toBe(false);
    expect(d.attachCalls).toBe(before);
    await tr.end(4);
    expect((await tr.run(4, [{ op: "attach" }])).ok).toBe(true);
  });

  it("Job Catcher's own detach is never taken for the user's 'no'", async () => {
    const d = fakeDebugger();
    const listeners = [];
    d.onDetach.addListener = (f) => listeners.push(f);
    const { tr } = make(d);
    d.detach = vi.fn(async ({ tabId }) => {
      d.attached.delete(tabId);
      for (const f of listeners) f({ tabId }, "canceled_by_user");
    });
    await tr.run(6, [{ op: "attach" }]);
    await tr.end(6);
    expect(await tr.run(6, [{ op: "attach" }])).toEqual({ ok: true });
  });
});

// ---- 2. The fill engine's rung 3 --------------------------------------------------

const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const PROFILE = { first_name: "Marisol", last_name: "Okafor", postal_code: "97999", city: "Fernwick", state: "OR", country: "United States" };
const copy = () => ({ values: profileValues(PROFILE, "marisol.okafor@example.com"), answers: [], site: "careers.example" });

/**
 * A fake rung-3 driver: "types" into the box in focus as Chrome would (with
 * the page told it's real input through `realInput`, as isTrusted would).
 */
function fakeDriver(doc, { reason = null } = {}) {
  const calls = [];
  const drv = {
    calls,
    realInput: false,
    run: vi.fn(async (ops) => {
      calls.push(ops.map((o) => o.op));
      if (reason) return { ok: false, reason };
      for (const op of ops) {
        const el = doc.activeElement;
        if (op.op === "clear" && el) el.value = "";
        if (op.op === "type" && el) {
          for (const ch of op.text) {
            drv.realInput = true;
            el.value += ch;
            el.dispatchEvent(new Event("input", { bubbles: true }));
            drv.realInput = false;
          }
        }
      }
      return { ok: true };
    }),
  };
  return drv;
}

/** A box that keeps only real input: anything else is gone on leaving. */
function realOnly(el, drv) {
  let kept = "";
  el.addEventListener("input", () => {
    if (drv.realInput) kept = el.value;
  });
  el.addEventListener("blur", () => {
    if (el.value !== kept) el.value = kept;
  });
}

const FORM = `<form><label for="fn">First name</label><input id="fn"><label for="zip">Postal code</label><input id="zip"></form>`;

function setup({ state = "granted", reason = null, html = FORM } = {}) {
  const doc = parse(html);
  const drv = fakeDriver(doc, { reason });
  realOnly(doc.getElementById("zip"), drv);
  setTrustedDriver(drv);
  const trustedState = vi.fn(async () => state);
  const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: () => true, trusted: { state: trustedState }, onTrusted: vi.fn() });
  return { doc, drv, s, trustedState };
}

afterEach(() => setTrustedDriver(null));

describe("rung 3 in the fill: only when rungs 1–2 didn't stick, only in a press, only where allowed", () => {
  it("allowed: the box that keeps only real input is typed with Chrome's keys, checked, and the record says 'trusted'", async () => {
    const { doc, drv, s } = setup();
    s.allowTrusted(true);
    await s.fillKnown(copy());
    await s.verifySettled({ wait: 0, retype: true });
    s.allowTrusted(false);
    expect(doc.getElementById("zip").value).toBe("97999");
    const out = s.fillOutcomes();
    expect(out.find((b) => b.meaning === "postal_code")).toMatchObject({ outcome: "verified", method: "trusted" });
    expect(out.find((b) => b.meaning === "first_name")).toMatchObject({ outcome: "verified", method: "set" });
    // The control box never needed it: Chrome's input only for the one box, one key per request.
    expect(drv.calls.flat().filter((op) => op === "type")).toHaveLength("97999".length);
  });

  it("not allowed yet: nothing typed; the box waits for 'Allow typing' (report.typing), and the retry fills just it", async () => {
    const { doc, drv, s, trustedState } = setup({ state: "ask" });
    s.allowTrusted(true);
    await s.fillKnown(copy());
    s.allowTrusted(false);
    expect(drv.run).not.toHaveBeenCalled();
    expect(doc.getElementById("zip").value).toBe("");
    expect(s.report().typing).toBe(1);
    expect(s.trustedIds()).toEqual(["f2"].map(() => expect.any(String)));
    // A box the panel is writing right now (071 P) is left to that write.
    expect(await s.retryTrusted({ only: new Set() })).toBe(0);
    expect(s.report().typing).toBe(1);
    // The user pressed Allow typing and Chrome granted it.
    trustedState.mockResolvedValue("granted");
    s.allowTrusted(true);
    expect(await s.retryTrusted()).toBe(1);
    s.allowTrusted(false);
    expect(doc.getElementById("zip").value).toBe("97999");
    expect(s.report().typing).toBeUndefined();
    expect(s.fillOutcomes().find((b) => b.meaning === "postal_code")).toMatchObject({ outcome: "verified", method: "trusted" });
    // The first name was filled once, not again: only the postal code's keys.
    expect(drv.calls.flat().filter((op) => op === "type")).toHaveLength("97999".length);
  });

  it("a step filled by itself (keep filling), or turned off: never Chrome's input, never asked", async () => {
    const auto = setup();
    await auto.s.fillKnown(copy(), { auto: true });
    expect(auto.drv.run).not.toHaveBeenCalled();
    expect(auto.trustedState).not.toHaveBeenCalled();
    const off = setup({ state: "off" });
    off.s.allowTrusted(true);
    await off.s.fillKnown(copy());
    expect(off.drv.run).not.toHaveBeenCalled();
    expect(off.s.report().typing).toBeUndefined();
  });

  it("the user's Cancel on Chrome's bar: that box left as before, and no other box tries it in this press", async () => {
    const html = `<form><label for="zip">Postal code</label><input id="zip"><label for="city">City</label><input id="city"></form>`;
    const { doc, drv, s } = setup({ reason: "refused", html });
    realOnly(doc.getElementById("city"), drv);
    s.allowTrusted(true);
    await s.fillKnown(copy());
    s.allowTrusted(false);
    expect(doc.getElementById("zip").value).toBe("");
    expect(doc.getElementById("city").value).toBe("");
    // One try (the attach), then nothing more.
    expect(drv.run).toHaveBeenCalledTimes(1);
    expect(s.report().need_you.map((n) => n.label)).toEqual(expect.arrayContaining(["Postal code", "City"]));
  });

  it("never the box the user was in when they pressed, never a password or a code box", async () => {
    const html = `<form><label for="zip">Postal code</label><input id="zip"><label for="otp">Verification code</label><input id="otp" autocomplete="one-time-code"></form>`;
    const { doc, drv, s } = setup({ html });
    doc.getElementById("zip").focus();
    s.allowTrusted(true);
    await s.fillKnown(copy());
    s.allowTrusted(false);
    expect(drv.run).not.toHaveBeenCalled();
    expect(doc.getElementById("zip").value).toBe("");
  });

  it("Chrome's keys are Job Catcher's while it types (the page script never takes them for the user's)", async () => {
    let seen = null;
    const { doc, drv, s } = setup();
    doc.getElementById("zip").addEventListener("input", () => {
      if (drv.realInput) seen ??= trustedNow();
    });
    s.allowTrusted(true);
    await s.fillKnown(copy());
    expect(seen).toBe(true);
  });

  it("the fill record's rung words include 'trusted' (a fixed word, never a value)", () => {
    expect(METHODS).toContain("trusted");
    const box = (method) => ({ meaning: "postal_code", widget: "text", source: "profile", outcome: "verified", method });
    const rec = cleanRecord({ client_record_id: "fr_0123456789abcdef01234567", host: "careers.example", step_kind: "contact", boxes: [box("trusted"), box("debugger")] });
    expect(rec.boxes.map((b) => b.method)).toEqual(["trusted", null]);
  });
});

describe("where rung 3 may click: the box itself, a part of its own box, in this site's frames only", () => {
  it("a click lands only on the box, or a drawn part beside it with no other control", () => {
    const doc = parse(`<div id="wrap"><div id="shown">MM</div><input id="m"></div><div><button id="next">Next</button><input id="other"></div>`);
    const m = doc.getElementById("m");
    expect(hitsTarget(m, m)).toBe(true);
    expect(hitsTarget(m, doc.getElementById("shown"))).toBe(true);
    expect(hitsTarget(m, doc.getElementById("next"))).toBe(false);
    expect(hitsTarget(m, doc.getElementById("other"))).toBe(false);
    expect(hitsTarget(m, null)).toBe(false);
  });

  it("a box in another site's frame is out of reach (its place on screen can't be known)", () => {
    const top = { frameElement: null };
    top.top = top;
    const crossSite = { top, frameElement: null, parent: top }; // frameElement is null across sites
    const box = (w) => ({ isConnected: true, ownerDocument: { defaultView: w } });
    expect(trustedReach(box(top))).toBe(true);
    expect(trustedReach(box(crossSite))).toBe(false);
    const fe = { getBoundingClientRect: () => ({ left: 10, top: 20 }), clientLeft: 0, clientTop: 0 };
    const sameSite = { top, frameElement: fe, parent: { ...top, getComputedStyle: () => ({}) } };
    sameSite.parent.top = top;
    sameSite.parent = top;
    top.getComputedStyle = () => ({ paddingLeft: "0", paddingTop: "0" });
    expect(trustedReach(box(sameSite))).toBe(true);
  });
});

// ---- 3. The two live misses (071 A's live run) ----------------------------------

describe("cause fixes from the live run", () => {
  it("Greenhouse's phone Country shows only the code of the country chosen ('+1' for 'United States +1'): that's the choice, kept", () => {
    // The list searched down to the one country with that code: it's that country.
    expect(dialShort("+1", "United States +1", ["United States +1"])).toBe(true);
    expect(dialShort("+ 44", "United Kingdom +44", ["United Kingdom +44", "Ukraine +380"])).toBe(true);
    // "+1" is also Canada's, American Samoa's…: picked from a list holding several, it's not proof.
    expect(dialShort("+1", "United States +1", ["United States +1", "Canada +1", "Afghanistan +93"])).toBe(false);
    expect(dialShort("+1", "United States +1")).toBe(false);
    expect(dialShort("+44", "United States +1", ["United States +1"])).toBe(false);
    expect(dialShort("+1", "+1")).toBe(false); // a bare code is no country
    expect(dialShort("United States", "United States +1")).toBe(false);
    expect(dialShort("", "United States +1")).toBe(false);
  });

  it("a place box that searches only when a key goes down (Lever's Current location): a key goes down", async () => {
    const { writeField } = await import("../src/autofill/widgets.js");
    const doc = parse(`<div><input id="loc" class="location-input" name="location"><div class="dropdown-container"><div class="dropdown-results"></div></div></div>`);
    const el = doc.getElementById("loc");
    const results = doc.querySelector(".dropdown-results");
    el.addEventListener("keydown", () =>
      setTimeout(() => {
        results.innerHTML = '<div class="dropdown-location">Fernwick, OR, USA</div>';
        results.firstChild.addEventListener("mousedown", () => {
          el.value = "Fernwick, OR, USA";
          results.innerHTML = "";
        });
      }, 20),
    );
    const res = await writeField({ id: "loc", el, kind: "text", place: true, question: "Current location", hints: {} }, ["Fernwick, OR"]);
    expect(res.ok).toBe(true);
    expect(el.value).toBe("Fernwick, OR, USA");
  });
});

// ---- 4. The panel's card ------------------------------------------------------------

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("panel: 'Some boxes need Job Catcher to type like you'", { timeout: 30_000 }, () => {
  let root = null;
  let host = null;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    delete globalThis.chrome;
  });

  function fakeChrome({ state = "ask", need = 2, notNowUntil = 0, turnOn = true } = {}) {
    const sent = [];
    const order = [];
    globalThis.chrome = {
      runtime: {
        sendMessage: vi.fn(async (m) => {
          sent.push(m);
          order.push(m.type);
          if (m.type === "getTypingState") return { ok: true, state, need, notNowUntil };
          if (m.type === "setTyping") {
            if (!turnOn) return { ok: false };
            state = m.on ? "granted" : "off";
            return { ok: true, state };
          }
          if (m.type === "typeLikeYou") {
            need = 0;
            return { ok: true, typed: 2 };
          }
          return { ok: true };
        }),
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      // Never asked any more (0.78.1): "debugger" is a required permission.
      permissions: { request: vi.fn(async () => false), remove: vi.fn(async () => true) },
      storage: { local: { set: vi.fn(async () => {}) } },
    };
    return { sent, order };
  }

  async function render(el) {
    const { TypingCard } = await import("../panel/src/views/Typing.tsx");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(React.createElement(TypingCard, el)));
    await act(flush);
    return host;
  }
  const button = (name) => [...host.querySelectorAll("button")].find((b) => b.textContent.includes(name));

  it("says how many boxes and about Chrome's bar; Allow typing turns it on, then fills just those boxes", async () => {
    const { order } = fakeChrome();
    await render({ tabId: 5 });
    expect(host.textContent).toContain("2 boxes need Job Catcher to type like you.");
    expect(host.textContent).toContain('"debugging this browser" bar');
    await act(async () => button("Allow typing").click());
    await act(flush);
    expect(globalThis.chrome.permissions.request).not.toHaveBeenCalled();
    // The yes is kept first, then just those boxes are typed.
    expect(order.indexOf("setTyping")).toBeGreaterThan(-1);
    expect(order.indexOf("setTyping")).toBeLessThan(order.indexOf("typeLikeYou"));
    expect(host.querySelector('[data-testid="typing-card"]')).toBeNull();
  });

  it("couldn't turn it on: nothing typed, said plainly", async () => {
    const { sent } = fakeChrome({ turnOn: false });
    await render({ tabId: 5 });
    await act(async () => button("Allow typing").click());
    await act(flush);
    expect(sent.some((m) => m.type === "typeLikeYou")).toBe(false);
    expect(host.textContent).toContain("Couldn't turn it on.");
  });

  it("Not now: quiet for 7 days; no card while it's quiet, turned off, already allowed, or nothing needs it", async () => {
    fakeChrome();
    await render({ tabId: 5 });
    await act(async () => button("Not now").click());
    const [[saved]] = globalThis.chrome.storage.local.set.mock.calls;
    expect(saved.je_typing_not_now - Date.now()).toBeGreaterThan(6.9 * 24 * 3600_000);
    for (const st of [{ notNowUntil: Date.now() + 60_000 }, { state: "off" }, { state: "granted" }, { need: 0 }]) {
      act(() => root?.unmount());
      host?.remove();
      fakeChrome(st);
      await render({ tabId: 5 });
      expect(host.querySelector('[data-testid="typing-card"]'), JSON.stringify(st)).toBeNull();
    }
  });
});

// ---- 5. Review fixes (PR #205) --------------------------------------------------

describe("review: never a real Enter or Tab, one box and one key at a time, only the box it drives", () => {
  /** A driver that records each request and types like the fake above; `onType(n)` runs before the n-th key. */
  function recDriver(doc, { onType = () => {} } = {}) {
    const reqs = [];
    let n = 0;
    return {
      reqs,
      run: vi.fn(async (ops) => {
        reqs.push(ops);
        for (const op of ops) {
          const el = doc.activeElement;
          if (op.op === "clear" && el) el.value = "";
          if (op.op === "type" && el) {
            onType(++n, op);
            const at = doc.activeElement;
            if (at && "value" in at) at.value += op.text;
          }
        }
        return { ok: true };
      }),
    };
  }
  afterEach(() => resetTrusted());

  it("background: a line break or a tab is never typed, Enter and Tab are never pressed", () => {
    for (const text of ["a\nb", "a\rb", "a\tb", "\n"]) expect(validOp({ op: "type", text }), JSON.stringify(text)).toBe(false);
    expect(validOp({ op: "key", key: "Enter" })).toBe(false);
    expect(validOp({ op: "key", key: "Tab" })).toBe(false);
    expect(validOp({ op: "key", key: "ArrowDown" })).toBe(true);
  });

  it("a one-line box gets spaces for line breaks; a text area with several lines is left to the rungs below", async () => {
    const doc = parse(`<label for="a">Street</label><input id="a"><label for="t">About</label><textarea id="t"></textarea>`);
    const drv = recDriver(doc);
    setTrustedDriver(drv);
    const a = doc.getElementById("a");
    const res = await writeTrusted({ id: "a", el: a, kind: "text", question: "Street", hints: {} }, ["12 Ferry Lane\nUnit 4\tRear"]);
    const typed = drv.reqs.flat().filter((o) => o.op === "type").map((o) => o.text);
    expect(typed.join("")).toBe("12 Ferry Lane Unit 4 Rear");
    expect(typed.some((t) => /[\r\n\t]/.test(t))).toBe(false);
    expect(res.ok).toBe(true);
    resetTrusted();
    const before = drv.reqs.length;
    const t = doc.getElementById("t");
    const r2 = await writeTrusted({ id: "t", el: t, kind: "textarea", question: "About", hints: {} }, ["Line one\nLine two"]);
    expect(r2.ok).toBe(false);
    expect(drv.reqs.slice(before).flat().filter((o) => o.op === "type")).toEqual([]);
  });

  it("one key per request; a page that moves the focus mid-typing never gets the rest", async () => {
    const doc = parse(`<label for="a">Postal code</label><input id="a"><input id="b">`);
    const a = doc.getElementById("a");
    const b = doc.getElementById("b");
    const drv = recDriver(doc, { onType: (n) => n === 2 && b.focus() });
    setTrustedDriver(drv);
    const res = await writeTrusted({ id: "a", el: a, kind: "text", question: "Postal code", hints: {} }, ["97999"]);
    expect(res.ok).toBe(false);
    const keys = drv.reqs.filter((r) => r.some((o) => o.op === "type"));
    expect(keys.every((r) => r.length === 1 && r[0].text.length === 1)).toBe(true);
    // "9" went in; the page moved focus as the 2nd key went down — and nothing after it.
    expect(keys).toHaveLength(2);
    expect(b.value).toBe("7");
  });

  it("two writers never interleave: one request at a time per tab, one box at a time in the page", async () => {
    // Background: two requests for one tab at once come out one after the other.
    const d = fakeDebugger();
    const slow = d.sendCommand;
    d.sendCommand = vi.fn(async (...a) => {
      await new Promise((r) => setTimeout(r, 2));
      return slow(...a);
    });
    const { tr } = make(d);
    await Promise.all([tr.run(1, [{ op: "type", text: "ab" }]), tr.run(1, [{ op: "type", text: "cd" }])]);
    expect(d.sent.filter((e) => e.type === "keyDown").map((e) => e.text).join("")).toBe("abcd");
    // Page: a second box waits for the first box's last key.
    const doc = parse(`<input id="a"><input id="b">`);
    const order = [];
    setTrustedDriver({
      run: async (ops) => {
        for (const op of ops) if (op.op === "type") order.push(`${doc.activeElement.id}:${op.text}`);
        await new Promise((r) => setTimeout(r, 1));
        for (const op of ops) if (op.op === "type") doc.activeElement.value += op.text;
        return { ok: true };
      },
    });
    const box = (id) => ({ id, el: doc.getElementById(id), kind: "text", question: id, hints: {} });
    await Promise.all([writeTrusted(box("a"), ["12"]), writeTrusted(box("b"), ["34"])]);
    expect(order).toEqual(["a:1", "a:2", "b:3", "b:4"]);
  });

  it("only the box it drives: a trusted event on another box is still the user's, and a real click elsewhere is stopped and ends rung 3", async () => {
    const doc = parse(`<input id="a"><button id="next">Next</button><input id="c">`);
    const a = doc.getElementById("a");
    const seen = {};
    let first = true;
    setTrustedDriver({
      run: async (ops) => {
        if (first && ops.some((o) => o.op === "type")) {
          first = false;
          seen.box = trustedFor(a);
          seen.other = trustedFor(doc.getElementById("c"));
          const ev = (target) => ({ isTrusted: true, target, composedPath: () => [target], preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() });
          seen.onBox = ev(a);
          guardTrusted(seen.onBox);
          seen.elsewhere = ev(doc.getElementById("next"));
          guardTrusted(seen.elsewhere);
        }
        for (const op of ops) if (op.op === "type") doc.activeElement.value += op.text;
        return { ok: true };
      },
    });
    const res = await writeTrusted({ id: "a", el: a, kind: "text", question: "Code", hints: {} }, ["123"]);
    expect(seen.box).toBe(true);
    expect(seen.other).toBe(false);
    expect(seen.onBox.preventDefault).not.toHaveBeenCalled();
    expect(seen.elsewhere.preventDefault).toHaveBeenCalled();
    expect(seen.elsewhere.stopImmediatePropagation).toHaveBeenCalled();
    // The user's click ended it: no more keys in this press.
    expect(res.ok).toBe(false);
    expect(a.value).toBe("1");
  });

  it("a label that belongs to another control is never 'part of the box'", () => {
    const doc = parse(`<div><label id="l" for="other">Other</label><input id="m"></div><input id="other">`);
    expect(hitsTarget(doc.getElementById("m"), doc.getElementById("l"))).toBe(false);
    const own = parse(`<div><label id="l" for="m">Month</label><input id="m"></div>`);
    expect(hitsTarget(own.getElementById("m"), own.getElementById("l"))).toBe(true);
  });

  it("a frame's point counts only when, in the parent page, it lands on the frame itself (not a banner over it)", () => {
    const fe = { getBoundingClientRect: () => ({ left: 100, top: 50 }), clientLeft: 0, clientTop: 0 };
    let under = fe;
    const top = { document: { elementFromPoint: () => under }, getComputedStyle: () => ({ paddingLeft: "0", paddingTop: "0" }) };
    top.top = top;
    const frame = { top, parent: top, frameElement: fe };
    const el = { isConnected: true, ownerDocument: { defaultView: frame } };
    expect(pointInTab(el, 10, 20)).toEqual({ x: 110, y: 70 });
    under = { banner: true };
    expect(pointInTab(el, 10, 20)).toBeNull();
  });
});

describe("review: never in a run the user isn't watching (Apply for me, Claude's fill_page)", () => {
  afterEach(() => delete globalThis.chrome);

  it("a press made for a run tells the page not to use Chrome's own typing; the user's own press doesn't", async () => {
    const asked = [];
    const noop = async () => {};
    globalThis.chrome = {
      runtime: { getManifest: () => ({ content_scripts: [] }), sendMessage: async () => {} },
      storage: { session: { get: async () => ({}), set: noop, remove: noop } },
      tabs: {
        sendMessage: async (_tab, msg) => {
          if (msg.type === "runAutofill") asked.push(msg);
          return { ok: true, filled: 1, need: 0, seen: 3 };
        },
        get: async () => ({ id: 3, url: "https://careers.example/apply" }),
      },
      scripting: { executeScript: async () => [] },
      action: { setBadgeText: noop, setBadgeBackgroundColor: noop, setTitle: noop },
    };
    const presence = createFillPresence({ notify: () => {} });
    await presence.press(3, { trusted: false });
    await presence.press(3);
    expect(asked[0]).toMatchObject({ type: "runAutofill", trusted: false });
    expect(asked[1].trusted).toBeUndefined();
  });

  it("the page: a run's press never climbs to rung 3", async () => {
    const { drv, s, trustedState } = setup();
    // What run({trusted: false}) does: Chrome's own typing not allowed for this press.
    s.allowTrusted(false);
    await s.fillKnown(copy());
    expect(drv.run).not.toHaveBeenCalled();
    expect(trustedState).not.toHaveBeenCalled();
  });
});
