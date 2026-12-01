// @vitest-environment happy-dom
// Spec 050 E — the panel you can read: a question's choices as 44 px taps
// (a search over many), long text two lines and a tap for all of it.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { CHOICES_CAP, TAP_MAX, choiceMode, filterChoices, tapChoices, typeItOffered } from "../panel/src/lib/choices.ts";
import { ChoicePicker, ClampText } from "../panel/src/ui/index.tsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root = null;
let host = null;
function render(el) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(el));
  return host;
}
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});

const DEVICE = ["Select One", "Mobile", "Home", "Work"];

describe("choices as taps", () => {
  it("drops the 'Select One' row and repeats; a few are buttons, many get a search", () => {
    expect(tapChoices(DEVICE)).toEqual(["Mobile", "Home", "Work"]);
    // Only the exact same words are one choice: "yes" and "Yes" may differ on the page.
    expect(tapChoices(["Yes", "Yes", "yes", "", "No"])).toEqual(["Yes", "yes", "No"]);
    expect(choiceMode(tapChoices(DEVICE))).toBe("buttons");
    expect(choiceMode(Array.from({ length: TAP_MAX + 1 }, (_, i) => `Choice ${i}`))).toBe("search");
    expect(choiceMode([])).toBe("none");
    expect(filterChoices(["United States", "United Kingdom", "Canada"], "unit king")).toEqual(["United Kingdom"]);
  });

  it("Phone Device Type: one 44 px button per choice; a tap answers it", async () => {
    const onPick = vi.fn(async () => true);
    const el = render(React.createElement(ChoicePicker, { options: DEVICE, label: "Phone Device Type", onPick }));
    const buttons = [...el.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Mobile", "Home", "Work"]);
    expect(el.querySelector("select")).toBeNull();
    for (const b of buttons) expect(b.className).toMatch(/\bmin-h-11\b/);
    await act(async () => buttons[0].click());
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0][0]).toBe("Mobile");
    expect(onPick.mock.calls[0][1]?.exact).toBeFalsy(); // a tap is the list's own choice
  });

  it("a choice the page didn't take says so", async () => {
    const el = render(React.createElement(ChoicePicker, { options: DEVICE, label: "Phone Device Type", onPick: async () => false }));
    await act(async () => el.querySelector("button").click());
    expect(el.textContent).toContain("The page didn't take “Mobile”");
  });

  it("many choices: a search box over them", async () => {
    const states = ["Oregon", "Ohio", "Oklahoma", "Nevada", "Utah", "Idaho", "Iowa", "Maine", "Texas", "Vermont"];
    const el = render(React.createElement(ChoicePicker, { options: states, label: "State", onPick: async () => true }));
    const search = el.querySelector('input[aria-label="Search the choices for State"]');
    expect(search).not.toBeNull();
    expect(el.querySelectorAll('[role="group"] button')).toHaveLength(10);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    await act(async () => {
      setter.call(search, "o");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect([...el.querySelectorAll('[role="group"] button')].map((b) => b.textContent)).toEqual(["Oregon", "Ohio", "Oklahoma", "Idaho", "Iowa", "Vermont"]);
    // A hit: no "Type it".
    expect([...el.querySelectorAll("button")].some((b) => b.textContent.startsWith("Type it"))).toBe(false);
  });

  it("no hit, or a list cut at 60: 'Type it' answers with what's typed", async () => {
    const onPick = vi.fn(async () => true);
    const states = ["Oregon", "Ohio", "Oklahoma", "Nevada", "Utah", "Idaho", "Iowa", "Maine", "Texas", "Vermont"];
    const el = render(React.createElement(ChoicePicker, { options: states, label: "State", onPick }));
    const search = el.querySelector('input[aria-label="Search the choices for State"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    await act(async () => {
      setter.call(search, "Wyoming");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const typeIt = [...el.querySelectorAll("button")].find((b) => b.textContent.startsWith("Type it"));
    expect(typeIt.textContent).toBe("Type it: “Wyoming”");
    await act(async () => typeIt.click());
    // Sent as an exact answer: never matched onto a different choice.
    expect(onPick).toHaveBeenCalledWith("Wyoming", { exact: true });
    const many = Array.from({ length: CHOICES_CAP }, (_, i) => `Choice ${i}`);
    expect(typeItOffered(many, "Choice 7", ["Choice 7"])).toBe(false); // a choice says exactly that: tap it
    expect(typeItOffered(many, "Choice 1x", [])).toBe(true);
    expect(typeItOffered(many, "Choice 1", many.filter((c) => c.startsWith("Choice 1")))).toBe(false);
    expect(typeItOffered(many, "Choice", many)).toBe(true); // cut at 60, no exact one: may be past it
    expect(typeItOffered(states, "o", ["Oregon", "Ohio"])).toBe(false);
    expect(typeItOffered(["Yes", "No"], "Maybe", [])).toBe(false); // a few: buttons only
  });
});

describe("long text you can read", () => {
  const LONG = "Are you legally authorized to work in the country where this job is located without sponsorship?";

  it("two lines, then a tap shows all of it", async () => {
    const el = render(React.createElement(ClampText, { text: LONG }));
    const btn = el.querySelector("button");
    expect(btn.className).toMatch(/\bline-clamp-2\b/);
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    await act(async () => btn.click());
    expect(btn.className).not.toMatch(/\bline-clamp-2\b/);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(btn.textContent).toBe(LONG);
  });

  it("short text is plain text, wrapped", () => {
    const el = render(React.createElement(ClampText, { text: "First name" }));
    expect(el.querySelector("button")).toBeNull();
    expect(el.querySelector("p").className).toMatch(/\bbreak-words\b/);
  });
});
