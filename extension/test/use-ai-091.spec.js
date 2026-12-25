// @vitest-environment happy-dom
// Spec 091 US5 (T602, T603): a Use AI press always ends with something to
// show. Made-up wordings only; no test reaches the app or the AI.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { AI_PRESS_MS, withAiDeadline } from "../src/background/aiDeadline.js";
import { DEADLINE_MS as ANSWER_MS } from "../src/background/aiAnswer.js";
import { DEADLINE_MS as ESSAY_MS } from "../src/background/essayDraft.js";

vi.mock("@/lib/store", () => ({
  usePanel: () => ({ tab: { id: 9, url: "https://jobs.example-ats.com/apply/1" }, saved: { jobs: [] } }),
}));

const { aiReply, aiSaid, AI_WAIT } = await import("../panel/src/components/AiSaid.tsx");
const { UseAi } = await import("../panel/src/components/UseAi.tsx");
const { WAIT_MS } = await import("../panel/src/lib/chrome.ts");

describe("the deadline chain (FR-502)", () => {
  it("the app's call, the whole press and the panel each give up in turn", () => {
    expect(ANSWER_MS).toBe(25_000);
    expect(ESSAY_MS).toBe(25_000);
    expect(AI_PRESS_MS).toBe(25_000);
    for (const type of ["aiAnswer", "essayDraft", "historyHelp"]) expect(WAIT_MS[type]).toBe(30_000);
  });

  it("a slow job look-up still ends as 'no draft, try again'", async () => {
    vi.useFakeTimers();
    const never = new Promise(() => {});
    const p = withAiDeadline(async () => {
      await never; // aiJobFor hangs
      return { status: "ok" };
    }, 25_000);
    await vi.advanceTimersByTimeAsync(25_000);
    await expect(p).resolves.toEqual({ status: "ai_failed", why: "timeout" });
    vi.useRealTimers();
  });

  it("an answer in time is passed through; a throw or a reply with no status is a failure", async () => {
    await expect(withAiDeadline(async () => ({ status: "ok", text: "Hi" }), 1000)).resolves.toEqual({ status: "ok", text: "Hi" });
    await expect(
      withAiDeadline(async () => {
        throw new Error("x");
      }, 1000),
    ).resolves.toEqual({ status: "ai_failed", why: "failed" });
    await expect(withAiDeadline(async () => null, 1000)).resolves.toEqual({ status: "ai_failed", why: "failed" });
  });
});

describe("any ending shows something (FR-503)", () => {
  it.each([
    [null, "failed"],
    [undefined, "failed"],
    [{}, "failed"],
    [{ ok: true }, "failed"],
    [{ ok: false, timedOut: true, reason: "slow" }, "timeout"],
    [{ ok: true, status: "something_new" }, "failed"],
  ])("%j becomes ai_failed (%s)", (reply, why) => {
    const r = aiReply(reply);
    expect(r).toEqual({ status: "ai_failed", why });
    const said = aiSaid(r);
    expect(said.text).toBeTruthy();
    expect(said.button).toBe("again");
  });

  it("a known status is kept as it came", () => {
    const r = { ok: true, status: "refused", topic: "pay" };
    expect(aiReply(r)).toBe(r);
  });

  it("today's limit has a next step", () => {
    const said = aiSaid({ status: "limit" });
    expect(said.button).toBe("show");
    expect(said.text).not.toMatch(/Try again tomorrow\.$/);
  });
});

describe("Use AI in the panel", () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  let host;
  let root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    delete globalThis.chrome;
  });
  const NEED = { id: "q", frameId: 0, label: "Headline", kind: "text", reason: "unknown", options: [], personal: false };

  it.each([[null], [{}], [{ ok: false, timedOut: true, reason: "slow" }]])("a reply of %j ends with a line and Try again, never silence", async (reply) => {
    globalThis.chrome = { runtime: { sendMessage: vi.fn(async () => reply) } };
    await act(async () => root.render(React.createElement(UseAi, { need: NEED, tabId: 9 })));
    await act(async () => host.querySelector('[data-testid="ai-ask"]').click());
    expect(host.textContent).not.toContain(AI_WAIT);
    const again = [...host.querySelectorAll("button")].find((b) => /try again/i.test(b.textContent));
    expect(again, host.textContent).toBeTruthy();
    expect(host.textContent).toMatch(/AI didn't answer in time|AI/);
  });
});
