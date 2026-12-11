// @vitest-environment happy-dom
// 069 C, the Dec 10 tester:
// - Write offered "Free AI" with Smart boost off (then failed with "Turn on
//   Smart boost first"), and showed that warning with boost on too: it read
//   only the app's AI switch, from a copy that wasn't asked again, and a
//   warning from an earlier visit stayed on screen.
// - Job Catcher was on another account than the app, and nothing said so.
// - Sign out had no "are you sure".
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { BOOST_REFUSED, boostUrl, defaultEngine, enginesFor, freeAiState } from "../panel/src/lib/write.ts";
import { freshWriteOptions, writeOptionsFrom } from "../src/background/writeOptions.js";
import { accountAnswer, accountTag, accountsDiffer, isTag } from "../src/background/account.js";
import { OtherAccountCard, SignOutButton } from "../panel/src/views/Account.tsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("Write: the free AI follows this person's Smart boost", () => {
  it("reads Smart boost from the copy, not only the app's AI switch", () => {
    expect(writeOptionsFrom({ ai_writing: true, smart_boost: false })).toEqual({ aiWriting: true, smartBoost: false });
    expect(writeOptionsFrom({ ai_writing: true, smart_boost: true })).toEqual({ aiWriting: true, smartBoost: true });
    expect(writeOptionsFrom(null)).toEqual({ aiWriting: false, smartBoost: false });
  });

  it("boost off: the AI choice is shown turned off; boost on: it's ready; AI paused: not shown", () => {
    expect(freeAiState({ aiWriting: true, smartBoost: false })).toBe("locked");
    expect(freeAiState({ aiWriting: true, smartBoost: true })).toBe("ready");
    expect(freeAiState({ aiWriting: false, smartBoost: true })).toBe("paused");
    expect(freeAiState(null)).toBe("paused");
    // Locked: never the way picked by default.
    expect(defaultEngine(enginesFor("cover_letter", freeAiState({ aiWriting: true, smartBoost: false }) === "ready"))).toBe("self");
    expect(defaultEngine(enginesFor("cover_letter", freeAiState({ aiWriting: true, smartBoost: true }) === "ready"))).toBe("nvidia");
  });

  it("asks the server again first, so a switch just turned on in the app counts", async () => {
    let held = { ai_writing: true, smart_boost: false };
    const refresh = vi.fn(async () => {
      held = { ai_writing: true, smart_boost: true };
    });
    expect(await freshWriteOptions({ refresh, read: async () => held })).toEqual({ aiWriting: true, smartBoost: true });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a sleeping server never holds Write up: the last known state after the wait", async () => {
    const refresh = () => new Promise(() => {});
    const out = await freshWriteOptions({ refresh, read: async () => ({ ai_writing: true, smart_boost: true }), waitMs: 20 });
    expect(out).toEqual({ aiWriting: true, smartBoost: true });
    // A refresh that fails: the same.
    expect(await freshWriteOptions({ refresh: async () => Promise.reject(new Error("down")), read: async () => null })).toEqual({ aiWriting: false, smartBoost: false });
  });

  it("knows the server's refusal and links the app's Smart boost page", () => {
    expect(BOOST_REFUSED.test("Turn on Smart boost first")).toBe(true);
    expect(boostUrl("https://app.example/")).toBe("https://app.example/me/boost");
    expect(boostUrl("")).toBe("");
  });
});

describe("the same account as the app", () => {
  it("tags an account by its email, any case, never the email itself", async () => {
    const a = await accountTag("Alex@Example.com ");
    expect(isTag(a)).toBe(true);
    expect(a).toBe(await accountTag("alex@example.com"));
    expect(a).not.toContain("alex");
    expect(await accountTag("")).toBe("");
  });

  it("says 'other' only when both are known and differ", async () => {
    const mine = await accountTag("alex+old@example.com");
    const app = await accountTag("alex+dec10@example.com");
    expect(accountsDiffer(mine, app)).toBe(true);
    expect(accountAnswer(mine, app)).toBe("other");
    expect(accountAnswer(mine, mine)).toBe("same");
    expect(accountAnswer("", app)).toBe("none");
    expect(accountsDiffer(mine, undefined)).toBe(false);
    expect(accountsDiffer(mine, "not-a-tag")).toBe(false);
  });
});

describe("the panel's account card and Sign out", () => {
  let root = null;
  let host = null;
  const sent = [];
  const render = (el) => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root.render(el));
    return host;
  };
  globalThis.chrome = { runtime: { sendMessage: async (m) => (sent.push(m), { ok: true }) } };
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    sent.length = 0;
  });
  const button = (el, name) => [...el.querySelectorAll("button")].find((b) => b.textContent.includes(name));

  it("another account: says which, and Switch starts the usual Connect", async () => {
    const onSwitched = vi.fn();
    const el = render(React.createElement(OtherAccountCard, { email: "alex+old@example.com", onSwitched }));
    expect(el.textContent).toContain("Job Catcher is signed in as alex+old@example.com, not the account open in Job Enhancer");
    await act(async () => button(el, "Switch").click());
    expect(sent).toEqual([{ type: "switchAccount" }]);
    expect(onSwitched).toHaveBeenCalled();
  });

  it("Sign out asks first; Cancel keeps you signed in", async () => {
    const onSignedOut = vi.fn();
    const el = render(React.createElement(SignOutButton, { email: "alex@example.com", onSignedOut }));
    await act(async () => button(el, "Sign out").click());
    expect(sent).toEqual([]);
    expect(el.textContent).toContain("Sign out of alex@example.com?");
    await act(async () => button(el, "Cancel").click());
    expect(el.querySelector("[data-testid=sign-out-confirm]")).toBeNull();
    await act(async () => button(el, "Sign out").click());
    await act(async () => el.querySelector("[data-testid=sign-out-confirm]").querySelector("button").click());
    expect(sent).toEqual([{ type: "signOut" }]);
    expect(onSignedOut).toHaveBeenCalled();
  });
});
