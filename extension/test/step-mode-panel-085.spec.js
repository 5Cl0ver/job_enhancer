// @vitest-environment happy-dom
// Spec 085 (the owner's 2026-12-16 request), the panel's side of the choice:
// the card asked once, the choice in Settings (radio-style, one sentence
// each), and One page at a time's Next page button (shown, why not, the
// review page). The page's side is in test/step-mode-085.spec.js.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { MODES, NextPage, StepModeAsk, StepModeChoice, StepModeSetting, nextWhy } from "../panel/src/views/StepMode.tsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root = null;
let host = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  delete globalThis.chrome;
});

/** chrome.storage.sync and runtime.sendMessage, as the panel sees them. */
function fakeChrome(sync = {}, reply = { ok: true, moved: true }) {
  const store = { ...sync };
  const listeners = new Set();
  const sendMessage = vi.fn(async () => reply);
  globalThis.chrome = {
    runtime: { sendMessage },
    storage: {
      sync: {
        get: async (keys) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in store).map((k) => [k, store[k]])),
        set: async (o) => {
          const changes = Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { oldValue: store[k], newValue: v }]));
          Object.assign(store, o);
          for (const l of listeners) l(changes, "sync");
        },
        remove: async (k) => {
          const keys = Array.isArray(k) ? k : [k];
          const changes = Object.fromEntries(keys.filter((x) => x in store).map((x) => [x, { oldValue: store[x] }]));
          for (const x of keys) delete store[x];
          if (Object.keys(changes).length) for (const l of listeners) l(changes, "sync");
        },
      },
      onChanged: { addListener: (l) => listeners.add(l), removeListener: (l) => listeners.delete(l) },
    },
  };
  return { store, sendMessage };
}

async function show(el) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(el));
  await act(async () => {}); // the setting read
  return host;
}
const buttons = () => [...host.querySelectorAll("button")];
const byText = (re) => buttons().find((b) => re.test(b.textContent));
const click = (b) => act(async () => b.dispatchEvent(new MouseEvent("click", { bubbles: true })));

describe("asked once: \"How should Job Catcher move through applications?\"", () => {
  it("nothing chosen yet: the card with its two choices and where to change it", async () => {
    fakeChrome();
    await show(React.createElement(StepModeAsk));
    const card = host.querySelector("[data-testid=step-mode-ask]");
    expect(card.textContent).toContain("How should Job Catcher move through applications?");
    expect(byText(/One page at a time — I press Next/)).toBeTruthy();
    expect(byText(/The whole application, up to the review page/)).toBeTruthy();
    expect(card.textContent).toContain("You can change this any time in Settings.");
  });

  it("a pick is kept (je_step_mode) and the card goes", async () => {
    const { store } = fakeChrome();
    await show(React.createElement(StepModeAsk));
    await click(byText(/The whole application/));
    expect(store.je_step_mode).toBe("whole");
    expect(host.querySelector("[data-testid=step-mode-ask]")).toBeNull();
  });

  it("\"One page at a time — I press Next\" is kept too", async () => {
    const { store } = fakeChrome();
    await show(React.createElement(StepModeAsk));
    await click(byText(/One page at a time/));
    expect(store.je_step_mode).toBe("page");
  });

  it("already chosen, or the old Keep going switch on: never asked", async () => {
    for (const sync of [{ je_step_mode: "page" }, { je_step_mode: "whole" }, { je_keep_going: true }]) {
      fakeChrome(sync);
      await show(React.createElement(StepModeAsk));
      expect(host.querySelector("[data-testid=step-mode-ask]"), JSON.stringify(sync)).toBeNull();
      act(() => root.unmount());
      host.remove();
      root = null;
    }
  });
});

describe("the choice in Settings: radio-style, one plain sentence each", () => {
  it("two choices with their sentences; not chosen yet: neither ticked, and it says one page at a time until a pick", async () => {
    fakeChrome();
    await show(React.createElement(StepModeSetting));
    const radios = [...host.querySelectorAll("[role=radio]")];
    expect(radios.map((r) => r.textContent)).toEqual(MODES.map((m) => `${m.title}${m.says}`));
    expect(radios.every((r) => r.getAttribute("aria-checked") === "false")).toBe(true);
    expect(host.querySelector("[data-testid=step-mode-line]").textContent).toBe("Not chosen yet: one page at a time until you pick.");
  });

  it("a press picks it and keeps it; the old switch goes", async () => {
    const { store } = fakeChrome({ je_keep_going: true });
    await show(React.createElement(StepModeSetting));
    const radios = () => [...host.querySelectorAll("[role=radio]")];
    expect(radios()[1].getAttribute("aria-checked")).toBe("true"); // the old switch on: the whole application
    await click(radios()[0]);
    expect(store).toEqual({ je_step_mode: "page" });
    expect(radios()[0].getAttribute("aria-checked")).toBe("true");
    expect(host.querySelector("[data-testid=step-mode-line]").textContent).toMatch(/You press Next page here/);
  });

  it("the whole application with Super autofill off says it needs it", async () => {
    fakeChrome({ je_step_mode: "whole", je_super: false });
    await show(React.createElement(StepModeChoice, { compact: true }));
    expect(host.textContent).toContain("Moving through pages");
    expect(host.querySelector("[data-testid=keep-going-line]").textContent).toMatch(/Works only while Super autofill is on/);
  });
});

describe("One page at a time: the Next page button", () => {
  it("ready: a big Next page button; pressing it asks the frame that holds the step, once", async () => {
    const { sendMessage } = fakeChrome();
    await show(React.createElement(NextPage, { next: { ready: true, frameId: 4 }, tabId: 9, filling: false }));
    const b = host.querySelector("[data-testid=next-page]");
    expect(b.textContent).toContain("Next page");
    expect(host.textContent).toContain("Never Submit");
    await click(b);
    // Pressed once (086 C's review only reads its list: "reviewGet").
    expect(sendMessage.mock.calls.filter(([m]) => m.type !== "reviewGet")).toEqual([[{ type: "nextPage", tabId: 9, frameId: 4 }]]);
  });

  it("not ready: why instead of the button (\"2 boxes need you first\")", async () => {
    fakeChrome();
    await show(React.createElement(NextPage, { next: { ready: false, why: "needs_you", need: 2 }, tabId: 9, filling: false }));
    expect(host.querySelector("[data-testid=next-page]")).toBeNull();
    expect(host.querySelector("[data-testid=next-page-why]").textContent).toBe("2 boxes need you first.");
  });

  it("each reason in plain words", () => {
    expect(nextWhy({ why: "needs_you", need: 1 })).toBe("1 box needs you first.");
    expect(nextWhy({ why: "needs_you" })).toBe("A box needs you first.");
    expect(nextWhy({ why: "user_busy" })).toMatch(/working on the page/);
    expect(nextWhy({ why: "error" })).toMatch(/error/);
    expect(nextWhy({ why: "sign_in" })).toMatch(/sign-in/);
    expect(nextWhy({ why: "no_change" })).toMatch(/didn't move the page/);
    expect(nextWhy({ why: "unsure" })).toMatch(/No clear Next button/);
  });

  it("the review page: no Next button, the user presses Submit", async () => {
    fakeChrome();
    await show(React.createElement(NextPage, { next: { review: true }, tabId: 9, filling: false }));
    expect(host.querySelector("[data-testid=next-page]")).toBeNull();
    expect(host.querySelector("[data-testid=next-page-review]").textContent).toBe("Review page reached: check everything and press Submit yourself.");
  });

  it("while filling, or with nothing to say: nothing shown", async () => {
    fakeChrome();
    await show(React.createElement(NextPage, { next: { ready: true }, tabId: 9, filling: true }));
    expect(host.textContent).toBe("");
    act(() => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(React.createElement(NextPage, { next: undefined, tabId: 9, filling: false })));
    expect(host.textContent).toBe("");
  });

  it("a press the page refused says why", async () => {
    fakeChrome({}, { ok: false, why: "no_change" });
    await show(React.createElement(NextPage, { next: { ready: true }, tabId: 9, filling: false }));
    await click(host.querySelector("[data-testid=next-page]"));
    expect(host.querySelector("[data-testid=next-page-note]").textContent).toMatch(/didn't move the page/);
  });
});
