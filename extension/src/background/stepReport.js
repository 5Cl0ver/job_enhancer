// Apply for me (spec 045), the background's pure part: the step report Job
// Catcher sends after each step's fill settles (POST /v1/apply/runs/{id}/
// step-report), and what the side panel says about an open app run.
// PURE: unit-tested in test/apply-for-me-045.spec.js.
import { CHOICE_CHARS, MAX_CHOICES, secretText } from "../autofill/applyPage.js";
import { neverKeep } from "../autofill/classify/secrets.js";
import { norm } from "../autofill/stepSheet.js";

// The same cleaning as the live view (spec 055, one rule): never codes, passwords or card numbers.
export const MAX_BOXES = 150;
// The best of what each frame says happened to a file (apply_runs.RESUME_STATES).
const FILE_RANK = ["attached", "unverified", "failed", "no_file", "no_box"];
const SOURCES = new Set(["profile", "saved", "taught", "you", "resume"]);

const text = (v, n) => String(v ?? "").slice(0, n);

/** The best file state any frame reported, or null. */
export function bestFileState(states) {
  return FILE_RANK.find((s) => (states || []).includes(s)) || null;
}

/** One box, cleaned for the app. */
function cleanBox(b) {
  if (!b?.q || secretText(b.q)) return null;
  // Spec 093: checked again here, whatever the page's reader said: a box
  // that asks for a secret, or an answer that is a Social Security number,
  // never goes to the app (Claude reads these).
  if (neverKeep(b.a, b.q)) return null;
  const row = { q: text(b.q, 300).trim(), a: text(b.a, 2000) };
  if (!row.q) return null;
  if (b.by === "job_catcher") row.by = "job_catcher";
  if (SOURCES.has(b.from)) row.from = b.from;
  if (b.required === true) row.required = true;
  if (b.check === true) row.check = true;
  // The site's error by the box (0.55.1).
  if (typeof b.err === "string" && b.err.trim()) row.err = text(b.err.trim(), 160);
  if (Array.isArray(b.options) && b.options.length) {
    row.options = b.options.slice(0, MAX_CHOICES).map((o) => text(o, CHOICE_CHARS));
    if (b.free === true) row.free = true;
  }
  return row;
}

/**
 * The step report: every frame's boxes (the top frame's first), the site's
 * name for the step, whether its last Submit is on it, and what happened to
 * the résumé and the cover letter.
 * @param {{
 *   url: string, title?: string,
 *   frames: Array<{boxes?: any[], final?: boolean, step?: string}>,
 *   files?: Array<{resume?: string, cover_letter?: string}>,
 * }} input
 */
export function stepReportBody(input) {
  return stepReportParts(input).body;
}

/**
 * The step report, and where each of its boxes is on the page (`places`,
 * one per box: the frame it came from and which box asking that question
 * it is in that frame, as boxForFix counts them), so a fix for the app's
 * `k`-th box goes to that one box only.
 * @param {Parameters<typeof stepReportBody>[0] & {frames: Array<{frameId?: number}>}} input
 */
export function stepReportParts({ url, title = "", frames = [], files = [] }) {
  const boxes = [];
  const places = [];
  for (const f of frames) {
    const inFrame = new Map(); // question → boxes seen in this frame
    for (const b of f?.boxes || []) {
      const q = norm(b?.q);
      const local = (inFrame.get(q) || 0) + 1;
      inFrame.set(q, local);
      const row = cleanBox(b);
      if (!row) continue;
      boxes.push(row);
      places.push({ frameId: f?.frameId ?? 0, q, k: local });
      if (boxes.length >= MAX_BOXES) break;
    }
    if (boxes.length >= MAX_BOXES) break;
  }
  const step = frames.map((f) => String(f?.step || "").trim()).find(Boolean) || "";
  const body = {
    url: text(url, 2000),
    title: text(title, 200),
    ...(step ? { step: text(step, 120) } : {}),
    boxes,
    final: frames.some((f) => f?.final === true),
  };
  const resume = bestFileState(files.map((f) => f?.resume));
  const letter = bestFileState(files.map((f) => f?.cover_letter));
  if (resume) body.resume = resume;
  if (letter) body.cover_letter = letter;
  return { body, places };
}

/** Which step the page shows, by its questions (never its answers: a fix
 * changes those). */
export function stepSig(boxes) {
  return (boxes || []).map((b) => norm(b?.q)).join("\u0001");
}

/**
 * Where a fix goes: the app's `k`-th box asking `q` on the step reported
 * (counted like the app, over the boxes sent), as {frameId, k} in its frame;
 * null when it isn't on that step.
 */
export function fixTarget(places, fix) {
  const want = norm(fix?.q);
  const k = Number.isInteger(fix?.k) && fix.k > 0 ? fix.k : 1;
  if (!want) return null;
  const same = (places || []).filter((p) => p.q === want);
  const at = same[k - 1];
  return at ? { frameId: at.frameId, k: at.k } : null;
}

// The run's statuses Job Catcher fills new steps in (never "prepare": the
// files aren't OK'd yet).
export const FILL_STATUSES = new Set(["filling", "needs_you", "review", "final_check", "submitting"]);

/**
 * What the side panel says about an open app run, in plain words.
 * @param {{status?: string, drive?: {go_on?: {n?: number}|null, fixes?: any[], final_ok?: boolean}}} data  GET /v1/apply/active
 * @param {{steps?: number, filling?: boolean, onTab?: boolean, hidden?: boolean}} [local]  steps reported here, a fill going on, the tab is the run's, filling waits for the run's tab to show
 * @returns {{tone: "work"|"you"|"app"|"done", text: string, open: boolean, stop: boolean}}
 */
export function appRunView(data, { steps = 0, filling = false, onTab = true, hidden = false } = {}) {
  const status = data?.status || "";
  const drive = data?.drive || {};
  const n = steps + 1;
  if (status === "prepare") return { tone: "app", text: "Waiting for you to OK the files in Job Enhancer", open: true, stop: true };
  if (status === "sent") return { tone: "done", text: "Sent. It's in Applied now.", open: true, stop: false };
  // Filling waits while the application's tab is in the background (0.55.1).
  if (!onTab && hidden && status === "filling") return { tone: "you", text: "Switch to the application tab to keep filling", open: true, stop: true };
  if (!onTab) return { tone: "app", text: "Applying for you in another tab", open: true, stop: true };
  if (status === "needs_you") return { tone: "you", text: `Step ${Math.max(1, steps)} needs you: answer below, or in Job Enhancer`, open: true, stop: true };
  if (status === "review") return { tone: "app", text: "Waiting for your OK in Job Enhancer", open: true, stop: true };
  if (status === "final_check") return { tone: "app", text: "Last step: waiting for your OK in Job Enhancer", open: true, stop: true };
  if (status === "submitting") {
    return drive.final_ok
      ? { tone: "you", text: "OK'd. Press the site's Submit yourself when you're ready", open: true, stop: true }
      : { tone: "app", text: "Checking that it was sent…", open: true, stop: true };
  }
  if (status === "filling") {
    if (filling || (drive.fixes || []).length) return { tone: "work", text: `Filling step ${Math.max(1, steps)}…`, open: false, stop: true };
    if (drive.go_on && steps) return { tone: "you", text: `Step ${steps} is filled. Press Next on the page when you're ready`, open: false, stop: true };
    return { tone: "work", text: `Filling step ${n}…`, open: false, stop: true };
  }
  return { tone: "app", text: "Applying for you", open: true, stop: true };
}
