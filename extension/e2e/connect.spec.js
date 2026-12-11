import { readFileSync } from "node:fs";
// One-press "Connect to Job Enhancer" (spec 019) against the fake server:
// the panel starts, the app's /connect page gets the proof from THIS Job
// Catcher and approves, the panel is signed in with its own pass — and a page
// that isn't the app, or a different code, never gets the proof.
import { test, expect } from "@playwright/test";
import { startFakeApi } from "./support/fake-api.js";
import { startLabServer } from "./support/lab-server.js";
import { launchExtension } from "./support/launch.js";

let api;
let lab;
let ext;

test.beforeAll(async () => {
  api = await startFakeApi();
  lab = await startLabServer();
  ext = await launchExtension({ apiUrl: api.url, signedIn: false });
  api.state.extensionId = ext.extensionId;
});

test.afterAll(async () => {
  await ext?.close();
  await lab?.close();
  await api?.close();
});

test.beforeEach(async () => {
  api.reset();
  api.clearCalls();
  api.state.connect = null;
  api.state.connectSeconds = 300;
  api.state.connectAutoApprove = true;
  api.state.latest = null;
  api.state.hellos = [];
  await ext.worker.evaluate(async () => {
    await chrome.storage.local.clear();
    await chrome.storage.session.clear();
  });
});

async function openPanel() {
  const panel = await ext.context.newPage();
  const errors = [];
  panel.on("pageerror", (e) => errors.push(e.message));
  await panel.setViewportSize({ width: 380, height: 760 });
  await panel.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html`);
  return { panel, errors };
}

test("Job Catcher's id is the pinned one, the same on every computer", () => {
  expect(ext.extensionId).toBe("jihebibpgbfpmponcpphjbgnppodffed");
});

test("connect with one press: approve in the app, the panel is signed in with its own pass", async () => {
  const { panel, errors } = await openPanel();
  await expect(panel.getByRole("heading", { name: "Sign in to Job Catcher" })).toBeVisible();
  const approval = ext.context.waitForEvent("page", { predicate: (p) => p.url().includes("/connect?code=") });
  await panel.getByRole("button", { name: "Connect to Job Enhancer" }).click();
  await expect(panel.getByLabel("Code K7QM-3XPD")).toBeVisible();

  const page = await approval;
  // The proof the page approved with is the one whose hash Job Catcher sent.
  await expect(page.locator("#out")).toHaveText("approved");

  await expect(panel.getByRole("navigation")).toBeVisible({ timeout: 10_000 });
  expect(api.state.connect.status).toBe("used"); // handed over once
  const stored = await ext.worker.evaluate(() => chrome.storage.local.get(["je_token", "je_refresh", "je_email"]));
  expect(stored.je_token).toMatch(/^jcx_/);
  expect(stored.je_refresh).toBeUndefined();
  expect(stored.je_email).toBe("wren@example.com");
  // Nothing secret left behind in session storage once connected.
  const session = await ext.worker.evaluate(() => chrome.storage.session.get("je_connect"));
  expect(session.je_connect).toBeUndefined();

  // It says which version it is.
  await expect.poll(() => api.state.hellos.length).toBeGreaterThan(0);
  const { version } = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  expect(api.state.hellos[0].version).toBe(version);

  // Signing out revokes the pass on the server first.
  await panel.getByRole("navigation").getByRole("button", { name: "Me", exact: true }).click();
  await panel.getByRole("button", { name: "Sign out" }).click();
  // It asks first (069 C).
  await panel.getByTestId("sign-out-confirm").getByRole("button", { name: "Sign out" }).click();
  await expect(panel.getByRole("heading", { name: "Sign in to Job Catcher" })).toBeVisible();
  const revoke = api.calls("/v1/extension/tokens/current");
  expect(revoke).toHaveLength(1);
  expect(revoke[0].method).toBe("DELETE");
  expect(errors).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

test("only the app's page, asking for our own code, gets the proof", async () => {
  api.state.connectAutoApprove = false;
  const { panel } = await openPanel();
  const approval = ext.context.waitForEvent("page", { predicate: (p) => p.url().includes("/connect?code=") });
  await panel.getByRole("button", { name: "Connect to Job Enhancer" }).click();
  const page = await approval;
  await expect(page.locator("#out")).toHaveText("has-proof");

  // Another code (a link someone else's Job Catcher made): no proof.
  const other = await ext.context.newPage();
  await other.goto(`${api.url}/connect?code=ZZZZ-ZZZZ`);
  await expect(other.locator("#out")).toHaveText("no-proof");

  // Another site can't even ask.
  const site = await ext.context.newPage();
  await site.goto(lab.url("/lab/posting.html"));
  const reach = await site.evaluate(
    (id) =>
      new Promise((resolve) => {
        const rt = window.chrome && window.chrome.runtime;
        if (!rt || !rt.sendMessage) return resolve("unreachable");
        try {
          rt.sendMessage(id, { type: "connectProof", code: "K7QM-3XPD" }, (r) => resolve(r && r.proof ? "proof" : "nothing"));
        } catch {
          resolve("unreachable");
        }
      }),
    ext.extensionId,
  );
  expect(reach).not.toBe("proof");

  // Approving without the proof is refused by the server too.
  const refused = await other.evaluate(async (code) => {
    const r = await fetch("/v1/extension/connect/approve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, proof: "x".repeat(43) }),
    });
    return r.status;
  }, "K7QM-3XPD");
  expect(refused).toBe(404);
  await Promise.all([page.close(), other.close(), site.close(), panel.close()]);
});

test("cancel, and a Connect that times out", async () => {
  api.state.connectAutoApprove = false;
  const { panel } = await openPanel();
  await panel.getByRole("button", { name: "Connect to Job Enhancer" }).click();
  await expect(panel.getByTestId("connect-waiting")).toBeVisible();
  await panel.getByRole("button", { name: "Cancel" }).click();
  await expect(panel.getByRole("button", { name: "Connect to Job Enhancer" })).toBeVisible();
  expect(api.state.connect.status).toBe("cancelled");

  api.state.connectSeconds = 2;
  await panel.getByRole("button", { name: "Connect to Job Enhancer" }).click();
  await expect(panel.getByText("That took too long. Try again.")).toBeVisible({ timeout: 10_000 });
  for (const p of ext.context.pages()) if (p.url().includes("/connect?code=")) await p.close();
  await panel.close();
});

test("an older Job Catcher shows the update line (Update: Download, Reload) and NEW on its icon (spec 034, 060)", async () => {
  api.state.latest = "9.9.9";
  await ext.seedSignedIn();
  const version = await ext.worker.evaluate(() => chrome.runtime.getManifest().version);
  const { panel } = await openPanel();
  const card = panel.getByTestId("update-banner");
  // One compact line (spec 060): which one this is, and the newest.
  await expect(card.getByTestId("update-line")).toHaveText(`You're on ${version} — newest is 9.9.9`);
  // The toolbar icon says it on every tab.
  await expect.poll(() => ext.worker.evaluate(() => chrome.action.getBadgeText({}))).toBe("NEW");
  await card.getByRole("button", { name: "Update" }).click();
  const steps = card.getByTestId("update-steps");
  await expect(steps).toContainText("over your Job Catcher folder");
  await expect(steps.getByRole("button", { name: "Reload Job Catcher" })).toBeVisible();
  // (Never the real download in a test.) That exact version's zip, spec 052.
  await ext.context.route("https://github.com/**", (r) => r.fulfill({ status: 200, contentType: "text/plain", body: "zip" }));
  const tabs = () => ext.worker.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.pendingUrl || t.url || ""));
  await card.getByRole("button", { name: "Download 9.9.9" }).click();
  await expect
    .poll(async () => (await tabs()).some((u) => u.includes("/releases/download/job-catcher-v9.9.9/job-catcher.zip")))
    .toBe(true);
  for (const p of ext.context.pages()) if (p.url().includes("github.com")) await p.close().catch(() => {});
  await panel.close();
  await ext.context.unroute("https://github.com/**");
  // Up to date again: no card, no NEW.
  api.state.latest = version;
  await ext.worker.evaluate(() => chrome.storage.local.remove("je_hello_at"));
  const again = await openPanel();
  await expect.poll(() => ext.worker.evaluate(() => chrome.action.getBadgeText({}))).toBe("");
  await expect(again.panel.getByTestId("update-banner")).toHaveCount(0);
  await again.panel.close();
});

test("a release that comes out while signed in shows when the panel opens, no reload (spec 052)", async () => {
  await ext.seedSignedIn();
  const version = await ext.worker.evaluate(() => chrome.runtime.getManifest().version);
  // Up to date, and the hourly hello just ran: before 052 nothing asked again for hours.
  api.state.latest = version;
  await ext.worker.evaluate(() => chrome.storage.local.set({ je_hello_at: Date.now(), je_version_at: 0 }));
  const first = await openPanel();
  await expect.poll(() => ext.worker.evaluate(async () => (await chrome.storage.local.get("je_version_at")).je_version_at)).toBeGreaterThan(0);
  await expect(first.panel.getByTestId("update-banner")).toHaveCount(0);
  await first.panel.close();
  // A new release; the panel's last ask was over 15 minutes ago.
  api.state.latest = "9.9.10";
  await ext.worker.evaluate(() => chrome.storage.local.set({ je_version_at: Date.now() - 16 * 60_000 }));
  const { panel } = await openPanel();
  await expect(panel.getByTestId("update-banner")).toContainText("newest is 9.9.10");
  await panel.close();
  // Leave it up to date for the next tests.
  api.state.latest = version;
  await ext.worker.evaluate(() => chrome.storage.local.remove(["je_hello_at", "je_version_at", "je_latest"]));
});

test("one poller: waiting for approval asks the server at most every 2 seconds", async () => {
  api.state.connectAutoApprove = false;
  const { panel } = await openPanel();
  await panel.getByRole("button", { name: "Connect to Job Enhancer" }).click();
  await expect(panel.getByTestId("connect-waiting")).toBeVisible();
  api.clearCalls();
  await panel.waitForTimeout(6000);
  const polls = api.calls("/v1/extension/connect/poll").length;
  expect(polls).toBeGreaterThanOrEqual(2);
  expect(polls).toBeLessThanOrEqual(4); // 6 s at one every 2 s, never doubled by the panel
  await panel.getByRole("button", { name: "Cancel" }).click();
  for (const p of ext.context.pages()) if (p.url().includes("/connect?code=")) await p.close();
  await panel.close();
});

test("sign-out that can't reach the server revokes the pass later", async () => {
  await ext.worker.evaluate(() =>
    chrome.storage.local.set({
      je_token: `jcx_${"q".repeat(43)}`,
      je_expires: Math.floor(Date.now() / 1000) + 3600 * 24 * 365,
      je_email: "wren@example.com",
    }),
  );
  api.override("DELETE /v1/extension/tokens/current", { status: 500, body: { detail: "down" } });
  const { panel } = await openPanel();
  await panel.getByRole("navigation").getByRole("button", { name: "Me", exact: true }).click();
  await panel.getByRole("button", { name: "Sign out" }).click();
  // It asks first (069 C).
  await panel.getByTestId("sign-out-confirm").getByRole("button", { name: "Sign out" }).click();
  await expect(panel.getByRole("heading", { name: "Sign in to Job Catcher" })).toBeVisible({ timeout: 30_000 });
  const pending = await ext.worker.evaluate(() => chrome.storage.local.get("je_pending_revoke"));
  expect(pending.je_pending_revoke).toBe(`jcx_${"q".repeat(43)}`);

  // The server is back: the next start (an update, a browser restart) finishes it.
  api.reset();
  api.clearCalls();
  await ext.reload();
  await expect.poll(() => api.calls("/v1/extension/tokens/current").length).toBeGreaterThan(0);
  await expect
    .poll(async () => (await ext.worker.evaluate(() => chrome.storage.local.get("je_pending_revoke"))).je_pending_revoke)
    .toBeUndefined();
  await panel.close();
});

test("a dead refresh token is forgotten instead of retried forever", async () => {
  await ext.worker.evaluate(() =>
    chrome.storage.local.set({
      je_token: "old-token",
      je_expires: Math.floor(Date.now() / 1000) - 60,
      je_refresh: "revoked-refresh",
      je_email: "wren@example.com",
    }),
  );
  api.override("POST /auth/v1/token", { status: 400, body: { error_description: "Invalid Refresh Token" } });
  const { panel } = await openPanel();
  await expect(panel.getByRole("heading", { name: "Sign in to Job Catcher" })).toBeVisible();
  const left = await ext.worker.evaluate(() => chrome.storage.local.get(["je_token", "je_refresh"]));
  expect(left).toEqual({});
  await panel.close();
});

// Spec 041: the app's page asks this browser's Job Catcher which it is. The
// answer names its install (not a secret) so the app never asks to
// disconnect this browser's own connection.
test("the app asks which Job Catcher is here: version, browser and its install id", async () => {
  const page = await ext.context.newPage();
  await page.goto(`${api.url}/connect?code=ZZZZ-ZZZZ`);
  const reply = await page.evaluate(
    (id) => new Promise((resolve) => chrome.runtime.sendMessage(id, { type: "version" }, (r) => resolve(r))),
    ext.extensionId,
  );
  const { version } = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  const { je_install_id } = await ext.worker.evaluate(() => chrome.storage.local.get("je_install_id"));
  expect(reply.version).toBe(version);
  expect(typeof reply.browser).toBe("string");
  expect(reply.install_id).toBe(je_install_id);
  expect(reply.install_id).toMatch(/^[\w-]{1,64}$/);
  // Loaded unpacked, not from the Chrome Web Store (spec 057): the app keeps the zip steps.
  expect(reply.store).toBe(false);
  await page.close();

  // Another address Chrome lets through (the tests allow any 127.0.0.1 port)
  // isn't the app: no answer.
  const other = await ext.context.newPage();
  await other.goto(lab.otherOrigin("/lab/posting.html"));
  const theirs = await other.evaluate(
    (id) =>
      new Promise((resolve) => {
        const rt = window.chrome && window.chrome.runtime;
        if (!rt || !rt.sendMessage) return resolve("unreachable");
        rt.sendMessage(id, { type: "version" }, (r) => resolve(r || {}));
      }),
    ext.extensionId,
  );
  expect(theirs).toEqual({}); // reached Job Catcher, which said nothing
  expect(theirs.install_id).toBeUndefined();
  await other.close();
});

// 069 C (the Dec 10 tester): Job Catcher was on an older account than the
// app, and both said "Connected". The app now says which account it's on (a
// tag, never the email) when it asks which Job Catcher is here; both sides
// say when they differ, and Switch runs the usual Connect.
const tagOf = (email) =>
  ext.worker.evaluate(async (e) => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(e));
    return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }, email);

test("another account than the app: said in the answer and the panel; the app's Switch runs Connect", async () => {
  api.state.connectAutoApprove = false;
  await ext.seedSignedIn(); // wren@example.com
  const page = await ext.context.newPage();
  await page.goto(`${api.url}/connect?code=ZZZZ-ZZZZ`);
  const ask = (msg) => page.evaluate(([id, m]) => new Promise((resolve) => chrome.runtime.sendMessage(id, m, (r) => resolve(r || {}))), [ext.extensionId, msg]);

  // The app is on the same account: "same", and the panel says nothing.
  expect((await ask({ type: "version", account: await tagOf("wren@example.com") })).account).toBe("same");
  const { panel, errors } = await openPanel();
  await expect(panel.getByRole("navigation")).toBeVisible();
  await expect(panel.getByTestId("other-account")).toHaveCount(0);

  // The app is on another account: "other", and the panel says so.
  expect((await ask({ type: "version", account: await tagOf("wren+new@example.com") })).account).toBe("other");
  await expect(panel.getByTestId("other-account")).toContainText("Job Catcher is signed in as wren@example.com, not the account open in Job Enhancer");
  // No tag (an older app): no account in the answer.
  expect((await ask({ type: "version" })).account).toBeUndefined();

  // Another address can't switch it.
  const other = await ext.context.newPage();
  await other.goto(lab.otherOrigin("/lab/posting.html"));
  const theirs = await other.evaluate(
    (id) => new Promise((resolve) => chrome.runtime.sendMessage(id, { type: "switchAccount" }, (r) => resolve(r || {}))),
    ext.extensionId,
  );
  expect(theirs).toEqual({});
  expect((await ext.worker.evaluate(() => chrome.storage.local.get("je_email"))).je_email).toBe("wren@example.com");

  // Switch from the app: signed out here, and the usual Connect opens the app.
  const approval = ext.context.waitForEvent("page", { predicate: (p) => p.url().includes("/connect?code=") });
  expect((await ask({ type: "switchAccount" })).ok).toBe(true);
  const connectPage = await approval;
  await expect(panel.getByLabel("Code K7QM-3XPD")).toBeVisible({ timeout: 10_000 });
  expect(await ext.worker.evaluate(() => chrome.storage.local.get(["je_token", "je_email"]))).toEqual({});
  expect(errors).toEqual([]);
  await Promise.all([page.close(), panel.close(), other.close(), connectPage.close()]);
});

test("the panel's Switch: signs out and shows the Connect code", async () => {
  api.state.connectAutoApprove = false;
  await ext.seedSignedIn();
  await ext.worker.evaluate(() => chrome.storage.local.set({ je_app_account: { tag: "a".repeat(64), at: Date.now() } }));
  const { panel, errors } = await openPanel();
  const card = panel.getByTestId("other-account");
  await expect(card).toBeVisible();
  const approval = ext.context.waitForEvent("page", { predicate: (p) => p.url().includes("/connect?code=") });
  await card.getByRole("button", { name: "Switch to the app's account" }).click();
  const page = await approval;
  await expect(panel.getByLabel("Code K7QM-3XPD")).toBeVisible({ timeout: 10_000 });
  expect(errors).toEqual([]);
  await Promise.all([page.close(), panel.close()]);
});

// Report cd777a4f (spec 041): the first press while the server was asleep spun,
// then went quiet; the second worked. Chrome stops a worker whose fetch waits
// 30 s, so the panel's question went unanswered. Now Job Catcher wakes the
// server with a GET first (retried) and starts the Connect ONCE; the panel
// says it's waking the server, and asks again when the worker was stopped.
// (Last in this file: the second test stops the worker the others hold.)
function countStarts() {
  const starts = [];
  api.override("/v1/extension/connect/start", (b) => {
    starts.push(Date.now());
    api.state.connect = {
      code: "K7QM-3XPD",
      pollToken: `poll-${starts.length}-${"p".repeat(20)}`,
      proofHash: String(b?.proof_hash || ""),
      status: "pending",
    };
    return { body: { code: "K7QM-3XPD", poll_token: api.state.connect.pollToken, expires_in: 300 } };
  });
  return starts;
}

test("a sleeping server: a stuck wake-up try gives up before 30 s and is tried again; the Connect starts once", async () => {
  test.setTimeout(90_000);
  const starts = countStarts();
  const wakes = [];
  api.override("/health", async () => {
    wakes.push(Date.now());
    // The first try hangs past Chrome's 30 s limit, as a cold start does.
    if (wakes.length === 1) await new Promise((r) => setTimeout(r, 40_000));
    return { body: { status: "ok" } };
  });
  const { panel } = await openPanel();
  await panel.getByRole("button", { name: "Connect to Job Enhancer" }).click();
  await expect(panel.getByText("Waking up Job Enhancer. This can take a minute…")).toBeVisible({ timeout: 8_000 });
  await expect(panel.getByLabel("Code K7QM-3XPD")).toBeVisible({ timeout: 45_000 });
  // Given up at 25 s (before Chrome's 30 s), tried again: never a stopped worker.
  expect(wakes.length).toBe(2);
  expect(wakes[1] - wakes[0]).toBeGreaterThanOrEqual(24_000);
  expect(wakes[1] - wakes[0]).toBeLessThan(30_000);
  expect(starts).toHaveLength(1);
  await expect(panel.getByRole("navigation")).toBeVisible({ timeout: 15_000 });
  for (const p of ext.context.pages()) if (p.url().includes("/connect?code=")) await p.close();
  await panel.close();
});

test("a first press on a sleeping server: the worker is stopped, the panel asks again and connects", async () => {
  const starts = countStarts();
  let wakes = 0;
  api.override("/health", async () => {
    wakes++;
    // A cold start: no answer for a long time.
    if (wakes === 1) await new Promise((r) => setTimeout(r, 20_000));
    return { body: { status: "ok" } };
  });
  const { panel } = await openPanel();
  await panel.getByRole("button", { name: "Connect to Job Enhancer" }).click();
  await expect(panel.getByText("Waking up Job Enhancer. This can take a minute…")).toBeVisible({ timeout: 8_000 });
  await expect.poll(() => wakes).toBe(1);

  // Chrome stops the waiting worker (what a 30 s fetch does).
  const cdp = await ext.context.newCDPSession(panel);
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.stopAllWorkers");

  // No quiet idle: the panel asked again, the code shows, and it connects,
  // with one Connect started on the server.
  await expect(panel.getByLabel("Code K7QM-3XPD")).toBeVisible({ timeout: 15_000 });
  expect(starts).toHaveLength(1);
  await expect(panel.getByRole("navigation")).toBeVisible({ timeout: 15_000 });
  for (const p of ext.context.pages()) if (p.url().includes("/connect?code=")) await p.close();
  await panel.close();
});
