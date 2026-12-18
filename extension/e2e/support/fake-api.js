// A fake Job Enhancer server for the browser tests: the app's API and the bits
// of Supabase Auth the extension calls. Everything it holds is invented — the
// tests never reach a real server, account or person.
//
//   const api = await startFakeApi();
//   api.state.scoutRun = { run_id: "run-1" };   // change answers mid-test
//   api.override("/v1/answers/fill-assist", { status: 500 });
//   api.calls("/v1/scout/captures")             // what the extension sent
//   await api.close();
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { cleanQuestion } from "../../src/autofill/profile/clean.js";

// ---- The answer matcher (spec 084, T030) ------------------------------------
// The applicant above as the career profile holds them (the bundle's `fields`),
// the match index the server builds for a user with no wordings (kept current
// by backend test_profile_match_index_copy.py), and the server's answers to
// resolve, replayed from test/real/resolve_084.json (the real pages' and the
// look-alike page's questions). With REAL_RESOLVE=update a question the
// recording lacks is sent once to the server's own rules
// (backend/tests/support/matcher_stub.py, run with the backend's Python, or
// BACKEND_PYTHON) and its answer kept. Without it, a question the recording
// lacks is answered `fallback` and listed in `state.resolveMisses`, so a stale
// file shows; backend test_matcher_stub.py checks every kept answer is current.
const EXT = dirname(dirname(dirname(fileURLToPath(import.meta.url)))); // extension/
export const APPLICANT_084 = join(EXT, "e2e", "support", "applicant-084.json");
export const RESOLVE_084 = join(EXT, "test", "real", "resolve_084.json");
const MATCH_INDEX = JSON.parse(readFileSync(join(EXT, "test", "fixtures", "match-index.json"), "utf8")).index;
const RECORD = process.env.REAL_RESOLVE === "update";
const STUB = join(dirname(EXT), "backend", "tests", "support", "matcher_stub.py");

/** What a recorded answer is keyed by: everything the server's rules read of a question, not its id. */
export function resolveKey(q, company) {
  const attrs = Object.fromEntries(Object.entries(q?.attrs || {}).filter(([, v]) => v != null).sort(([a], [b]) => a.localeCompare(b)));
  const parts = [q?.text || "", q?.kind || "", q?.options || [], attrs, q?.system || "", company || ""];
  return createHash("sha1").update(JSON.stringify(parts)).digest("hex");
}

function readRecording() {
  return existsSync(RESOLVE_084) ? JSON.parse(readFileSync(RESOLVE_084, "utf8")) : { answers: {} };
}

/** The server's rules, one process for the whole run (REAL_RESOLVE=update only). */
let stub = null;
function stubAsk(body) {
  if (!stub) {
    const py = process.env.BACKEND_PYTHON || join(dirname(EXT), "backend", ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
    const proc = spawn(py, ["-I", STUB, APPLICANT_084], { stdio: ["pipe", "pipe", "inherit"] });
    const waiting = [];
    let buf = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => {
      buf += chunk;
      let at;
      while ((at = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, at);
        buf = buf.slice(at + 1);
        waiting.shift()?.(JSON.parse(line));
      }
    });
    proc.unref();
    stub = { proc, waiting };
  }
  return new Promise((r) => {
    stub.waiting.push(r);
    stub.proc.stdin.write(JSON.stringify(body) + "\n");
  });
}

/** The invented person every test fills forms for. */
export const PERSON = {
  email: "wren@example.com",
  profile: {
    first_name: "Wren",
    last_name: "Calloway",
    phone: "555-010-4477",
    address_line1: "12 Ferry Lane",
    address_line2: null,
    city: "Harborview",
    state: "OR",
    postal_code: "97000",
    country: "United States",
    linkedin_url: "https://www.linkedin.example/in/wren-calloway",
    github_url: "https://github.example/wrencalloway",
    portfolio_url: "https://wren.example",
    authorized_to_work: true,
    requires_sponsorship: false,
    willing_to_relocate: true,
    desired_salary: 85000,
    notice_period: "2 weeks",
  },
};

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  req.rawBody = Buffer.concat(chunks); // a packed body (a saved page) as sent
  const text = req.rawBody.toString("utf8");
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}

export async function startFakeApi() {
  const state = {
    profile: { ...PERSON.profile },
    email: PERSON.email,
    answers: [],
    scoutRun: { run_id: null, any_site: false },
    // Apply with Claude (spec 022): what GET /v1/apply/active answers.
    applyRun: { run_id: null },
    photoTypes: [], // the content-type of each photo Job Catcher sent
    saved: [], // [{title, company, url}] — what /saved-jobs/check knows
    // The saved-jobs list the panel shows (GET /v1/saved-jobs/summary).
    jobs: [],
    jobsVersion: 1,
    // The user's folders (GET /v1/collections/): [{id, name}]. A save names one with collection_id.
    collections: [],
    claudeProjectUrl: "",
    documents: [], // what the panel saved or generated
    syncs: [], // Indeed applications the panel synced
    bundleVersion: 1, // bumped whenever the profile or answers change
    history: null, // the résumé read into {work, education}
    years: null, // the years its dated jobs add up to (spec 052)
    // question text -> {labels?, text?, sure, evidence?}: the fake AI's answers on a fill (071 C)
    aiFill: {},
    taught: [], // boxes taught with "Point at a box": {id, site, fingerprint, profile_key, answer}
    resume: { filename: "wren-calloway.pdf", bytes: Buffer.from("%PDF-1.4\n% invented résumé\n") },
    // The user's other résumés (spec 020): id -> {filename, bytes, details}.
    resumes: {},
    jobResumes: {}, // saved job id -> résumé id (PUT /v1/saved-jobs/:id/resume)
    // Cover letters (spec 031): id -> {filename, text}.
    coverLetters: {},
    // Is the app's free AI writing on (spec 041)? Off, as it is live.
    aiWriting: false,
    // Quick-card suggestions (spec 060 B): the user's Smart boost switch, and
    // the earlier question the fake matches a page question to: {from_ref, from_question}.
    smartBoost: false,
    suggestions: {},
    // "Write it for me" (086 B): whether the person has it, and the draft the fake writes.
    essayOn: false,
    essayDraft: { status: "ok", draft: "", flags: [], used: null },
    // "Use AI" and the résumé help (087 US8/US9): behind the same switch.
    aiAnswer: { status: "ok", pick: null, text: "", flags: [] },
    historyHelp: { status: "ok", proposals: [] },
    // Answer once (086 A): question text -> {decision, why, field_key, value, from}; off when null.
    answerOnce: null,
    promoted: false, // one-site answers already made answers for every site (spec 020)
    // Job Catcher Connect (spec 019): the request under way, how long it lasts,
    // the newest version, the hellos received, the id the /connect page asks.
    connect: null,
    connectSeconds: 300,
    connectAutoApprove: true,
    latest: null,
    hellos: [],
    // Spec 060: the oldest version still allowed to fill (null: no block), and
    // the fill records Job Catcher sent ({status} to answer with, when set).
    minFill: null,
    fillRecords: [],
    fillRecordsStatus: null,
    extensionId: "",
    // Bugs & ideas (spec 032): is this the app's owner, the reports and
    // pictures "Report a problem here" sent, and Job Catcher's own failures.
    isOwner: false,
    bugs: [],
    bugShots: [], // {id, type, bytes}
    caught: [],
    // "Save this page for testing" (spec 053): each one as the server unpacks it.
    recordings: [],
    // A limit reached on "Save this page for testing" (spec 055): the answer
    // the server gives, {status, body}, or null.
    recordingRefusal: null,
    // Job bots (spec 046 C): the board searches handed to Job Catcher, in
    // order; each {id, run_id, site, search_url, …limits, status}. `botOpen`
    // decides which rows of a page to open (default: all of them).
    botOrders: [],
    botOpen: null,
    // Each board's saved health (050): "needs_you" after a check, "ok" after
    // Continue or a Stop; and the boards a running run left out.
    botHealth: {},
    botSkipped: [],
    // The answer matcher (spec 084): null — no `matcher` in the bundle, so
    // every fill takes today's path, as before 084. {mode: "on"|"shadow",
    // ai} — the bundle says it, with the applicant's career profile.
    matcher: null,
    fields: JSON.parse(readFileSync(APPLICANT_084, "utf8")).fields,
    jobFields: [],
    needsConfirm: [],
    matchIndex: MATCH_INDEX,
    // (body) => reply: answer resolve by hand instead of the recording.
    resolve: null,
    resolveMisses: [], // questions the recording lacked (a stale resolve_084.json)
    profileSaves: [], // what the new path saved: {method, path, body}
    shadowReports: [], // shadow mode's reports, as the server took them (PR 4)
    // Work experience (spec 085 C): null — no `work` in the bundle (off, as
    // before 085). {mode: "on", follow_ups: [{job_key, answers}]} — said on
    // every reply; PUT /v1/autofill/work-follow-ups merges into it.
    work: null,
    workSaves: [], // each PUT body, as sent
    // 085-D: keep what the new path saves, as the server does (off: only
    // listed in profileSaves, as before). A field's answer becomes the
    // bundle's; a new question becomes a custom field whose wording the
    // match index links (layer user_wording), so the next page finds it.
    keepSaves: false,
  };
  const log = []; // {method, path, body, at}
  const overrides = new Map(); // path -> {status, body, delay} | (req, body) => {status, body}
  let delay = 0; // every reply waits this long (a slow or waking server)

  const routes = {
    "POST /auth/v1/token": () => ({
      body: {
        access_token: "test-token",
        refresh_token: "test-refresh",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      },
    }),
    "GET /v1/users/me": () => ({
      body: { email: state.email, claude_project_url: state.claudeProjectUrl },
    }),
    // Job Catcher's one account setting (PATCH /v1/users/me is app-only).
    "PATCH /v1/users/me/claude-project": (b) => {
      if (typeof b?.claude_project_url === "string") state.claudeProjectUrl = b.claude_project_url;
      return { body: { email: state.email, claude_project_url: state.claudeProjectUrl } };
    },
    "PATCH /v1/users/me": (b) => {
      if (typeof b?.claude_project_url === "string") state.claudeProjectUrl = b.claude_project_url;
      return { body: { email: state.email, claude_project_url: state.claudeProjectUrl } };
    },
    "GET /v1/users/me/application-profile": () => ({ body: state.profile }),
    "PUT /v1/users/me/application-profile": (b) => {
      state.profile = { ...state.profile, ...b };
      state.bundleVersion++;
      return { body: state.profile };
    },
    "GET /v1/users/me/custom-answers": () => ({ body: state.answers }),
    "PUT /v1/users/me/custom-answers": (b) => {
      for (const a of b?.answers || []) {
        // Left as Job Catcher filled it (spec 060): seen again, nothing changed.
        if (a.confirmed) continue;
        state.answers = state.answers.filter((x) => x.question_key !== a.question_key);
        state.answers.push(a);
      }
      state.bundleVersion++;
      return { body: b?.answers || [] };
    },
    "POST /v1/users/me/custom-answers/used": () => ({ status: 204 }),
    "DELETE /v1/users/me/custom-answers/:key": (_b, req) => {
      const key = decodeURIComponent(req.url.split("/").pop());
      state.answers = state.answers.filter((x) => x.question_key !== key);
      state.bundleVersion++;
      return { status: 204 };
    },
    "GET /v1/ai/resumes/active/file": () => ({
      raw: state.resume.bytes,
      headers: { "content-type": "application/pdf", "X-Resume-Filename": state.resume.filename },
    }),
    // One sealed AI pass per page (071 C): answers as option ids of each
    // question's own list, like the app; "off" while Smart boost is off.
    "POST /v1/answers/fill-assist": (b) => {
      const seen = { resume: b?.resume_id ? { id: b.resume_id, filename: state.resume?.filename || "" } : null, posting: { source: b?.saved_job_id ? "saved_job" : b?.posting_text ? "page" : "none", title: null }, prompt: "", tokens_est: 0 };
      if (!state.smartBoost) return { body: { available: false, reason: "off", answers: [], skipped: [], seen } };
      const answers = [];
      for (const q of b?.questions || []) {
        const a = state.aiFill[q.text];
        if (!a) continue;
        const option_ids = (a.labels || []).map((l) => q.options.find((o) => o.label === l)?.id).filter(Boolean);
        answers.push({ id: q.id, option_ids, text: a.text ?? null, sure: !!a.sure, basis: "resume", evidence: a.evidence || "", cached: false });
      }
      return { body: { available: true, reason: null, answers, skipped: [], seen: { ...seen, prompt: (b?.questions || []).map((q) => q.text).join(" / ") } } };
    },
    // "Write it for me" (086 B): the switch, a draft for the job asked about, the text kept.
    "GET /v1/answers/essay/switch": () => ({ body: { on: state.essayOn, ai: "on" } }),
    "POST /v1/answers/essay-draft": () => ({ body: state.essayOn ? state.essayDraft : { status: "off", draft: "", flags: [] } }),
    "POST /v1/answers/essay-used": () => ({ body: { status: "saved", field_key: "custom.essay01" } }),
    "POST /v1/answers/ai-answer": () => ({ body: state.essayOn ? state.aiAnswer : { status: "off" } }),
    "POST /v1/answers/history-help": () => ({ body: state.essayOn ? state.historyHelp : { status: "off", proposals: [] } }),
    // Answer once (086 A, 087 two calls): the app's decision per box, by its
    // question. Phase 1 answers with the rules' rows (no `source: "ai"`) and
    // says `ai: "later"` when an AI row is waiting; phase 2 (`/ai`) answers
    // with every row, as the state says (a test may plant an AI "fill" to
    // prove Job Catcher never writes it). A verdict is only recorded.
    "POST /v1/answers/answer-once": (b) => {
      if (!state.answerOnce) return { body: { on: false, ai: "off", past: 0, boxes: [] } };
      const rows = Object.entries(state.answerOnce).filter(([, d]) => d.source !== "ai");
      const later = Object.values(state.answerOnce).some((d) => d.source === "ai");
      const boxes = (b?.boxes || []).map((x) => {
        const d = rows.find(([q]) => x.question.includes(q))?.[1];
        return d ? { box: x.id, ...d } : { box: x.id, decision: "none", why: "no_past" };
      });
      return { body: { on: true, ai: later ? "later" : "none", past: Object.keys(state.answerOnce).length, boxes } };
    },
    "POST /v1/answers/answer-once/ai": (b) => {
      if (!state.answerOnce) return { body: { on: false, ai: "off", past: 0, boxes: [] } };
      const boxes = (b?.boxes || []).map((x) => {
        const d = Object.entries(state.answerOnce).find(([q]) => x.question.includes(q))?.[1];
        return d ? { box: x.id, ...d } : { box: x.id, decision: "none", why: "no_past" };
      });
      return { body: { on: true, ai: "used", past: Object.keys(state.answerOnce).length, boxes } };
    },
    "POST /v1/answers/answer-once/verdict": () => ({ body: { ok: true } }),
    "POST /v1/answers/suggest": (b) => {
      if (!state.smartBoost) return { body: { available: false, reason: "off", suggestions: [] } };
      const suggestions = [];
      for (const q of b?.questions || []) {
        const s = state.suggestions[q.question];
        if (s) suggestions.push({ id: q.id, from_ref: s.from_ref, from_question: s.from_question });
      }
      return { body: { available: true, reason: null, suggestions } };
    },
    "GET /v1/autofill/bundle": (_b, req) => {
      // The matcher's mode is part of the version, as the server's is (a switch moves it).
      const mode = state.matcher?.mode || null;
      const version = `b${state.bundleVersion}${mode ? `-${mode}` : ""}`;
      // The answer matcher (084, contracts/api.md section 7): on every reply when set.
      const matcher = mode ? { matcher: { mode, index_etag: indexEtag(), ai: state.matcher.ai || "off" } } : {};
      if (new URL(req.url, "http://x").searchParams.get("version") === version) {
        return { body: { changed: false, version, ai_writing: state.aiWriting, smart_boost: state.smartBoost, ...matcher, ...(state.work ? { work: state.work } : {}) } };
      }
      const on = mode === "on" ? { catalog_version: 1, fields: state.fields, job_fields: state.jobFields, needs_confirm: state.needsConfirm } : {};
      return {
        body: {
          ...matcher,
          ...(state.work ? { work: state.work } : {}),
          ...on,
          changed: true,
          version,
          ai_writing: state.aiWriting,
          smart_boost: state.smartBoost,
          email: state.email,
          profile: state.profile,
          answers: state.answers,
          taught: state.taught,
          history: state.history,
          years_experience: state.years,
          history_pending: false,
          promoted: state.promoted,
          resume: state.resume
            ? { id: "resume-1", filename: state.resume.filename, mime: "application/pdf", updated_at: "2026-11-23T08:00:00Z" }
            : null,
        },
      };
    },
    // ---- The answer matcher (spec 084) ----
    "GET /v1/profile/match-index": (_b, req) => {
      if (!state.matcher) return { status: 409, body: { code: "PROFILE_STORE_OFF" } };
      const etag = indexEtag();
      if (req.headers["if-none-match"] === etag) return { raw: "", status: 304, headers: { ETag: etag } };
      return { raw: JSON.stringify(state.matchIndex), headers: { "content-type": "application/json", ETag: etag } };
    },
    "POST /v1/profile/resolve": async (b) => {
      if (state.resolve) return { body: await state.resolve(b) };
      return { body: await resolveFromRecording(b) };
    },
    "PUT /v1/profile/fields/:key": (b, req) => {
      state.profileSaves.push({ method: "PUT", path: req.url.split("?")[0], body: b });
      if (state.keepSaves) keepField(decodeURIComponent(req.url.split("?")[0].split("/").pop()), b?.value);
      return { body: { field_key: decodeURIComponent(req.url.split("?")[0].split("/").pop()), changed: true } };
    },
    "POST /v1/profile/wordings": (b) => {
      state.profileSaves.push({ method: "POST", path: "/v1/profile/wordings", body: b });
      return { status: 201, body: { id: `w${state.profileSaves.length}`, field_key: b?.field_key } };
    },
    // Shadow reports (084 PR 4): taken only while the user's mode is shadow.
    "POST /v1/profile/matcher-shadow": (b) => {
      if (state.matcher?.mode !== "shadow") return { status: 409, body: { detail: { code: "MATCHER_NOT_SHADOW" } } };
      state.shadowReports.push(b);
      return { status: 204 };
    },
    "POST /v1/profile/form-answers": (b) => {
      state.profileSaves.push({ method: "POST", path: "/v1/profile/form-answers", body: b });
      if (state.keepSaves) keepForms(b?.items || []);
      return { body: { results: (b?.items || []).map((_, n) => ({ n, field_key: `custom.e2e${n}`, created: true, changed: true })) } };
    },
    "POST /v1/autofill/taught": (b) => {
      const t = { id: `t${state.taught.length + 1}`, ...b };
      // The server's rule: stable names decide; else label + section + place.
      const same = (x, y) => {
        if ((x?.kind || "") !== (y?.kind || "")) return false;
        const strong = ["name", "id", "testid"].filter((k) => x?.[k] && y?.[k]);
        if (strong.length) return strong.every((k) => x[k] === y[k]);
        return !!x?.label && x.label === y?.label && x.section === y?.section && x.index === y?.index;
      };
      state.taught = [...state.taught.filter((x) => !(x.site === b.site && same(x.fingerprint, b.fingerprint))), t];
      state.bundleVersion++;
      return { status: 201, body: { id: t.id } };
    },
    "GET /v1/autofill/taught": () => ({
      body: state.taught.map((t) => ({ id: t.id, site: t.site, label: t.fingerprint?.label || "", profile_key: t.profile_key ?? null, answer_preview: t.answer ? t.answer.slice(0, 40) : null })),
    }),
    "DELETE /v1/autofill/taught/:id": (_b, req) => {
      const id = req.url.split("/").pop();
      state.taught = state.taught.filter((t) => t.id !== id);
      state.bundleVersion++;
      return { status: 204 };
    },
    "POST /v1/ai/work-history": () => ({ body: { entries: state.history?.work || [] } }),
    "PUT /v1/autofill/work-follow-ups": (b) => {
      state.workSaves.push(b);
      if (!state.work) state.work = { mode: "off", follow_ups: [] };
      const row = state.work.follow_ups.find((r) => r.job_key === b.job_key) || { job_key: b.job_key, answers: {} };
      row.answers = { ...row.answers, ...b.answers };
      state.work.follow_ups = [...state.work.follow_ups.filter((r) => r.job_key !== b.job_key), row];
      return { body: { id: `w${state.workSaves.length}`, job_key: b.job_key, job_label: b.job_label || "", answers: row.answers } };
    },
    "GET /v1/saved-jobs/summary": (_b, req) => {
      const asked = new URL(req.url, "http://x").searchParams.get("version");
      const version = `v${state.jobsVersion}`;
      if (asked === version) return { body: { changed: false, version } };
      return { body: { changed: true, version, jobs: state.jobs } };
    },
    "POST /v1/saved-jobs/check": (b) => ({
      body: {
        saved: state.saved.some(
          (s) => s.title === b?.title && s.company === b?.company,
        ),
        needs_details: false,
      },
    }),
    "GET /v1/collections/": () => ({ body: state.collections.map((c, i) => ({ sort_order: i, is_default: false, ...c })) }),
    "POST /v1/saved-jobs/manual": (b) => {
      // Only into one of the user's own folders, as the app answers.
      if (b?.collection_id && !state.collections.some((c) => c.id === b.collection_id)) return { status: 404, body: { detail: "Collection not found" } };
      state.saved.push({ title: b?.title, company: b?.company, url: b?.url });
      const n = state.jobs.length + 1;
      state.jobs.unshift({
        id: `saved-${n}`,
        job_listing_id: `listing-${n}`,
        title: b?.title,
        company: b?.company,
        location: b?.location,
        url: b?.url,
        applied_at: null,
        collection_id: b?.collection_id ?? null,
      });
      state.jobsVersion++;
      // The saved listing as the app keeps it: here, the page's own workplace
      // field (the real app also reads the posting's words, spec 055).
      const job_listing = {
        location: b?.location,
        salary_min: b?.salary_min ?? null,
        salary_max: b?.salary_max ?? null,
        salary_period: b?.salary_period ?? null,
        workplace: b?.workplace || "unknown",
      };
      return { status: 201, body: { id: `saved-${n}`, job_listing_id: `listing-${n}`, ...b, job_listing } };
    },
    "POST /v1/saved-jobs/backfill": () => ({ body: { updated: false } }),
    "POST /v1/saved-jobs/mark-applied": (b) => {
      let job =
        (b?.saved_job_id && state.jobs.find((j) => j.id === b.saved_job_id)) ||
        state.jobs.find((j) => j.title === b?.title && j.company === b?.company) ||
        (b?.create && state.jobs.find((j) => j.url === b.create.url));
      // A Workday application never saved (spec 034): saved from the page, then applied.
      let created = false;
      if (!job && b?.saved_job_id == null && b?.create) {
        const n = state.jobs.length + 1;
        job = { id: `saved-${n}`, job_listing_id: `listing-${n}`, ...b.create, applied_at: null };
        state.jobs.unshift(job);
        created = true;
      }
      if (job) {
        job.applied_at = new Date().toISOString();
        state.jobsVersion++;
      }
      return { body: { matched: !!job, created } };
    },
    "POST /v1/saved-jobs/sync-applications": (b) => {
      const apps = b?.applications || [];
      state.syncs.push(...apps);
      return {
        body: {
          updated: 0,
          imported: apps.length,
          skipped: 0,
          outcomes: apps.map((a) => ({ action: "imported", title: a.title, company: a.company, stage: a.stage })),
        },
      };
    },
    "GET /v1/ai/resumes": () => ({
      body: [
        { id: "resume-1", is_active: true, filename: "Wren_Calloway_Resume.pdf" },
        ...Object.entries(state.resumes).map(([id, r]) => ({ id, is_active: false, filename: r.filename })),
      ],
    }),
    "GET /v1/autofill/resumes/:id/file": (_b, req) => {
      const r = state.resumes[decodeURIComponent(req.url.split("/")[4])];
      if (!r) return { status: 404, body: { detail: "Not found" } };
      return { raw: r.bytes, headers: { "content-type": "application/pdf", "X-Resume-Filename": r.filename } };
    },
    "GET /v1/autofill/resumes/:id/details": (_b, req) => {
      const id = decodeURIComponent(req.url.split("/")[4]);
      const r = state.resumes[id];
      if (!r) return { status: 404, body: { detail: "Not found" } };
      return { body: { resume_id: id, filename: r.filename, read: !r.unread, work: [], education: [], skills: [], certifications: [], websites: [], ...(r.unread ? {} : r.details || {}) } };
    },
    "GET /v1/autofill/cover-letters/:id": (_b, req) => {
      const id = decodeURIComponent(req.url.split("?")[0].split("/")[4]);
      const l = state.coverLetters[id];
      if (!l) return { status: 404, body: { detail: "Not found" } };
      const pdf = Buffer.from("%PDF-1.4 invented cover letter").toString("base64");
      // An uploaded letter (spec 042) is its own file, with its own type.
      const own = l.b64 ? { pdf_base64: l.b64, mime: l.mime } : { pdf_base64: pdf };
      return { body: { id, filename: l.filename, text: l.text, ...own } };
    },
    // The user's own cover letter for a job (spec 041): it becomes the job's.
    "POST /v1/saved-jobs/:id/cover-letter/write": (b, req) => {
      const id = decodeURIComponent(req.url.split("/")[3]);
      const job = state.jobs.find((j) => j.id === id);
      if (!job) return { status: 404, body: { detail: "Saved job not found" } };
      if (!String(b?.text || "").trim()) return { status: 422, body: { detail: "empty" } };
      const letter = `cl-own-${Object.keys(state.coverLetters).length + 1}`;
      state.coverLetters[letter] = { filename: "Cover letter.pdf", text: b.text };
      job.cover_letter_id = letter;
      state.jobsVersion++;
      return { status: 201, body: { id: letter } };
    },
    // A résumé tailored in Write becomes the job's own (spec 041): a résumé
    // whose file is the document's PDF.
    "POST /v1/saved-jobs/:id/resume/document": (b, req) => {
      const id = decodeURIComponent(req.url.split("/")[3]);
      const job = state.jobs.find((j) => j.id === id);
      if (!job || !b?.document_id) return { status: 404, body: { detail: "Résumé not found for this job" } };
      const resumeId = `r-${b.document_id}`;
      state.resumes[resumeId] = { filename: `Wren Calloway - ${job.title}.pdf`, bytes: Buffer.from("%PDF-1.4 invented tailored résumé"), details: {} };
      job.resume_id = resumeId;
      state.jobsVersion++;
      return { body: { resume_id: resumeId, filename: state.resumes[resumeId].filename } };
    },
    "PATCH /v1/saved-jobs/:id/listing": (b, req) => {
      const id = decodeURIComponent(req.url.split("/")[3]);
      const job = state.jobs.find((j) => j.id === id);
      if (!job) return { status: 404, body: { detail: "Not found" } };
      Object.assign(job, b);
      state.jobsVersion++;
      return { body: job };
    },
    "PUT /v1/saved-jobs/:id/resume": (b, req) => {
      const id = decodeURIComponent(req.url.split("/")[3]);
      state.jobResumes[id] = b?.resume_id || (b?.usual ? "usual" : null);
      const job = state.jobs.find((j) => j.id === id);
      if (job) {
        job.resume_id = b?.resume_id || null;
        job.resume_usual = !b?.resume_id && !!b?.usual;
      }
      state.jobsVersion++;
      return { status: 204 };
    },
    "POST /v1/autofill/resumes/:id/read": (_b, req) => {
      const id = decodeURIComponent(req.url.split("/")[4]);
      const r = state.resumes[id];
      if (!r) return { status: 404, body: { detail: "Not found" } };
      r.details = { ...(r.details || {}), ...(r.readsAs || {}) };
      r.unread = false;
      return { body: { resume_id: id, filename: r.filename, read: true, work: [], education: [], skills: [], certifications: [], websites: [], ...r.details } };
    },
    "POST /v1/autofill/promoted": () => {
      state.promoted = true;
      state.bundleVersion++;
      return { status: 204 };
    },
    "POST /v1/ai/generate": (b) => {
      // As the server (ai.py, 069 C): nothing is written with Smart boost off.
      if (!state.smartBoost) return { status: 403, body: { detail: "Turn on Smart boost first" } };
      const doc = {
        id: `doc-${state.documents.length + 1}`,
        content:
          b?.document_type === "resume"
            ? "WREN CALLOWAY\nField Service Technician\n- Repaired lab equipment at 40 customer sites."
            : "Dear Hiring Team,\nI'd like to bring five years of field repair work to Tidewell Labs.",
        ...b,
      };
      state.documents.push(doc);
      return { status: 201, body: doc };
    },
    "POST /v1/ai/prompt": (b) => ({
      body: { prompt: `Write a ${b?.document_type} for the job.`, job_title: "Field Service Technician", company: "Tidewell Labs" },
    }),
    "POST /v1/ai/documents/manual": (b) => {
      const doc = { id: `doc-${state.documents.length + 1}`, ...b };
      state.documents.push(doc);
      return { status: 201, body: doc };
    },
    "GET /v1/ai/documents/:id/pdf": () => ({
      raw: Buffer.from("%PDF-1.4\n% invented document\n"),
      headers: { "content-type": "application/pdf" },
    }),
    // ---- Job Catcher Connect + hello (spec 019) ----
    "POST /v1/extension/connect/start": (b) => {
      state.connect = {
        code: "K7QM-3XPD",
        pollToken: `poll-${Math.random().toString(36).slice(2)}-${"p".repeat(20)}`,
        proofHash: String(b?.proof_hash || ""),
        status: "pending",
      };
      return { body: { code: state.connect.code, poll_token: state.connect.pollToken, expires_in: state.connectSeconds } };
    },
    "POST /v1/extension/connect/approve": (b) => {
      const c = state.connect;
      const proofHash = createHash("sha256").update(String(b?.proof || "")).digest("hex");
      if (!c || c.status !== "pending" || b?.code !== c.code || proofHash !== c.proofHash) {
        return { status: 404, body: { detail: "That Connect link has expired." } };
      }
      c.status = "approved";
      return { body: { status: "approved" } };
    },
    "POST /v1/extension/connect/poll": (b) => {
      const c = state.connect;
      if (!c || b?.poll_token !== c.pollToken) return { status: 404, body: { detail: "gone" } };
      if (c.status === "approved") {
        c.status = "used";
        return { body: { status: "approved", token: `jcx_${"t".repeat(43)}`, email: state.email } };
      }
      return { body: { status: c.status } };
    },
    "POST /v1/extension/connect/cancel": () => {
      if (state.connect) state.connect.status = "cancelled";
      return { body: { status: "cancelled" } };
    },
    "POST /v1/extension/hello": (b) => {
      state.hellos.push(b);
      return { body: { latest: state.latest, update_available: false, is_owner: state.isOwner, min_fill_version: state.minFill } };
    },
    // Fill records (spec 060): kept as sent; the same client id twice is one record.
    "POST /v1/extension/fill-records": (b) => {
      if (state.fillRecordsStatus) return { status: state.fillRecordsStatus, body: { detail: "refused" } };
      const had = state.fillRecords.find((r) => r.client_record_id === b?.client_record_id);
      if (!had) state.fillRecords.push(b);
      return { status: had ? 200 : 201, body: { id: `fill-${state.fillRecords.indexOf(had || b) + 1}` } };
    },
    "DELETE /v1/extension/tokens/current": () => ({ status: 204 }),
    // Job Catcher wakes a sleeping server with this before a Connect (spec 041).
    "GET /health": () => ({ body: { status: "ok" } }),
    "GET /v1/extension/latest": () => ({
      body: { version: state.latest, notes: "", published_at: null, sha256: null, download_url: "https://example.test/job-catcher.zip", min_fill_version: state.minFill },
    }),
    // The app's approval page, reduced to what matters: ask the Job Catcher in
    // this browser for its proof, then approve with it.
    "GET /connect": (_b, req) => {
      const code = new URL(req.url, "http://x").searchParams.get("code") || "";
      return {
        raw: `<!doctype html><meta charset="utf-8"><title>Connect</title><p id="out">asking</p><script>
          const out = document.getElementById("out");
          const rt = window.chrome && chrome.runtime;
          if (!rt || !rt.sendMessage) { out.textContent = "no-extension"; }
          else rt.sendMessage(${JSON.stringify(state.extensionId)}, { type: "connectProof", code: ${JSON.stringify(code)} }, async (reply) => {
            const proof = reply && reply.proof;
            if (!proof) { out.textContent = "no-proof"; return; }
            if (${JSON.stringify(state.connectAutoApprove)}) {
              const r = await fetch("/v1/extension/connect/approve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: ${JSON.stringify(code)}, proof }) });
              out.textContent = r.ok ? "approved" : "refused";
            } else out.textContent = "has-proof";
          });
        </script>`,
        headers: { "content-type": "text/html; charset=utf-8" },
      };
    },
    "GET /v1/scout/runs/active": () => ({ body: state.scoutRun }),
    "POST /v1/scout/captures": () => ({ body: { stored: !!state.scoutRun.run_id } }),
    "GET /v1/apply/active": () => ({ body: state.applyRun }),
    "POST /v1/apply/requests/:id/claim": () => ({ body: { ok: true } }),
    "POST /v1/apply/requests/:id/photo": (_body, req) => {
      state.photoTypes.push(req.headers["content-type"]);
      return { status: 201, body: { id: `p${state.photoTypes.length}` } };
    },
    "POST /v1/apply/requests/:id/result": () => ({ body: { status: "done" } }),
    "POST /v1/apply/runs/:id/event": () => ({ body: { status: "review" } }),
    "POST /v1/apply/runs/:id/live": () => ({ status: 204 }),
    // Apply for me (spec 045): Job Catcher's step report gets the run's state back.
    "POST /v1/apply/runs/:id/step-report": () => ({ body: { status: state.applyRun.status, drive: state.applyRun.drive || {} } }),
    // What happened to the user's fixes, and whether filling waits for the tab (0.55.1).
    // Checked like the app's FillResultsIn: a body it would refuse is a 422 here too.
    "POST /v1/apply/runs/:id/fill-results": (b) => {
      const fixes = b?.fixes ?? [];
      const ok =
        b &&
        typeof b === "object" &&
        Array.isArray(fixes) &&
        fixes.length <= 40 &&
        (b.hidden == null || typeof b.hidden === "boolean") &&
        fixes.every(
          (f) =>
            typeof f?.id === "string" && f.id.length >= 1 && f.id.length <= 40 && typeof f.ok === "boolean" &&
            (f.reason == null || (typeof f.reason === "string" && f.reason.length <= 40)) &&
            (f.options == null || (Array.isArray(f.options) && f.options.every((o) => typeof o === "string"))),
        );
      if (!ok) {
        state.badFillResults = (state.badFillResults || 0) + 1;
        return { status: 422, body: { detail: "Invalid fill results" } };
      }
      return { body: { status: state.applyRun.status } };
    },
    "POST /v1/apply/runs/:id/stop": () => {
      state.applyRun = { run_id: null };
      return { body: { status: "stopped" } };
    },
    // ---- Bugs & ideas (spec 032) ----
    "POST /v1/admin/bugs": (b) => {
      if (!state.isOwner) return { status: 403, body: { detail: "Admin role required" } };
      const report = { id: `bug-${state.bugs.length + 1}`, ...b };
      state.bugs.push(report);
      return { status: 201, body: { report, similar: [] } };
    },
    "POST /v1/admin/bugs/:id/shots": (_b, req) => {
      if (!state.isOwner) return { status: 403, body: { detail: "Admin role required" } };
      const id = req.url.split("/")[4];
      state.bugShots.push({ id, type: req.headers["content-type"], bytes: Number(req.headers["content-length"] || 0) });
      return { status: 201, body: { id: `shot-${state.bugShots.length}`, size: 1 } };
    },
    // Anyone's "Report a problem" (spec 044): kept with the rest, nothing sent back.
    "POST /v1/bugs/report": (b) => {
      state.bugs.push({ id: `bug-${state.bugs.length + 1}`, source: "user", ...b });
      return { status: 201, body: { sent: true } };
    },
    "POST /v1/recordings": (_b, req) => {
      if (req.headers["content-type"] !== "application/gzip") return { status: 415, body: { detail: "Send the page gzip-compressed." } };
      if (state.recordingRefusal) return state.recordingRefusal;
      state.recordings.push({ bytes: req.rawBody.length, body: JSON.parse(gunzipSync(req.rawBody).toString("utf8")) });
      return { status: 201, body: { id: `rec-${state.recordings.length}` } };
    },
    "POST /v1/bugs/caught": (b) => {
      state.caught.push(b);
      return { status: 202, body: { kept: true } };
    },
    // ---- Job bots' work orders (spec 046 C), as the server answers them ----
    // (A taken search is handed out again at once here — the worst case for
    // Job Catcher; the real server waits a few minutes first.)
    "GET /v1/bots/work/:id": (_b, req) => {
      const id = decodeURIComponent((req.url || "").split("/")[4] || "");
      const runId = state.botOrders.find((o) => o.id === id)?.run_id;
      const runGoing = !state.botOrders.some((o) => o.run_id === runId && o.status === "stopped");
      return { body: { going: !!botOrder(req), run_going: runGoing } };
    },
    "GET /v1/bots/work": () => {
      const order = state.botOrders.find((o) => o.status === "queued" || o.status === "working");
      if (order) order.status = "working";
      // A run goes on while any of its searches is open (050: sent with every answer).
      const runs = [...new Set(state.botOrders.filter((o) => ["queued", "working", "waiting"].includes(o.status)).map((o) => o.run_id))];
      const status = { runs, sites: { ...state.botHealth }, skipped: state.botSkipped.filter((k) => runs.includes(k.run_id)) };
      if (!order) return { body: { order: null, ...status } };
      const { status: _s, ...out } = order;
      return { body: { order: { ...out, read: ["rows", "postings"], status: "working" }, ...status } };
    },
    "POST /v1/bots/work/:id/rows": (b, req) => {
      const order = botOrder(req);
      if (!order) return { status: 409, body: { detail: "This search is over" } };
      const all = (b?.rows || []).map((_, i) => i);
      const open = state.botOpen ? state.botOpen(b, order) : all;
      return { body: { open, dropped: all.filter((i) => !open.includes(i)).map((i) => ({ i, reason: "too_senior", why: "Too senior" })) } };
    },
    "POST /v1/bots/work/:id/posting": (_b, req) =>
      botOrder(req) ? { body: { kept: true, score: 7, flags: [] } } : { status: 409, body: { detail: "This search is over" } },
    "POST /v1/bots/work/:id/problem": (b, req) => {
      const order = botOrder(req);
      if (!order) return { status: 409, body: { detail: "This search is over" } };
      if (b?.kind === "check") {
        state.botHealth[order.site] = "needs_you";
        for (const o of state.botOrders) if (o.run_id === order.run_id && o.site === order.site && ["queued", "working"].includes(o.status)) o.status = "waiting";
      } else order.status = "done";
      return { body: { site: order.site, status: b?.kind, message: "" } };
    },
    "POST /v1/bots/work/:id/done": (_b, req) => {
      const order = botOrder(req);
      if (!order) return { status: 409, body: { detail: "This search is over" } };
      order.status = "done";
      return { body: { done: true, run_finished: !state.botOrders.some((o) => o.status !== "done") } };
    },
    "POST /v1/bots/runs/:id/stop": (_b, req) => {
      const runId = req.url.split("/")[4];
      const sites = new Set();
      for (const o of state.botOrders)
        if (o.run_id === runId && o.status !== "done") {
          o.status = "stopped";
          sites.add(o.site);
        }
      for (const site of sites) if (state.botHealth[site] === "needs_you") state.botHealth[site] = "ok";
      return { body: { id: runId, status: "stopped" } };
    },
    "POST /v1/bots/health/:site/continue": (_b, req) => {
      const site = req.url.split("/")[4];
      for (const o of state.botOrders) if (o.site === site && o.status === "waiting") o.status = "queued";
      state.botHealth[site] = "ok";
      state.botSkipped = state.botSkipped.filter((k) => k.site !== site);
      return { body: { site, status: "ok" } };
    },
  };
  // The order a work-order report is about, while it can still be reported on.
  function botOrder(req) {
    const id = decodeURIComponent((req.url || "").split("/")[4] || "");
    const order = state.botOrders.find((o) => o.id === id);
    return order && ["queued", "working"].includes(order.status) ? order : null;
  }

  /** The match index's ETag: its own content (a test that changes the index moves it). */
  /** 085-D (`keepSaves`): a field's answer, kept as the server keeps a typed one (confirmed, everywhere). */
  function keepField(key, value) {
    if (!key || value == null) return;
    state.fields = { ...state.fields, [key]: { value, value_text: String(value), source: "form", confirmed: true, scope: "everywhere", company_key: null } };
    state.bundleVersion++;
  }

  /** 085-D (`keepSaves`): new questions become custom fields, their wordings linked as the user's own. */
  function keepForms(items) {
    items.forEach((it, n) => {
      // The server cleans the wording the same way (083's cleaner, kept equal by its vectors).
      const cleaned = cleanQuestion(String(it?.wording || ""));
      if (!cleaned || it.value == null) return;
      const key = `custom.e2e${n}`;
      keepField(key, it.value);
      const fields = { ...state.matchIndex.fields, [key]: { type: "text", reuse: "everywhere", sensitive: false, label: String(it.wording || key).slice(0, 120), legacy_key: null, legacy_not_key: null, legacy_keys: [] } };
      state.matchIndex = { ...state.matchIndex, fields, wordings: { ...state.matchIndex.wordings, [cleaned]: [key, "user_wording"] } };
    });
  }

  function indexEtag() {
    return `"${createHash("sha256").update(JSON.stringify(state.matchIndex)).digest("hex").slice(0, 32)}"`;
  }

  /**
   * POST /v1/profile/resolve from the recording (084): each question's
   * recorded answer under its own id. With REAL_RESOLVE=update the ones the
   * recording lacks go to the server's rules once and are kept.
   */
  async function resolveFromRecording(b) {
    const company = typeof b?.company === "string" ? b.company : null;
    const questions = Array.isArray(b?.questions) ? b.questions : [];
    const rec = readRecording();
    const keys = questions.map((q) => resolveKey(q, company));
    const missing = questions.filter((_, i) => !rec.answers[keys[i]]);
    if (missing.length && RECORD) {
      const out = await stubAsk({ ...b, questions: missing, ai: false });
      if (!Array.isArray(out?.matches)) throw new Error(`matcher stub: ${JSON.stringify(out)}`);
      const fresh = readRecording();
      out.matches.forEach((m, i) => {
        const q = missing[i];
        const { id: _id, ...match } = m;
        fresh.answers[resolveKey(q, company)] = { question: { text: q.text, kind: q.kind, options: q.options || [], attrs: q.attrs || {}, system: q.system || null }, company, match };
      });
      fresh.data_version = out.data_version;
      const answers = Object.fromEntries(Object.entries(fresh.answers).sort(([a], [b2]) => a.localeCompare(b2)));
      const note =
        "Spec 084 (T030): the server's rules (backend/tests/support/matcher_stub.py) on every question Job Catcher asked on test/real/*.html and test/fixtures/look-alikes-084.html, for the invented applicant e2e/support/applicant-084.json. Written by e2e/support/fake-api.js with REAL_RESOLVE=update; replayed in CI. Do not edit by hand.";
      writeFileSync(RESOLVE_084, JSON.stringify({ _note: note, data_version: fresh.data_version, answers }, null, 1) + "\n");
      return resolveFromRecording(b);
    }
    const matches = questions.map((q, i) => {
      const hit = rec.answers[keys[i]];
      if (!hit) {
        state.resolveMisses.push(q.text);
        return { id: q.id, field_key: null, layer: null, score: 0, decision: "fallback", transform: null, runner_up: null, ai: null, answer: null };
      }
      return { ...hit.match, id: q.id };
    });
    return { matches, ai: "off", data_version: rec.data_version || null };
  }

  const server = createServer(async (req, res) => {
    const path = (req.url || "/").split("?")[0];
    const body = await readBody(req);
    log.push({ method: req.method, path, body, at: Date.now() });
    let key = `${req.method} ${path}`;
    if (/^GET \/v1\/ai\/documents\/[^/]+\/pdf$/.test(key)) key = "GET /v1/ai/documents/:id/pdf";
    const apply = key.match(/^POST \/v1\/apply\/(requests|runs)\/[^/]+\/(claim|photo|result|event|live|step-report|fill-results|stop)$/);
    if (apply) key = `POST /v1/apply/${apply[1]}/:id/${apply[2]}`;
    if (/^POST \/v1\/admin\/bugs\/[^/]+\/shots$/.test(key)) key = "POST /v1/admin/bugs/:id/shots";
    const botWork = key.match(/^POST \/v1\/bots\/work\/[^/]+\/(rows|posting|problem|done)$/);
    if (botWork) key = `POST /v1/bots/work/:id/${botWork[1]}`;
    if (/^GET \/v1\/bots\/work\/[^/]+$/.test(key)) key = "GET /v1/bots/work/:id";
    if (/^POST \/v1\/bots\/runs\/[^/]+\/stop$/.test(key)) key = "POST /v1/bots/runs/:id/stop";
    if (/^POST \/v1\/bots\/health\/[^/]+\/continue$/.test(key)) key = "POST /v1/bots/health/:site/continue";
    if (/^DELETE \/v1\/autofill\/taught\/[^/]+$/.test(key)) key = "DELETE /v1/autofill/taught/:id";
    if (/^GET \/v1\/autofill\/resumes\/[^/]+\/file$/.test(key)) key = "GET /v1/autofill/resumes/:id/file";
    if (/^GET \/v1\/autofill\/resumes\/[^/]+\/details$/.test(key)) key = "GET /v1/autofill/resumes/:id/details";
    if (/^PUT \/v1\/saved-jobs\/[^/]+\/resume$/.test(key)) key = "PUT /v1/saved-jobs/:id/resume";
    if (/^PATCH \/v1\/saved-jobs\/[^/]+\/listing$/.test(key)) key = "PATCH /v1/saved-jobs/:id/listing";
    if (/^POST \/v1\/saved-jobs\/[^/]+\/cover-letter\/write$/.test(key)) key = "POST /v1/saved-jobs/:id/cover-letter/write";
    if (/^POST \/v1\/saved-jobs\/[^/]+\/resume\/document$/.test(key)) key = "POST /v1/saved-jobs/:id/resume/document";
    if (/^GET \/v1\/autofill\/cover-letters\/[^/]+$/.test(key)) key = "GET /v1/autofill/cover-letters/:id";
    if (/^POST \/v1\/autofill\/resumes\/[^/]+\/read$/.test(key)) key = "POST /v1/autofill/resumes/:id/read";
    if (/^DELETE \/v1\/users\/me\/custom-answers\/[^/]+$/.test(key) && !key.endsWith("/used")) key = "DELETE /v1/users/me/custom-answers/:key";
    if (/^PUT \/v1\/profile\/fields\/[^/]+$/.test(key)) key = "PUT /v1/profile/fields/:key";
    const o = overrides.get(path) ?? overrides.get(key);
    const wait = (typeof o === "object" && o?.delay) || delay;
    if (wait) await new Promise((r) => setTimeout(r, wait));
    let out;
    if (typeof o === "function") out = await o(body, req);
    else if (o && (o.status || o.body)) out = o;
    else if (routes[key]) out = await routes[key](body, req);
    else out = { status: 404, body: { detail: `fake api: no route for ${key}` } };
    if (out.raw) {
      res.writeHead(out.status || 200, out.headers || {});
      res.end(out.raw);
    } else if (out.status === 204) {
      res.writeHead(204);
      res.end();
    } else {
      json(res, out.status || 200, out.body ?? {});
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;

  return {
    url,
    state,
    /** Requests the extension made, optionally for one path. */
    calls: (path) => log.filter((c) => !path || c.path === path),
    clearCalls: () => log.splice(0),
    /** Replace one route's answer: {status, body, delay} or (body, req) => {status, body}. */
    override: (path, answer) => overrides.set(path, answer),
    reset: () => overrides.clear(),
    setDelay: (ms) => {
      delay = ms;
    },
    close: () => new Promise((r) => server.close(r)),
  };
}
