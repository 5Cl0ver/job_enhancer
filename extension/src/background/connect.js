// "Connect to Job Enhancer" with one press (spec 019): no password, so people
// who signed up with GitHub can use Job Catcher too.
//
// 1. Start: make a random proof, send only its sha256; get a code + poll token.
// 2. Open APP_URL/connect?code=…, where the person approves while signed in.
//    That page asks THIS Job Catcher for the proof (externally_connectable,
//    app origin only) and we answer only for our own waiting code. A link
//    someone else sends can't connect their Job Catcher to this account.
// 3. ONE poller: this worker asks every 2 s while it's awake (≤ 30 a minute);
//    if Chrome puts it to sleep, a 30 s alarm or the panel opening wakes it
//    and the same loop carries on. The panel only reads the state (and hears
//    "connectChanged"), it never polls the server itself.
//
// The proof and poll token live in chrome.storage.session (trusted contexts
// only: never content scripts, never written to disk) and are never logged.
//
// A sleeping server (Render's cold start) can take a minute to answer the
// first press. Chrome stops a worker whose fetch waits 30 s, which used to
// lose that first press with no word (spec 041). So the server is woken
// first with a harmless GET that may be retried (`wake`), and only then is
// the Connect started, ONCE: a retried start would leave extra waiting
// requests and count against the hourly limit. Each fetch gives up before
// 30 s, the worker stays busy meanwhile, and the panel asks again if the
// worker was stopped anyway.

const KEY = "je_connect";
const ALARM = "je-connect";
const POLL_MS = 2000;

/** Said by Job Catcher and its panel alike. */
export const UNREACHABLE = "Couldn't reach Job Enhancer. It may be waking up. Press Connect again in a minute.";

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/**
 * `onConnected(token, email)` stores the pass and refreshes the panel.
 * `fetchFn`: one try, never repeated (the server's answers count once).
 * `wake`: wakes a sleeping server, retrying a harmless GET; throws when it
 * can't be reached.
 */
export function createConnect({
  cfg,
  onConnected,
  fetchFn = fetch,
  wake = () => fetchFn(`${cfg.API_BASE}/health`),
  openTab = (url) => chrome.tabs.create({ url }),
  notify = () => chrome.runtime.sendMessage({ type: "connectChanged" }).catch(() => {}),
}) {
  let inFlight = null;
  let timer = null;

  const read = async () => (await chrome.storage.session.get(KEY))[KEY] || null;
  const write = (state) => chrome.storage.session.set({ [KEY]: state });
  const post = (path, body) =>
    fetchFn(`${cfg.API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  /** What the panel shows: waiting (with code), expired, cancelled, failed, or idle. */
  async function status() {
    const c = await read();
    if (!c) return { state: "idle" };
    if (c.state === "waiting" && Date.now() > c.deadline) {
      await finish({ ...c, state: "expired" });
      return { state: "expired" };
    }
    if (c.state === "waiting") resume();
    return { state: c.state, code: c.code, deadline: c.deadline };
  }

  async function start() {
    // An extension call every 20 s keeps the worker from being stopped as
    // idle while it waits on a waking server.
    const keepAwake = setInterval(() => chrome.runtime.getPlatformInfo?.().catch?.(() => {}), 20_000);
    try {
      return await startOnce();
    } finally {
      clearInterval(keepAwake);
    }
  }

  async function startOnce() {
    const proof = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const proofHash = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(proof)));
    let res;
    try {
      await wake();
      res = await post("/v1/extension/connect/start", { proof_hash: proofHash });
    } catch {
      return { ok: false, error: UNREACHABLE };
    }
    if (res.status === 429) return { ok: false, error: "Too many tries. Wait a few minutes, then try again." };
    if (!res.ok) return { ok: false, error: "Couldn't start connecting. Try again." };
    const d = await res.json();
    const state = {
      state: "waiting",
      code: d.code,
      pollToken: d.poll_token,
      proof,
      deadline: Date.now() + (d.expires_in || 300) * 1000,
    };
    await write(state);
    chrome.alarms?.create(ALARM, { periodInMinutes: 0.5 });
    // A panel that lost this answer (reopened, or asked again) still shows the code.
    notify();
    await openApproval();
    loop();
    return { ok: true, code: d.code, deadline: state.deadline };
  }

  async function openApproval() {
    const c = await read();
    if (c?.state !== "waiting") return;
    await Promise.resolve(openTab(`${cfg.APP_URL}/connect?code=${encodeURIComponent(c.code)}`)).catch(() => {});
  }

  function loop() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      timer = null;
      const r = await poll().catch(() => ({ state: "waiting" }));
      if (r.state === "waiting") loop();
    }, POLL_MS);
  }

  /** Carry on waiting after the worker slept (alarm, panel opened). */
  function resume() {
    if (!timer && !inFlight) loop();
  }

  async function finish(state) {
    clearTimeout(timer);
    timer = null;
    chrome.alarms?.clear(ALARM);
    if (state) await write(state);
    else await chrome.storage.session.remove(KEY);
    notify();
  }

  /** One poll at a time, so the pass is only ever taken once. */
  function poll() {
    if (!inFlight) {
      inFlight = pollOnce().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  }

  async function pollOnce() {
    const c = await read();
    if (!c || c.state !== "waiting") return { state: c?.state || "idle" };
    if (Date.now() > c.deadline) {
      await finish({ ...c, state: "expired" });
      return { state: "expired" };
    }
    let res;
    try {
      res = await post("/v1/extension/connect/poll", { poll_token: c.pollToken });
    } catch {
      return { state: "waiting" }; // offline or waking: try again
    }
    if (res.status === 404) {
      await finish({ ...c, state: "expired" });
      return { state: "expired" };
    }
    if (!res.ok) return { state: "waiting" };
    const d = await res.json();
    if (d.status === "approved" && typeof d.token === "string" && d.token.startsWith("jcx_")) {
      // The pass is stored BEFORE the waiting ends, so the panel goes straight
      // from the code to signed in, never back to an idle Connect button.
      try {
        await onConnected(d.token, d.email || "");
      } catch {
        await finish({ state: "failed" }); // nothing secret kept
        return { state: "failed" };
      }
      await finish(null);
      return { state: "connected" };
    }
    if (d.status === "pending") return { state: "waiting" };
    const state = d.status === "cancelled" ? "cancelled" : "expired";
    await finish({ ...c, state });
    return { state };
  }

  async function cancel() {
    const c = await read();
    await finish(null);
    if (c?.pollToken && c.state === "waiting") {
      await post("/v1/extension/connect/cancel", { poll_token: c.pollToken }).catch(() => {});
    }
    return { ok: true };
  }

  /**
   * The /connect page asking for our proof. Only the app's own address, and
   * only for the code we're waiting on; anything else gets nothing.
   */
  async function proofFor(msg, sender) {
    let appOrigin = "";
    try {
      appOrigin = new URL(cfg.APP_URL).origin;
    } catch {
      return {};
    }
    if (!sender || sender.origin !== appOrigin || msg?.type !== "connectProof") return {};
    const c = await read();
    if (!c || c.state !== "waiting" || Date.now() > c.deadline) return {};
    if (typeof msg.code !== "string" || msg.code.toUpperCase() !== c.code) return {};
    return { proof: c.proof };
  }

  return { start, status, poll, resume, cancel, openApproval, proofFor, alarm: ALARM };
}
