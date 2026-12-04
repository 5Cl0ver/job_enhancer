// @vitest-environment happy-dom
// Spec 053: the panel's "Save this page for testing" — a press prepares it,
// the user sees how many personal details were replaced, and only Send sends.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { SavePage, replacedSays } from "../panel/src/views/SavePage.tsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root = null;
let host = null;
let sent = [];
let replies = {};
beforeEach(() => {
  sent = [];
  replies = {
    recordPage: { ok: true, preview: { replaced: 12, kinds: ["first name ×4", "email ×2"], frames: 2, boxes: 31, kb: 210 } },
    sendRecording: { ok: true },
    cancelRecording: { ok: true },
  };
  globalThis.chrome = {
    runtime: {
      sendMessage: vi.fn(async (m) => {
        sent.push(m.type);
        return replies[m.type];
      }),
    },
  };
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});

function render() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(React.createElement(SavePage, { tabId: 4 })));
  return host;
}
const button = (el, words) => [...el.querySelectorAll("button")].find((b) => b.textContent.includes(words));

describe("Save this page for testing", () => {
  it("a press shows what was replaced; nothing is sent until Send", async () => {
    const el = render();
    await act(async () => button(el, "Save this page for testing").click());
    expect(sent).toEqual(["recordPage"]);
    expect(el.textContent).toContain("12 personal details replaced.");
    expect(el.textContent).toContain("first name ×4");
    expect(el.textContent).toContain("31 boxes on 2 page parts, 210 KB");
    await act(async () => button(el, "Send").click());
    expect(sent).toEqual(["recordPage", "sendRecording"]);
    expect(el.textContent).toContain("Sent. Thanks!");
  });

  it("Cancel drops it and sends nothing", async () => {
    const el = render();
    await act(async () => button(el, "Save this page for testing").click());
    await act(async () => button(el, "Cancel").click());
    expect(sent).toEqual(["recordPage", "cancelRecording"]);
    expect(button(el, "Save this page for testing")).toBeTruthy();
  });

  it("errors are shown, and a failed send keeps the preview to try again", async () => {
    replies.sendRecording = { ok: false, error: "Couldn't reach Job Enhancer. Try again." };
    const el = render();
    await act(async () => button(el, "Save this page for testing").click());
    await act(async () => button(el, "Send").click());
    expect(el.querySelector("[role=alert]").textContent).toContain("Couldn't reach Job Enhancer");
    expect(button(el, "Send")).toBeTruthy();

    replies.recordPage = { ok: false, error: "Sign in to Job Catcher first, so it knows what to take out." };
    await act(async () => button(el, "Cancel").click());
    await act(async () => button(el, "Save this page for testing").click());
    expect(el.querySelector("[role=alert]").textContent).toContain("Sign in");
  });

  it("says it plainly", () => {
    expect(replacedSays(0)).toBe("No personal details found to replace.");
    expect(replacedSays(1)).toBe("1 personal detail replaced.");
  });
});
