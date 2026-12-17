// Spec 085, the owner's 2026-12-16 request: "Keep going" becomes a clear
// choice of how Job Catcher moves through multi-step applications.
//   - "page"  One page at a time (the default): after a fill, the panel shows
//             a "Next page" button once the step is ready; nothing moves
//             until the user presses it.
//   - "whole" The whole application, up to the review page (B2's runner).
// Saved real pages: test/bank/pages (Taleo, Workday, Oracle, iCIMS); every
// name in them invented. The Workday review step is the hand-made fixture
// test/fixtures/workday-review-085.html.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import * as keepGoing from "../src/autofill/keepGoing.js";
import { STEP_MODE_KEY, OLD_KEEP_GOING_KEY, afterStepPlan, chosenStepMode, migrateStepMode, saveStepMode, stepModeOf } from "../src/autofill/stepMode.js";
import { stepName } from "../src/autofill/applyPage.js";

// New here (read off the module so the file loads before they exist).
const { nextPageState, emptyRequiredBoxes } = keepGoing;

const here = dirname(fileURLToPath(import.meta.url));
function page(html, url = "https://apply.example.com/job/1/apply") {
  const win = new Window({ url });
  win.document.write(html);
  return win.document;
}
const file = (...p) => readFileSync(join(here, ...p), "utf8");
const bank = (name, url) => page(file("bank", "pages", `${name}.html`), url);
const fixture = (name, url) => page(file("fixtures", `${name}.html`), url);
const form = (footer, more = "") => page(`<main><h1>Your details</h1><form><label for="n">Name</label><input id="n" value="Alex">${more}${footer}</form></main>`);
const label = (el) => (el ? (el.tagName === "INPUT" ? el.value : el.textContent).trim() || el.getAttribute("aria-label") : null);

const CLEAN = { entries: [{ id: "a" }], need_you: [], check: [], suggestions: [], already: [] };
const WORKDAY = "https://brightwater.wd5.myworkdayjobs.com/en-US/External/job/Patient-Access_R-1/apply/applyManually";

/** A saved step as a fill leaves it: every required box answered. */
function answered(doc) {
  for (let i = 0, el; i < 100 && (el = keepGoing.emptyRequiredBox(doc)); i++) {
    if (el.type === "checkbox" || el.type === "radio") el.checked = true;
    else if (el.tagName === "SELECT") el.selectedIndex = el.options.length - 1;
    else if ("value" in el && el.tagName !== "BUTTON") el.value = "Filled";
    else el.textContent = "Filled";
  }
  return doc;
}
const state = (doc, more = {}) => nextPageState({ doc, url: doc.location.href, report: CLEAN, presence: { form: true, app: true }, stepName: stepName(doc), ...more });

// ---- The choice, kept in chrome.storage.sync ----------------------------------

/** A chrome.storage.sync stand-in. */
function memory(start = {}) {
  const store = { ...start };
  return {
    store,
    get: async (keys) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in store).map((k) => [k, store[k]])),
    set: async (o) => void Object.assign(store, o),
    remove: async (k) => void (Array.isArray(k) ? k : [k]).forEach((x) => delete store[x]),
  };
}

describe("the choice: one sync key, je_step_mode", () => {
  it("\"page\" or \"whole\" as saved; nothing saved: not chosen yet, and Job Catcher behaves as one page at a time", () => {
    expect(STEP_MODE_KEY).toBe("je_step_mode");
    expect(chosenStepMode({ je_step_mode: "page" })).toBe("page");
    expect(chosenStepMode({ je_step_mode: "whole" })).toBe("whole");
    expect(chosenStepMode({})).toBeNull();
    expect(chosenStepMode(null)).toBeNull();
    expect(chosenStepMode({ je_step_mode: "everything" })).toBeNull();
    expect(stepModeOf({})).toBe("page");
    expect(stepModeOf({ je_step_mode: "bogus" })).toBe("page");
    expect(stepModeOf({ je_step_mode: "whole" })).toBe("whole");
  });

  it("the old Keep going switch: on is the whole application; off, or anything else, is not chosen yet", () => {
    expect(chosenStepMode({ je_keep_going: true })).toBe("whole");
    for (const v of [false, "true", 1, null, undefined]) expect(chosenStepMode({ je_keep_going: v })).toBeNull();
    // A choice made wins over the old switch.
    expect(chosenStepMode({ je_step_mode: "page", je_keep_going: true })).toBe("page");
  });

  it("migration: je_keep_going true → \"whole\"; anything else → not chosen (asked once); the old key goes", async () => {
    const on = memory({ [OLD_KEEP_GOING_KEY]: true });
    expect(await migrateStepMode(on)).toBe("whole");
    expect(on.store).toEqual({ je_step_mode: "whole" });

    const off = memory({ [OLD_KEEP_GOING_KEY]: false });
    expect(await migrateStepMode(off)).toBeNull();
    expect(off.store).toEqual({});

    const none = memory();
    expect(await migrateStepMode(none)).toBeNull();
    expect(none.store).toEqual({});
  });

  it("migration never changes a choice already made, and runs again harmlessly", async () => {
    const s = memory({ je_step_mode: "page", [OLD_KEEP_GOING_KEY]: true });
    expect(await migrateStepMode(s)).toBe("page");
    expect(await migrateStepMode(s)).toBe("page");
    expect(s.store).toEqual({ je_step_mode: "page" });
  });

  it("saving a choice: only \"page\" or \"whole\"", async () => {
    const s = memory({ [OLD_KEEP_GOING_KEY]: true });
    await saveStepMode(s, "page");
    expect(s.store).toEqual({ je_step_mode: "page" });
    await saveStepMode(s, "nonsense");
    expect(s.store).toEqual({ je_step_mode: "page" });
  });

  it("one page at a time never auto-presses: only \"whole\" with keep filling on runs by itself", () => {
    expect(afterStepPlan({ mode: "page", keepOn: true })).toBe("button");
    expect(afterStepPlan({ mode: "page", keepOn: false })).toBe("button");
    // The whole application keeps B2's gate: keep filling (Super autofill) running for this application.
    expect(afterStepPlan({ mode: "whole", keepOn: true })).toBe("run");
    expect(afterStepPlan({ mode: "whole", keepOn: false })).toBe("button");
  });
});

// ---- The Next page button: shown, hidden, or why ------------------------------

describe("nextPageState: the Next page button is shown only when the step is ready", () => {
  it("a clean step with its own Next: ready, and the press is that Next", () => {
    const s = state(form(`<button type="button">Back</button><button type="button">Save and Continue</button>`));
    expect(s.ready).toBe(true);
    expect(label(s.press)).toBe("Save and Continue");
  });

  it("Workday (saved) as a fill leaves it: ready, its footer's Save and Continue", () => {
    const s = state(answered(bank("workday-3-step1", WORKDAY)));
    expect(s.ready).toBe(true);
    expect(s.press?.getAttribute("data-automation-id")).toBe("pageFooterNextButton");
  });

  it("not a multi-step page (no step button: one page with Submit): nothing shown", () => {
    expect(state(form(`<button type="submit">Submit application</button>`))).toBeNull();
    expect(state(form(``))).toBeNull();
  });

  it("a box left for the user: why, with how many (\"2 boxes need you first\")", () => {
    const need = { ...CLEAN, need_you: [{ id: "x" }, { id: "y" }] };
    expect(state(form(`<button type="button">Next</button>`), { report: need })).toEqual({ ready: false, why: "needs_you", need: 2 });
    // A flagged fill, a check, a suggestion count too.
    expect(state(form(`<button type="button">Next</button>`), { report: { ...CLEAN, check: [{ id: "c" }], suggestions: [{ id: "g" }] } })).toEqual({ ready: false, why: "needs_you", need: 2 });
    // Another frame's boxes for the user.
    expect(state(form(`<button type="button">Next</button>`), { otherNeeds: 1 })).toEqual({ ready: false, why: "needs_you", need: 1 });
  });

  it("required boxes nobody listed (Workday, saved, as loaded): why, counted from the page", () => {
    const doc = bank("workday-3-step1", WORKDAY);
    const s = state(doc);
    expect(s).toMatchObject({ ready: false, why: "needs_you" });
    expect(s.need).toBe(emptyRequiredBoxes(doc).length);
    expect(s.need).toBeGreaterThan(0);
  });

  it("the user typing on the page right now: why (user_busy), no button", () => {
    expect(state(form(`<button type="button">Next</button>`), { userBusy: true })).toEqual({ ready: false, why: "user_busy" });
  });

  it("the page's own error (Oracle, saved): why, no button", () => {
    expect(state(bank("oracle-1-step3"))).toMatchObject({ ready: false, why: "error" });
  });

  it("the review page: no Next button, \"review\" (the user presses Submit)", () => {
    expect(state(fixture("workday-review-085", WORKDAY))).toEqual({ review: true });
    // A last step with only Submit, reached by a Next page press: the review page too.
    expect(state(bank("oracle-1-step4"), { moved: true })).toEqual({ review: true });
  });

  it("a sign-in or account page (iCIMS's Create a Login, saved): nothing to press, nothing shown", () => {
    expect(state(bank("icims-1-step2"))).toBeNull();
  });
});

describe("pressing Next page uses the same safe picker: never Submit, Apply, agree, sign or certify", () => {
  const NEVER = ["Submit", "Submit application", "Apply", "Apply now", "Send", "Finish", "I agree", "Agree and continue", "Accept & continue", "Sign and continue", "Certify and continue", "Confirm", "Create account", "Sign in", "Review and Submit"];
  for (const words of NEVER) {
    it(`a page whose only button is "${words}": never ready`, () => {
      expect(state(form(`<button type="button">${words}</button>`))).toBeNull();
      expect(state(form(`<input type="submit" value="${words}">`))).toBeNull();
    });
  }

  it("Next beside Submit: the press is Next, never Submit", () => {
    const s = state(form(`<button type="button">Next</button><button type="submit">Submit</button>`));
    // A final Submit on show is the review: nothing is pressed.
    expect(s?.press).toBeUndefined();
  });

  it("a Continue the page says agrees (\"By clicking Continue, you agree…\"): never ready", () => {
    const doc = form(`<p>By clicking Continue, you agree to our Terms.</p><button type="button">Continue</button>`);
    expect(state(doc)?.ready).not.toBe(true);
  });

  it("two different step buttons: unsure, nothing shown", () => {
    expect(state(form(`<button type="button">Next</button><button type="button">Continue</button>`))).toBeNull();
  });
});

// ---- The background: page mode's state, the press marked across a page load ----

describe("the background (background/keepGoing.js): one page at a time", () => {
  async function setup(over = {}) {
    const { createKeepGoing } = await import("../src/background/keepGoing.js");
    const store = {};
    const storage = {
      get: async (k) => (k in store ? { [k]: store[k] } : {}),
      set: async (o) => Object.assign(store, o),
      remove: async (k) => void delete store[k],
    };
    let t = 1_000_000;
    const kg = createKeepGoing({
      storage,
      setting: async () => false, // one page at a time: Keep going's runner is off
      inRun: async () => false,
      keepFilling: async () => true,
      application: async (tab) => ({ job: null, app: { site: "a.example", id: tab.app || "1" } }),
      sameApplication: (a, b) => a?.app?.id === b?.app?.id,
      pressing: () => false,
      frames: async () => ({ 0: { need_you: [] }, 3: { need_you: [{ id: "x" }] } }),
      now: () => t,
      ...over,
    });
    return { kg, store, tick: (ms) => (t += ms) };
  }
  const sender = { tab: { id: 7, url: "https://a.example/apply" }, frameId: 0 };

  it("the runner never presses in page mode", async () => {
    const { kg } = await setup();
    expect(await kg.handle({ op: "press", step: "s1" }, sender)).toMatchObject({ ok: false, blocked: "off" });
  });

  it("page mode may show its button (with the other frames' boxes), never on an Apply for me / Claude run", async () => {
    const { kg } = await setup();
    expect(await kg.handle({ op: "page" }, sender)).toEqual({ ok: true, otherNeeds: 1, pressing: false });
    const run = await setup({ inRun: async () => true });
    expect(await run.kg.handle({ op: "page" }, sender)).toEqual({ ok: false, blocked: "run" });
  });

  it("a Next page press is marked for the tab: the page it loads (same application) fills, once", async () => {
    const { kg, store } = await setup();
    await kg.markNext(sender.tab);
    expect(store["je_next:7"]).toBeTruthy();
    expect(await kg.handle({ op: "loaded" }, sender)).toEqual({ ok: true, next: true });
    expect(await kg.handle({ op: "loaded" }, sender)).toEqual({ ok: true, next: false });
  });

  it("another application, a stale mark, or a cleared one: not filled", async () => {
    const { kg, tick } = await setup();
    await kg.markNext(sender.tab);
    expect(await kg.handle({ op: "loaded" }, { ...sender, tab: { ...sender.tab, app: "2" } })).toEqual({ ok: true, next: false });
    await kg.markNext(sender.tab);
    tick(60_000);
    expect(await kg.handle({ op: "loaded" }, sender)).toEqual({ ok: true, next: false });
    await kg.markNext(sender.tab);
    await kg.clearNext(7);
    expect(await kg.handle({ op: "loaded" }, sender)).toEqual({ ok: true, next: false });
  });
});
