// @vitest-environment happy-dom
// Spec 084 T028 (contracts/extension-messages.md section 4, research D43):
// the panel's words for the answer matcher's rows, and "Which is this?":
// a pick goes to the background as `fillChosen` (relayed to the frame that
// owns the box), "Something else" leaves the box for the user. The frame's
// side (the box filled, the record's layer `chosen`) is in
// test/profile-save-page-084.spec.js.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SOMETHING_ELSE, TYPE_ON_PAGE, WHY, WhichIsThis, profileUrl } from "../panel/src/views/Apply.tsx";
import { WAIT_MS } from "../panel/src/lib/chrome.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const here = dirname(fileURLToPath(import.meta.url));
const background = readFileSync(join(here, "..", "src", "background.entry.js"), "utf8");
const apply = readFileSync(join(here, "..", "panel", "src", "views", "Apply.tsx"), "utf8");

describe("the matcher's reasons, in plain words (D43)", () => {
  it("each new reason has its text", () => {
    expect(WHY.check_match).toBe("Filled. Please check");
    expect(WHY.unsure_match).toBe("Not sure which answer this asks for");
    expect(WHY.confirm_sensitive).toBe("Confirm this answer once in your profile");
    expect(WHY.no_answer).toBe("You haven't answered this yet");
    expect(WHY.never_fill).toBe("You fill this one");
    expect(WHY.new_question).toBe("New question");
  });

  it("`ai_off` reads as \"New question\": the AI's state is never the user's concern", () => {
    expect(WHY.ai_off).toBe("New question");
    expect(WHY.ai_off).toBe(WHY.new_question);
  });

  it("a `check_match` row is shown with the rows to check, never under Need you", () => {
    expect(apply).toMatch(/n\.reason !== "check_match"/);
  });

  it("a sensitive answer is confirmed in the app's profile, at its field", () => {
    expect(profileUrl("https://app.example/", "auth.authorized")).toBe("https://app.example/me#auth.authorized");
    expect(profileUrl("", "auth.authorized")).toBe("");
  });
});

describe("\"Which is this?\"", () => {
  let root = null;
  let host = null;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    delete globalThis.chrome;
  });

  const NEED = {
    id: "f7",
    frameId: 3,
    label: "Where would you work from",
    kind: "text",
    reason: "unsure_match",
    options: [],
    key: "address.city",
    choices: [
      { field_key: "address.city", label: "City" },
      { field_key: "address.state", label: "State" },
    ],
  };

  async function show(reply) {
    const sendMessage = vi.fn(async () => reply);
    globalThis.chrome = { runtime: { sendMessage } };
    const done = vi.fn();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(React.createElement(WhichIsThis, { need: NEED, tabId: 11, onDone: done })));
    const buttons = () => [...host.querySelectorAll("button")];
    return { sendMessage, done, buttons };
  }

  it("shows the two fields and \"Something else\"", async () => {
    const { buttons } = await show({ ok: true });
    expect(buttons().map((b) => b.textContent)).toEqual(["City", "State", SOMETHING_ELSE]);
  });

  it("a pick sends fillChosen for that box and field, to its frame", async () => {
    const { sendMessage, done, buttons } = await show({ ok: true });
    await act(async () => buttons()[1].click());
    expect(sendMessage).toHaveBeenCalledWith({ type: "fillChosen", tabId: 11, frameId: 3, box: "f7", field_key: "address.state" });
    expect(done).toHaveBeenCalled();
  });

  it("a field with no answer says so, and the row stays", async () => {
    const { done, buttons } = await show({ ok: false, reason: "no_answer" });
    await act(async () => buttons()[0].click());
    expect(done).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="which-said"]').textContent).toBe(WHY.no_answer);
  });

  it("\"Something else\" leaves the box: nothing is sent", async () => {
    const { sendMessage, buttons } = await show({ ok: true });
    await act(async () => buttons()[2].click());
    expect(sendMessage).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="which-said"]').textContent).toBe(TYPE_ON_PAGE);
  });

  it("the pick waits like any one-box write, and the background relays it only from the panel", () => {
    expect(WAIT_MS.fillChosen).toBe(WAIT_MS.fillAction);
    const relay = background.slice(background.indexOf('msg.type === "fillChosen"'), background.indexOf('msg.type === "suggestAnswers"'));
    expect(relay).toMatch(/fromExtension\(sender\)/);
    expect(relay).toMatch(/toFrame\(msg\.tabId, \{ type: "fillChosen", box: String\(msg\.box \|\| ""\), field_key:/);
  });
});
