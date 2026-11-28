// One-press Connect (spec 019), the order of its last step (spec 041): the
// pass is stored BEFORE the waiting ends, so the panel never drops back to an
// idle "Connect" button between the code and being signed in; and a pass that
// can't be stored ends in "failed", which the panel says, not in silence.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createConnect, UNREACHABLE } from "../src/background/connect.js";

let session;
beforeEach(() => {
  session = {};
  globalThis.chrome = {
    storage: {
      session: {
        get: async (k) => (k in session ? { [k]: session[k] } : {}),
        set: async (o) => Object.assign(session, o),
        remove: async (k) => {
          delete session[k];
        },
      },
    },
    alarms: { create: () => {}, clear: () => {} },
    runtime: { getPlatformInfo: async () => ({}) },
  };
});

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

function server() {
  return vi.fn(async (url) => {
    if (url.endsWith("/connect/start")) return reply({ code: "K7QM-3XPD", poll_token: "p".repeat(24), expires_in: 300 });
    if (url.endsWith("/connect/poll")) return reply({ status: "approved", token: `jcx_${"t".repeat(43)}`, email: "wren@example.com" });
    return reply({}, 404);
  });
}

describe("Connect's last step", () => {
  it("stores the pass while the code is still showing, then ends the wait", async () => {
    const seen = [];
    const notify = vi.fn(() => seen.push(["notify", session.je_connect?.state ?? "gone"]));
    const connect = createConnect({
      cfg: { API_BASE: "https://api.test", APP_URL: "https://app.test" },
      fetchFn: server(),
      openTab: () => {},
      notify,
      onConnected: async () => seen.push(["stored", session.je_connect?.state ?? "gone"]),
    });
    const started = await connect.start();
    expect(started).toMatchObject({ ok: true, code: "K7QM-3XPD" });
    // A panel that missed the answer hears the code is up.
    expect(seen[0]).toEqual(["notify", "waiting"]);
    expect(await connect.poll()).toEqual({ state: "connected" });
    expect(seen.slice(1)).toEqual([
      ["stored", "waiting"], // still waiting while the pass is stored
      ["notify", "gone"], // then the wait ends
    ]);
  });

  it("a pass that can't be stored ends in 'failed', not a silent idle", async () => {
    const connect = createConnect({
      cfg: { API_BASE: "https://api.test", APP_URL: "https://app.test" },
      fetchFn: server(),
      openTab: () => {},
      notify: () => {},
      onConnected: async () => {
        throw new Error("storage full");
      },
    });
    await connect.start();
    expect(await connect.poll()).toEqual({ state: "failed" });
    expect((await connect.status()).state).toBe("failed");
    // Nothing secret kept with the failure.
    expect(session.je_connect).toEqual({ state: "failed" });
  });

  it("wakes the server with a GET first, then starts the Connect once", async () => {
    const calls = [];
    const wake = vi.fn(async () => calls.push("wake"));
    const connect = createConnect({
      cfg: { API_BASE: "https://api.test", APP_URL: "https://app.test" },
      // The start fails once on the network: it must NOT be sent again (a
      // retried start leaves extra waiting requests and counts twice).
      fetchFn: async (url, opts) => {
        calls.push(`${opts?.method || "GET"} ${url.replace("https://api.test", "")}`);
        throw new Error("aborted");
      },
      wake,
      openTab: () => {},
      notify: () => {},
      onConnected: async () => {},
    });
    const res = await connect.start();
    expect(calls).toEqual(["wake", "POST /v1/extension/connect/start"]);
    expect(res).toEqual({ ok: false, error: UNREACHABLE });
  });

  it("a server that never wakes: no Connect is started, and it says so", async () => {
    const fetchFn = vi.fn();
    const connect = createConnect({
      cfg: { API_BASE: "https://api.test", APP_URL: "https://app.test" },
      fetchFn,
      wake: async () => {
        throw new Error("unreachable");
      },
      openTab: () => {},
      notify: () => {},
      onConnected: async () => {},
    });
    expect(await connect.start()).toEqual({ ok: false, error: UNREACHABLE });
    expect(fetchFn).not.toHaveBeenCalled();
    // The panel says the same words when it gets no answer at all.
    const panel = readFileSync(new URL("../panel/src/views/SignIn.tsx", import.meta.url), "utf8");
    expect(panel).toContain(UNREACHABLE);
  });
});
