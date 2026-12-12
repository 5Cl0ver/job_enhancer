// 071 C-2: learning is always automatic — WHEN an application's answers are
// learned. The page's own Next / Continue in every wording ("Next →",
// "Continue ›", "Save & continue to next step", an icon button), the form's
// submit and the page going away as before, and — only when the user changed
// something — a one-page application's step change and the tab being hidden.
// Invented pages only.
import { describe, expect, it, vi } from "vitest";
import { Window } from "happy-dom";
import { HIDDEN_QUIET_MS, IDLE_KEEP_MS, advanceButtonIn, buttonLabel, createCapture, isAdvanceLabel, plainLabel, watchCapture } from "../src/autofill/capture.js";

// The exact-label rule autofill.entry.js used before 071 C-2 (kept here to show what it missed).
const OLD_ADVANCE = /^(next( step)?|continue|save (and|&) continue|save (and|&) next|review( (my )?application)?|submit( (my )?application)?|apply|send( (my )?application)?|proceed)$/i;

describe("isAdvanceLabel: every way a page says 'next'", () => {
  const MOVES_ON = ["Next →", "Continue ›", "Save & continue to next step", "Next step", "Next", "Continue", "Save and Continue", "NEXT ›", "› Next", "Next >", "Continue »", "Save & Next", "Continue to next step", "Go to next step", "Review application", "Submit application", "Submit my application", "Apply", "Proceed", "Next page", "Save & continue →"];
  it.each(MOVES_ON)("%s moves on", (label) => expect(isAdvanceLabel(label)).toBe(true));

  it("the old exact label missed the arrows, chevrons and longer wordings (the 071 C-2 bug)", () => {
    for (const label of ["Next →", "Continue ›", "Save & continue to next step", "Continue to next step"]) expect(OLD_ADVANCE.test(label)).toBe(false);
  });

  const STAYS = ["Next job", "Save job", "Apply filters", "Apply now to 3 jobs", "Continue shopping", "Back", "‹ Previous", "Save draft", "Add another", "Next week", "Upload résumé", "", "Submit a ticket to support about this page please"];
  it.each(STAYS)("%s never counts", (label) => expect(isAdvanceLabel(label)).toBe(false));

  it("Submit and Apply still count, exactly as before (never a new meaning)", () => {
    for (const label of ["submit", "Submit application", "apply", "send application", "review my application"]) {
      expect(OLD_ADVANCE.test(label)).toBe(true);
      expect(isAdvanceLabel(label)).toBe(true);
    }
  });

  it("plainLabel drops arrows and says & as 'and'", () => {
    expect(plainLabel("  Save &amp; ".replace("&amp;", "&") + "continue → ")).toBe("save and continue");
    expect(plainLabel("❯ Next")).toBe("next");
  });
});

function page(html) {
  const w = new Window({ url: "https://apply.fernbrook.example/jobs/7/apply" });
  w.document.body.innerHTML = html;
  return { win: w, doc: w.document };
}

describe("buttonLabel / advanceButtonIn: icon buttons and the click's path", () => {
  it("an icon-only button is read by its aria-label, then its title", () => {
    const { doc } = page('<button id="a" aria-label="Next"><svg></svg></button><button id="b" title="Continue">→</button><button id="c" aria-label="Close"></button>');
    expect(buttonLabel(doc.getElementById("a"))).toBe("Next");
    expect(buttonLabel(doc.getElementById("b"))).toBe("Continue");
    expect(advanceButtonIn([doc.getElementById("a")])).toBe(doc.getElementById("a"));
    expect(advanceButtonIn([doc.getElementById("b")])).toBe(doc.getElementById("b"));
    expect(advanceButtonIn([doc.getElementById("c")])).toBeNull();
  });

  it("a submit input's value, a span inside a button", () => {
    const { doc } = page('<form><input type="submit" id="s" value="Save &amp; Continue"><button id="n"><span id="in">Continue ›</span></button></form>');
    expect(advanceButtonIn([doc.getElementById("s")])).toBeTruthy();
    expect(advanceButtonIn([doc.getElementById("in"), doc.getElementById("n")])).toBe(doc.getElementById("n"));
  });

  it("never Job Catcher's own on-page buttons", () => {
    const { doc } = page('<button id="n">Next</button>');
    expect(advanceButtonIn([doc.getElementById("n"), { tagName: "JEC-UI-PANEL" }])).toBeNull();
  });
});

const ev = (type, target, trusted = true) => ({ type, isTrusted: trusted, target, composedPath: () => [target] });

describe("createCapture: when a moment learns", () => {
  it("a press of Next always learns (as before)", () => {
    const notice = vi.fn();
    const c = createCapture({ notice });
    c.onAdvance();
    expect(notice).toHaveBeenCalledTimes(1);
  });

  it("a one-page application's step change learns once the user changed something — and only then", () => {
    const { doc } = page('<input id="t"><select id="s"><option>Days</option><option>Nights</option></select>');
    const notice = vi.fn();
    const c = createCapture({ notice });
    c.onStepChange();
    expect(notice).not.toHaveBeenCalled(); // nothing changed on this step
    c.onEvent(ev("change", doc.getElementById("s")));
    expect(c.dirty).toBe(true);
    c.onStepChange();
    expect(notice).toHaveBeenCalledTimes(1);
    expect(c.dirty).toBe(false);
    c.onStepChange();
    expect(notice).toHaveBeenCalledTimes(1);
  });

  it("the tab hidden learns only after a change, once the answers were left alone 5 s", () => {
    const { doc } = page('<input id="t">');
    const notice = vi.fn();
    let t0 = 1000;
    const c = createCapture({ notice, now: () => t0 });
    c.onHidden();
    expect(notice).not.toHaveBeenCalled();
    const t = doc.getElementById("t");
    c.onEvent(ev("input", t));
    expect(c.dirty).toBe(false); // still typing
    c.onEvent(ev("focusout", t)); // left the box: that's a change
    expect(c.dirty).toBe(true);
    t0 += HIDDEN_QUIET_MS;
    c.onHidden();
    expect(notice).toHaveBeenCalledTimes(1);
    expect(notice).toHaveBeenCalledWith("hidden");
  });

  it("a tab switch mid-typing never learns a half-typed answer (review S4)", () => {
    const { doc } = page('<input id="a"><input id="b">');
    const notice = vi.fn();
    let t0 = 1000;
    const c = createCapture({ notice, now: () => t0 });
    c.onEvent(ev("change", doc.getElementById("a"))); // one answer done
    t0 += 10_000;
    c.onEvent(ev("input", doc.getElementById("b"))); // "Tor…" typed, then the tab is switched
    c.onHidden();
    expect(notice).not.toHaveBeenCalled();
    // The box left (the switch blurs it): still too fresh.
    c.onEvent(ev("focusout", doc.getElementById("b")));
    t0 += 1000;
    c.onHidden();
    expect(notice).not.toHaveBeenCalled();
    // Left alone long enough, or Next pressed: learned.
    t0 += HIDDEN_QUIET_MS;
    c.onHidden();
    expect(notice).toHaveBeenCalledTimes(1);
  });

  it("each moment says why (the step change learns only what was read before it)", () => {
    const { doc } = page('<input id="t">');
    const notice = vi.fn();
    const c = createCapture({ notice });
    c.onAdvance();
    c.onLeave();
    c.onEvent(ev("change", doc.getElementById("t")));
    c.onStepChange();
    expect(notice.mock.calls.map((x) => x[0])).toEqual(["advance", "leave", "step"]);
  });

  it("Job Catcher's own writes (untrusted, or its own trusted keys) never make the page dirty", () => {
    const { doc } = page('<input id="t">');
    const c = createCapture({ notice: () => {} });
    const t = doc.getElementById("t");
    c.onEvent(ev("change", t, false));
    c.onEvent(ev("change", t), { ours: true });
    c.onEvent(ev("input", t), { ours: true });
    c.onEvent(ev("focusout", t));
    expect(c.dirty).toBe(false);
  });

  it("onDirty: told at the user's change, while the step's boxes are still on the page", () => {
    const { doc } = page('<input id="t">');
    const onDirty = vi.fn();
    const c = createCapture({ notice: () => {}, onDirty });
    const t = doc.getElementById("t");
    c.onEvent(ev("input", t));
    expect(onDirty).not.toHaveBeenCalled();
    c.onEvent(ev("change", t));
    expect(onDirty).toHaveBeenCalledTimes(1);
  });

  it("a button or a file box is no answer", () => {
    const { doc } = page('<button id="b">Next</button><input type="file" id="f">');
    const c = createCapture({ notice: () => {} });
    c.onEvent(ev("change", doc.getElementById("b")));
    c.onEvent(ev("change", doc.getElementById("f")));
    expect(c.dirty).toBe(false);
  });
});

describe("watchCapture: wired into a page", () => {
  function wired(html, ours = () => false) {
    const { win, doc } = page(html);
    const notice = vi.fn();
    const clock = { t: 1000 };
    const capture = createCapture({ notice, now: () => clock.t });
    const off = watchCapture({ doc, win, capture, ours });
    return { win, doc, notice, capture, off, clock };
  }

  it("'Next →' clicked by the user learns (fails with the old exact label)", () => {
    const { doc, notice } = wired('<button id="n">Next →</button><button id="j">Next job</button>');
    doc.getElementById("j").click();
    expect(notice).not.toHaveBeenCalled();
    doc.getElementById("n").click();
    expect(notice).toHaveBeenCalledTimes(1);
  });

  it("the user's change then a hidden tab learns; a hidden tab alone doesn't", () => {
    const { doc, notice, clock } = wired('<input id="t">');
    const hide = () => {
      Object.defineProperty(doc, "visibilityState", { value: "hidden", configurable: true });
      doc.dispatchEvent(new doc.defaultView.Event("visibilitychange"));
    };
    hide();
    expect(notice).not.toHaveBeenCalled();
    const t = doc.getElementById("t");
    // happy-dom's dispatched events aren't trusted: the user's own change, as the browser sends it.
    const change = new doc.defaultView.Event("change", { bubbles: true });
    Object.defineProperty(change, "isTrusted", { value: true });
    t.dispatchEvent(change);
    hide();
    expect(notice).not.toHaveBeenCalled(); // just changed: not yet
    clock.t += HIDDEN_QUIET_MS;
    hide();
    expect(notice).toHaveBeenCalledTimes(1);
  });

  it("the form's submit and the page going away learn, as before", () => {
    const { win, doc, notice } = wired('<form id="f"><input></form>');
    doc.getElementById("f").dispatchEvent(new doc.defaultView.Event("submit", { bubbles: true }));
    win.dispatchEvent(new win.Event("pagehide"));
    expect(notice).toHaveBeenCalledTimes(2);
  });

  it("a box Job Catcher is writing never marks the page", () => {
    const { doc, capture } = wired('<input id="t">', () => true);
    const change = new doc.defaultView.Event("change", { bubbles: true });
    Object.defineProperty(change, "isTrusted", { value: true });
    doc.getElementById("t").dispatchEvent(change);
    expect(capture.dirty).toBe(false);
  });

  it("unwires cleanly", () => {
    const { doc, notice, off } = wired('<button id="n">Continue ›</button>');
    off();
    doc.getElementById("n").click();
    expect(notice).not.toHaveBeenCalled();
  });
});

describe("createCapture: kept a moment after the user stops (074 C)", () => {
  /** Timers by hand: `run()` fires the waiting one. */
  function clock() {
    let t = 1000;
    let pending = null;
    return {
      now: () => t,
      tick: (ms) => (t += ms),
      timers: { set: (f) => (pending = f), clear: () => (pending = null) },
      run: () => {
        const f = pending;
        pending = null;
        f?.();
      },
      get waiting() {
        return !!pending;
      },
    };
  }

  it("idle IDLE_KEEP_MS after the last keystroke: onIdle once, never per keystroke", () => {
    const { doc } = page('<input id="t">');
    const k = clock();
    const onIdle = vi.fn();
    const notice = vi.fn();
    const c = createCapture({ notice, onIdle, now: k.now, timers: k.timers });
    const t = doc.getElementById("t");
    c.onEvent(ev("input", t));
    k.tick(500);
    c.onEvent(ev("input", t)); // still typing: the wait starts again
    k.tick(IDLE_KEEP_MS - 1);
    k.run();
    expect(onIdle).not.toHaveBeenCalled(); // a keystroke less than the wait ago
    expect(k.waiting).toBe(true);
    k.tick(1);
    k.run();
    expect(onIdle).toHaveBeenCalledTimes(1);
    expect(notice).not.toHaveBeenCalled(); // not a learning moment: Next still learns as before
    expect(c.dirty).toBe(false);
  });

  it("Job Catcher's own writes and untrusted events never start it", () => {
    const { doc } = page('<input id="t">');
    const k = clock();
    const onIdle = vi.fn();
    const c = createCapture({ notice: vi.fn(), onIdle, now: k.now, timers: k.timers });
    c.onEvent(ev("input", doc.getElementById("t")), { ours: true });
    c.onEvent(ev("change", doc.getElementById("t"), false));
    expect(k.waiting).toBe(false);
  });

  it("a press of Next stops the wait (learned there already)", () => {
    const { doc } = page('<input id="t">');
    const k = clock();
    const onIdle = vi.fn();
    const c = createCapture({ notice: vi.fn(), onIdle, now: k.now, timers: k.timers });
    c.onEvent(ev("change", doc.getElementById("t")));
    c.onAdvance();
    expect(k.waiting).toBe(false);
  });
});

describe("createCapture: typingIn (074 C review)", () => {
  it("a box typed in counts as still being typed until it's left or changed", () => {
    const { doc } = page('<input id="t">');
    const c = createCapture({ notice: vi.fn() });
    const t = doc.getElementById("t");
    c.onEvent(ev("input", t));
    expect(c.typingIn(t)).toBe(true);
    c.onEvent(ev("change", t));
    expect(c.typingIn(t)).toBe(false);
    c.onEvent(ev("input", t));
    c.onEvent(ev("focusout", t));
    expect(c.typingIn(t)).toBe(false);
  });
});
