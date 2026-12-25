// The carry scoreboard's browser (spec 091): the REAL built Job Catcher in
// real headed Chrome, signed in for real to the scoreboard's own local
// backend (server.py), on real pages. Nothing can ever be sent to a live
// site: every non-local write (POST / PUT / PATCH / DELETE) is refused here,
// except reads some sites send as a POST and uploads/beacons that are
// answered locally (the file never leaves this computer).
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchExtension } from "../../../e2e/support/launch.js";

export const HERE = dirname(dirname(fileURLToPath(import.meta.url))); // test/carry
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Start server.py (the real app on a throwaway SQLite file). Resolves once it answers. */
export async function startServer({ port, python, log = () => {} }) {
  const db = mkdtempSync(join(tmpdir(), "je-carry-db-"));
  const proc = spawn(python, [join(HERE, "server.py"), "--port", String(port), "--db", db], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  proc.stdout.on("data", (d) => (out += d));
  proc.stderr.on("data", (d) => log(String(d)));
  const until = Date.now() + 90_000;
  while (Date.now() < until) {
    if (proc.exitCode != null) throw new Error(`carry server stopped (exit ${proc.exitCode}): ${out.slice(-400)}`);
    if (/"carry_server": "ready"/.test(out)) {
      const ok = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok).catch(() => false);
      if (ok) return { proc, url: `http://127.0.0.1:${port}`, stop: () => proc.kill() };
    }
    await sleep(400);
  }
  proc.kill();
  throw new Error("carry server did not start in 90 s");
}

const isLocal = (url) => {
  if (/^(chrome-extension|data|blob|about|chrome):/.test(url)) return true;
  try {
    return /^(127\.0\.0\.1|localhost)$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
};

function gqlOnlyReads(req) {
  let body;
  try {
    body = JSON.parse(req.postData() || "null");
  } catch {
    return false;
  }
  const ops = Array.isArray(body) ? body : [body];
  return ops.length > 0 && ops.every((op) => op && typeof op.query === "string" && /^\s*(query\b|\{)/.test(op.query) && !/\bmutation\b/.test(op.query));
}

/**
 * What a non-local write may do.
 *   allow: a request that only READS (a GraphQL query, a bot-check bootstrap).
 *   fake:  an upload or a telemetry beacon answered LOCALLY (never sent).
 *   block: everything else.
 */
export function writePolicy(method, u, req) {
  if (!u) return { kind: "block" };
  const host = u.host;
  const path = u.pathname;
  const ct = (req.headers()["content-type"] || "").toLowerCase();
  if (/(datadoghq|rollbar|sentry|google-analytics|googletagmanager|doubleclick|segment\.(io|com)|amplitude|mixpanel|hotjar|fullstory|pendo|newrelic|nr-data|bugsnag|clarity\.ms|facebook|px\.ads|bat\.bing|logrocket|heapanalytics|launchdarkly|statsig|cookielaw|onetrust|cloudflareinsights|posthog|intercom|hs-analytics|hubspot|linkedin\.com\/li|google\.com\/(ccm|pagead)|analytics|telemetry|\/collect\b|\/beacon)/i.test(host + path))
    return { kind: "fake", why: "telemetry stub", response: { status: 204, body: "" } };
  if (/(^|\.)ashbyhq\.com$/.test(host) && /\/api\/non-user-graphql/.test(path) && gqlOnlyReads(req)) return { kind: "allow", why: "ashby graphql query" };
  if (method === "POST" && /^\/cdn-cgi\/challenge-platform\//.test(path)) return { kind: "allow", why: "cloudflare challenge" };
  if (/^\/cdn-cgi\/rum/.test(path)) return { kind: "fake", why: "telemetry stub", response: { status: 204, body: "" } };
  // A site's own bot check on page load (no application data): refusing it makes the site put up a puzzle.
  if (method === "POST" && /(^|\.)captcha-delivery\.com$/.test(host) && /^\/interstitial\/?$/.test(path)) return { kind: "allow", why: "bot check on load" };
  if (/paylocity\.com$/.test(host) && /\/Jobs\/GetEnhancedEmailValidation$/i.test(path)) return { kind: "allow", why: "paylocity email check" };
  if (/paylocity\.com$/.test(host) && /\/Jobs\/FileUpload\/?$/i.test(path))
    return { kind: "fake", why: "paylocity upload (local fake)", response: { status: 200, contentType: "text/plain", body: JSON.stringify({ FileStoreId: 900001, IsSuccessResult: true, Message: "" }) } };
  if (method === "POST" && /\/rails\/active_storage\/direct_uploads\/?$/.test(path)) {
    let blob = {};
    try {
      blob = JSON.parse(req.postData() || "{}").blob || {};
    } catch {
      /* not JSON */
    }
    return {
      kind: "fake",
      why: "active storage direct upload (local fake)",
      response: { status: 200, contentType: "application/json", body: JSON.stringify({ id: 900001, key: "localfake900001", filename: blob.filename || "resume.pdf", content_type: blob.content_type || "application/pdf", byte_size: blob.byte_size || 1, checksum: blob.checksum || "", signed_id: "localfake-signed-id", direct_upload: { url: "https://localfake-bucket.s3.amazonaws.com/localfake900001", headers: { "Content-Type": blob.content_type || "application/pdf" } } }) },
    };
  }
  if (/(^|\.)s3[.-]([a-z0-9-]+\.)?amazonaws\.com$/.test(host) || /storage\.googleapis\.com$|blob\.core\.windows\.net$/.test(host))
    return { kind: "fake", why: "object-store upload (local fake)", response: { status: 204, body: "" } };
  if (/multipart\/form-data/.test(ct) && /upload|file|attach|resume|parse|document/i.test(path) && !/submit|apply$|applications?\/?$/i.test(path))
    return { kind: "fake", why: "upload (local fake)", response: { status: 200, contentType: "application/json", body: "{}" } };
  return { kind: "block" };
}

/**
 * Chrome with Job Catcher, signed in to the local backend.
 * `writes` collects what each page tried to send: {blocked, allowed, faked}.
 */
export async function openBrowser({ apiUrl, email, password, served = null }) {
  // CARRY_EXT_FROM: another build's folder (a released zip, unzipped: its
  // manifest.json and dist/) in place of this checkout's build, to score
  // what shipped.
  const from = process.env.CARRY_EXT_FROM || undefined;
  const ext = await launchExtension({ apiUrl, signedIn: false, config: { APP_URL: apiUrl }, ...(from ? { from } : {}) });
  const writes = { blocked: [], allowed: [], faked: [] };
  await ext.context.route("**/*", (route) => {
    const req = route.request();
    const method = req.method();
    // A recorded page is served from its file at its real address (the recorded track).
    if (served) {
      const hit = served(req);
      if (hit) return route.fulfill(hit);
      if (!isLocal(req.url())) return route.abort();
    }
    if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && !isLocal(req.url())) {
      let u = null;
      let where = req.url();
      try {
        u = new URL(req.url());
        where = `${u.host}${u.pathname}`;
      } catch {
        /* not a URL */
      }
      const row = `${method} ${where}`;
      const verdict = writePolicy(method, u, req);
      if (verdict.kind === "allow") {
        writes.allowed.push(`${row} (${verdict.why})`);
        return route.continue();
      }
      if (verdict.kind === "fake") {
        writes.faked.push(`${row} (${verdict.why})`);
        return route.fulfill(verdict.response);
      }
      writes.blocked.push(row);
      return route.abort();
    }
    return route.continue();
  });

  // tabIdOf from an extension page with a time limit (the service-worker
  // handle can hang once MV3 restarts the worker).
  let helper = null;
  const ask = async (u) => {
    if (!helper || helper.isClosed()) {
      helper = await ext.context.newPage();
      await helper.goto(`chrome-extension://${ext.extensionId}/dist/panel/index.html`);
    }
    return helper.evaluate(async (url) => (await chrome.tabs.query({})).filter((t) => t.url === url).sort((a, b) => b.id - a.id)[0]?.id ?? null, u);
  };
  ext.tabIdOf = async (page) => {
    const u = page.url();
    const limit = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error(`tabIdOf timed out after ${ms} ms`)), ms));
    try {
      return await Promise.race([ask(u), limit(15_000)]);
    } catch {
      helper = null;
      return Promise.race([ask(u), limit(15_000)]);
    }
  };

  const login = await ext.bg({ type: "login", email, password });
  if (!login?.ok) throw new Error(`sign-in to the local backend failed: ${JSON.stringify(login).slice(0, 200)}`);
  const auth = await ext.bg({ type: "authStatus" });
  await ext.bg({ type: "refreshAutofillCopy" }).catch(() => {});
  await sleep(2500);
  return { ext, writes, auth };
}

/**
 * The side panel for one tab, in a window of its own (so the job page stays
 * the front tab of its window, as it is beside the real side panel).
 */
export async function openPanel(ext, page) {
  const tabId = await ext.tabIdOf(page);
  const url = `chrome-extension://${ext.extensionId}/dist/panel/index.html?tab=${tabId}`;
  const cdp = await ext.context.newCDPSession(page);
  const opened = ext.context.waitForEvent("page", { timeout: 15_000 });
  await cdp.send("Target.createTarget", { url, newWindow: true, width: 400, height: 1000 }).catch(() => null);
  let panel = await opened.catch(() => null);
  await cdp.detach().catch(() => {});
  if (!panel) {
    panel = await ext.context.newPage();
    await panel.goto(url);
  }
  await panel.setViewportSize({ width: 400, height: 1000 }).catch(() => {});
  await panel.waitForLoadState("domcontentloaded").catch(() => {});
  return { panel, tabId };
}
