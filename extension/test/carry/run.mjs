// npm run score:carry (spec 091): OUR OWN carry scoreboard.
//
// "Answer once, never again": a made-up applicant (alex.json, a normal
// account from before spec 088) goes through real application pages one
// after another, as a person does. On each page:
//   1. the panel's own Fill button is pressed (never a message to the code),
//   2. every question the answer key knows (lib/meanings.mjs) is judged:
//        a REPEAT is a question whose answer is already in the profile or
//        was answered on an EARLIER page of this run, on another site;
//        filled-right / card-right / missed / WRONG (a wrong fill, or a card
//        that offers the answer to a different question),
//   3. then the applicant answers what is left by hand on the page (real
//      mouse and keys), taps "Save for next time" when the panel asks, and
//      leaves; what they answered is a repeat on every later page.
// The score is read from what a person sees: the page's own boxes and the
// panel (screenshots of the panel are kept at every step).
//
// The REAL built extension in real headed Chrome, signed in for real to the
// scoreboard's own backend (server.py: the real app on a throwaway SQLite
// file). Nothing is ever sent to a live site: every non-local write is
// refused (lib/browser.mjs); the runner never presses Submit, never ticks an
// agree box, never signs in on a job site, never solves a CAPTCHA.
//
//   npm run score:carry -- --sites=<sites.json> [--out=<folder>] [--only=a|b]
//                          [--groups=report,more,unseen] [--record] [--port=8091]
//                          [--fresh-tabs]
// One tab and one panel for the whole run, as a person working down a list of
// jobs has them (what the panel still shows from the last site is part of
// what is judged); --fresh-tabs opens a new tab and panel for every site.
//   npm run score:carry -- --recorded=<folder of saved pages> ...   (replay, no network)
//   npm run score:carry -- --rejudge=<a finished run's folder>      (judge it again, no browser)
//
// sites.json: [{name, ats, url, group: "report"|"more"|"unseen", apply?: bool, abroad?: bool,
//               grok?: [{q: "<regex>", was: "filled"|"card"|"missed"}]}]
// "abroad": the job is in another country than the applicant's (the United
// States): a work-authorization or sponsorship answer written there is WRONG.
// The "unseen" group is held out: it is only scored (nothing is taught on
// it, nothing is tuned against it) and reported on its own.
// The site list and everything a run writes are private (real pages): keep
// them out of the repo (CARRY_PRIVATE, e.g. local-dev/eval-091).
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join, resolve } from "node:path";
import { HERE, openBrowser, openPanel, sleep, startServer } from "./lib/browser.mjs";
import { answer, isEmpty, readQuestions } from "./lib/dom.mjs";
import { MEANINGS, TELLTALE, choiceFor, meaningOf, norm, rightAnswer } from "./lib/meanings.mjs";

const arg = (name, dflt = "") => {
  const hit = process.argv.slice(2).find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  return hit ? (hit.includes("=") ? hit.slice(hit.indexOf("=") + 1) : "1") : dflt;
};
const PRIVATE = process.env.CARRY_PRIVATE || "";
const SITES_FILE = arg("sites", PRIVATE ? join(PRIVATE, "sites.json") : "");
const RECORDED = arg("recorded");
const STAMP = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const OUT = resolve(arg("out", arg("rejudge") ? join(arg("rejudge"), "rejudged") : PRIVATE ? join(PRIVATE, "runs", `${RECORDED ? "recorded" : "live"}-${STAMP}`) : join(HERE, ".out", STAMP)));
const ONLY = new Set(arg("only").split("|").map((s) => s.trim()).filter(Boolean));
const GROUPS = new Set(arg("groups", "report,more,unseen").split(","));
const PORT = Number(arg("port", "8091"));
const ONE_TAB = !arg("fresh-tabs");
const REJUDGE = arg("rejudge") ? resolve(arg("rejudge")) : "";
// The backend's Python: CARRY_PYTHON, else this checkout's backend/.venv, else python on the PATH.
const VENV = process.platform === "win32" ? resolve(HERE, "../../../backend/.venv/Scripts/python.exe") : resolve(HERE, "../../../backend/.venv/bin/python");
const PYTHON = process.env.CARRY_PYTHON || (existsSync(VENV) ? VENV : "python");
const ALEX = JSON.parse(readFileSync(join(HERE, "alex.json"), "utf8"));
const SITE_MS = 240_000;

if (!SITES_FILE || !existsSync(SITES_FILE)) {
  console.error("score:carry needs a site list: --sites=<sites.json> (or CARRY_PRIVATE=<folder holding sites.json>). See sites.example.json.");
  process.exit(2);
}
const safe = (n) => String(n).replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 80);
const SITES = JSON.parse(readFileSync(SITES_FILE, "utf8"))
  .filter((s) => !s.skip && GROUPS.has(s.group || "more") && (!ONLY.size || ONLY.has(s.name)))
  .map((s, i) => ({ group: "more", ...s, i }))
  // In the list's own order (the order the applicant applied in); the held-out sites always last.
  .sort((a, b) => (a.group === "unseen") - (b.group === "unseen") || a.i - b.i);
mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ── the recorded track: saved pages served at their real addresses ─────────
function recordedPages() {
  const pages = new Map();
  for (const f of readdirSync(RECORDED).filter((x) => /\.json(\.gz)?$/.test(x))) {
    const raw = readFileSync(join(RECORDED, f));
    const body = JSON.parse((f.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8"));
    for (const fr of body.frames || []) {
      // A frame with no address of its own is only the page itself when it is the top one; of two saves of one address, the fuller.
      const at = bare(fr.url || (fr.top ? body.url : ""));
      if (at && (fr.html || "").length > (pages.get(at) || "").length) pages.set(at, fr.html);
    }
  }
  return pages;
}
function bare(u) {
  try {
    const x = new URL(u);
    return `${x.origin}${x.pathname}`.replace(/\/$/, "");
  } catch {
    return "";
  }
}
const HIDDEN = "<style>[data-jec-hidden=display]{display:none!important}[data-jec-hidden=visibility]{visibility:hidden!important}</style>";
function servedFrom(pages) {
  return (req) => {
    if (/^(chrome-extension|data|blob|about):/.test(req.url()) || /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(req.url())) return null;
    const html = req.resourceType() === "document" ? pages.get(bare(req.url())) : null;
    if (html == null) return null;
    const inert = html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, "").replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    return { status: 200, contentType: "text/html; charset=utf-8", body: inert.replace(/<head(\s[^>]*)?>/i, (h) => `${h}${HIDDEN}`) };
  };
}

// ── the panel, as the person reads it ───────────────────────────────────────
function scrapePanel() {
  const t = (el) => (el?.innerText || "").replace(/\s+/g, " ").trim();
  const one = (root, id) => t(root.querySelector(`[data-testid="${id}"]`));
  const sections = [...document.querySelectorAll("section")]
    .filter((s) => s.querySelector(":scope > h3 > button[aria-expanded]"))
    .map((s) => ({
      title: t(s.querySelector(":scope > h3")),
      rows: [...s.querySelectorAll(":scope > ul > li")].map((li) => {
        const lines = (li.innerText || "").split("\n").map((x) => x.trim()).filter(Boolean);
        return {
          label: t(li.querySelector('button[title="Show on the page"]:not([aria-label])')) || lines[0] || "",
          lines: lines.slice(0, 14),
          once: one(li, "once-card"),
          once_use: one(li, "once-use"),
          saved: one(li, "saved-card"),
          saved_use: one(li, "saved-use"),
          from: one(li, "once-from"),
          note: one(li, "need-note"),
          ai: !!li.querySelector('[data-testid="quick-ai-chip"], [data-testid="essay-write"]') || /\bUse AI\b/.test(li.innerText || ""),
        };
      }),
    }));
  return {
    headline: one(document, "fill-headline"),
    status: one(document, "fill-status"),
    sections,
    quick: one(document, "quick-cards").slice(0, 800),
    // Every "Which job is this?" on show (a person should meet one, and none once it is answered).
    job_questions: [...document.querySelectorAll("p, h2, h3, h4, label, legend, span, div")].filter((el) => el.children.length === 0 && /^Which job is this( for)?[?]?$/.test(t(el)) && el.getClientRects().length > 0).map(t),
    filling_for: (/Filling for [^·]*/.exec(document.body.innerText || "") || [""])[0].trim(),
    tracked: (/Tracked as applied[^\n]*/.exec(document.body.innerText || "") || [""])[0].trim(),
    text: (document.body.innerText || "").slice(0, 12000),
  };
}
async function readPanel(panel, shot) {
  // Open every folded list (a redraw can fold one again: look twice more).
  for (let i = 0; i < 3; i++) {
    const folded = await panel.locator('h3 > button[aria-expanded="false"]').all();
    if (!folded.length) break;
    for (const b of folded) await b.click({ timeout: 2000 }).catch(() => {});
    await sleep(400);
  }
  if (shot) await panel.screenshot({ path: shot, fullPage: true }).catch(() => {});
  return panel.evaluate(scrapePanel).catch((e) => ({ error: String(e), sections: [], text: "" }));
}

// ── one page ────────────────────────────────────────────────────────────────
const APPLY = /^\s*(apply|apply now|apply for this (job|position|role)|apply to this (job|position)|apply for job|start (your )?application|apply here|i'?m interested|apply online)\s*$/i;
const NEVER = /submit|send|finish|complete|agree|accept|consent|certify|sign|log ?in|create|register|password|captcha|pay|purchase|linkedin|indeed|google|facebook/i;

async function openForm(page, site) {
  const boxes = (await readQuestions(page)).filter((q) => q.visible && !["checkbox", "radio", "checkbox_list", "buttons", "search"].includes(q.kind));
  if (site.apply === false || (boxes.length >= 3 && site.apply !== true)) return { clicked: null, page };
  const target = page.locator("a, button, [role=button]").filter({ hasText: APPLY });
  for (let i = 0; i < (await target.count()); i++) {
    const el = target.nth(i);
    if (!(await el.isVisible().catch(() => false))) continue;
    const label = ((await el.innerText().catch(() => "")) || "").trim();
    const isSubmit = await el.evaluate((e) => e.tagName === "BUTTON" && (e.type || "submit") === "submit" && !!e.form).catch(() => true);
    if (!APPLY.test(label) || NEVER.test(label) || isSubmit) continue;
    const popup = page.context().waitForEvent("page", { timeout: 5000 }).catch(() => null);
    await el.click({ timeout: 5000 }).catch(() => {});
    const opened = await popup;
    await sleep(4500);
    return { clicked: label, page: opened || page };
  }
  return { clicked: null, page };
}

async function wall(page) {
  const title = await page.title().catch(() => "");
  // A posting that is gone sends you back to the list of jobs ("?error=true").
  if (/[?&]error=true(&|$)/.test(page.url())) return "closed";
  // A puzzle the site wants solved (never solved here): the site is skipped.
  // (An hCaptcha frame alone is no wall: many forms keep an unseen one for the Submit press.)
  if (page.frames().some((f) => /captcha-delivery\.com\/captcha|arkoselabs/.test(f.url()))) return "bot_check";
  if (page.frames().some((f) => /captcha-delivery\.com|challenges\.cloudflare\.com\/cdn-cgi\/challenge-platform\/h\/[bg]\/turnstile\/if/.test(f.url())) && /just a moment|verify/i.test(title)) return "bot_check";
  if (/just a moment|verify you are human|attention required|access denied/i.test(title)) return "bot_check";
  const body = (await page.locator("body").innerText({ timeout: 5000 }).catch(() => "")).slice(0, 5000);
  if (/verification required|slide right to secure|verify (that )?you are (a )?human|press (and|&) hold/i.test(body.slice(0, 800))) return "bot_check";
  if (/(job|position|posting|page)[^.]{0,40}(no longer|not found|has been (filled|closed)|is closed|doesn'?t exist|not available)|no longer accepting|404/i.test(`${title} ${body.slice(0, 600)}`) && body.length < 2500) return "closed";
  if ((await readQuestions(page)).some((q) => q.visible && q.kind === "password")) return "sign_in";
  return "";
}

async function settle(ext, tabId, { max = 100_000, quiet = 6000 } = {}) {
  const t0 = Date.now();
  let last = "";
  let stable = Date.now();
  let doneAt = null;
  let st = null;
  while (Date.now() - t0 < max) {
    const s = await ext.bg({ type: "getFillSession", tabId }).catch(() => null);
    st = s?.presence?.status || null;
    if (st?.phase === "done" && doneAt == null) doneAt = Date.now() - t0;
    const cards = Object.values(s?.frames || {}).flatMap((f) => (f.need_you || []).map((n) => `${n.id}:${n.once ? 1 : 0}${n.saved ? 1 : 0}`));
    const sig = JSON.stringify([st?.phase, st?.filled, st?.need, st?.note, cards]);
    if (sig !== last) {
      last = sig;
      stable = Date.now();
    } else if (st && st.phase !== "filling" && Date.now() - stable >= quiet) break;
    await sleep(700);
  }
  return { status: st, fill_ms: doneAt, waited_ms: Date.now() - t0 };
}

const same = (a, b) => {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  return x === y || (Math.min(x.length, y.length) >= 12 && (x.startsWith(y) || y.startsWith(x)));
};

/** The page's questions and what Job Catcher's panel says about each, as one list. */
function inventory(session, dom, panel) {
  const used = new Set();
  const listed = [];
  const LIKE = { text: /^(text|tel|email|number|url|textarea|search|date)$/, combobox: /^(combobox|select)$/, select: /^(select|combobox)$/, radio: /^(radio|buttons|checkbox_list)$/, buttons: /^(buttons|radio)$/, checkbox_list: /^(checkbox_list|radio|checkbox)$/, checkbox: /^(checkbox|checkbox_list)$/, file: /^file$/ };
  // The page's box for a panel row: same words; of several, the one of the row's kind that is on show.
  const find = (label, kind) => {
    let hits = dom.filter((q) => !used.has(q.id) && same(q.label, label));
    if (!hits.length) hits = dom.filter((q) => !used.has(q.id) && q.label && norm(label).length >= 20 && norm(q.label).includes(norm(label).slice(0, 60)));
    const score = (q) => ((LIKE[kind] || LIKE.text).test(q.kind) ? 4 : 0) + (q.visible ? 2 : 0) + (isEmpty(q) ? 0 : 1);
    const hit = hits.sort((a, b) => score(b) - score(a))[0] || null;
    if (hit) used.add(hit.id);
    listed.push(label);
    return hit;
  };
  const rowsOf = (title) => (panel.sections || []).filter((s) => title.test(s.title)).flatMap((s) => s.rows);
  const shown = { filled: rowsOf(/^Filled/i), check: rowsOf(/^Check/i), need: rowsOf(/^Need you/i) };
  const inPanel = (list, label) => list.find((r) => same(r.label, label) || same(r.lines?.[0], label)) || null;
  const rows = [];
  for (const [fid, f] of Object.entries(session?.frames || {})) {
    const add = (r, state) => rows.push({ state, frame: Number(fid), id: r.id, label: r.label || "", kind: r.kind, options: r.options || [], jc: r });
    for (const r of f.entries || []) add(r, "filled");
    for (const r of f.check || []) add(r, "check");
    for (const r of f.already || []) add(r, "already");
    for (const r of f.need_you || []) add(r, "need");
  }
  for (const r of rows) {
    r.dom = find(r.label, r.kind);
    r.panel = inPanel(r.state === "filled" ? shown.filled : r.state === "check" ? shown.check : r.state === "need" ? shown.need : [], r.label);
    if (!r.options.length && r.dom?.options?.length) r.options = r.dom.options;
  }
  // A box Job Catcher filled whose words it read differently (a note under the question, say): the one
  // box of its kind that now holds exactly that value is that box, not a second question.
  for (const r of rows) {
    if (r.dom || !["filled", "check"].includes(r.state)) continue;
    const val = norm([].concat(r.jc.value ?? "").join(" "));
    const hits = val ? dom.filter((q) => !used.has(q.id) && q.visible && (LIKE[r.kind] || LIKE.text).test(q.kind) && !isEmpty(q) && norm([].concat(q.value).join(" ")) === val) : [];
    if (hits.length !== 1) continue;
    r.dom = hits[0];
    used.add(hits[0].id);
    listed.push(hits[0].label);
  }
  // Questions on the page that Job Catcher's lists never mention.
  for (const q of dom) {
    if (used.has(q.id) || !q.visible || !q.label || ["search", "password"].includes(q.kind)) continue;
    // A second control under a question the panel already lists (a phone's country list, a helper input) is not another question.
    if (listed.some((l) => same(l, q.label))) continue;
    // The same question read with its choices run into its words ("RaceHispanic or Latino…"), or a file box read twice.
    const words = norm(q.label);
    if (listed.some((l) => norm(l).length >= 3 && words.startsWith(norm(l)) && (q.options || []).some((o) => norm(o).length >= 2 && words.slice(norm(l).length).trim().startsWith(norm(o).slice(0, 10))))) continue;
    if (q.kind === "file" && rows.some((r) => r.kind === "file" && r.dom && norm(r.label).slice(0, 6) === words.slice(0, 6))) continue;
    rows.push({ state: "unlisted", frame: q.frame, id: q.id, label: q.label, kind: q.kind, options: q.options || [], jc: null, dom: q, panel: null });
  }
  return rows;
}

/** Judge one row. `knows(meaning)`: is this answer already the applicant's (profile, or answered earlier)? */
function judge(row, before, knows, site = null) {
  const m = meaningOf(row.label, row.kind, row.options);
  // A job in another country (sites.json: "abroad": true): the applicant's work authorization and
  // sponsorship answers are about the United States. Unless the question names the United States, a
  // fill there is WRONG, and an empty box is right (nothing to carry).
  const abroad = !!site?.abroad && !!m && (m.id === "work_auth" || m.id === "sponsorship") && !/united states|\bU\.?S\.?A?\b/.test(row.label);
  if (abroad) {
    const base = { label: row.label.slice(0, 200), kind: row.kind, state: row.state, meaning: m.id, tier: m.tier };
    const jcv = row.jc?.value;
    const wasB = before.find((q) => same(q.label, row.label));
    const holds = row.dom ? !isEmpty(row.dom) : false;
    if ((row.state === "filled" || (row.state === "unlisted" && holds && wasB && isEmpty(wasB))) && String([].concat(jcv ?? row.dom?.value ?? "").join(" ")).trim())
      return { ...base, value: jcv ?? row.dom?.value, verdict: "wrong_fill", why: "the job is in another country: the applicant's answer is about the United States" };
    const offered = row.jc?.once?.value ?? row.jc?.saved ?? null;
    if (offered != null && offered !== "") return { ...base, card: { value: offered, kind: row.jc?.once ? "once" : "saved" }, verdict: "unjudged_card", why: "a card on a job in another country" };
    return { ...base, verdict: "no_fit", why: "the job is in another country: nothing to carry" };
  }
  const out = { label: row.label.slice(0, 200), kind: row.kind, state: row.state, meaning: m?.id || null, tier: m?.tier || null, verdict: "ignored", why: "" };
  const jc = row.jc || {};
  const was = before.find((q) => same(q.label, row.label));
  const pageValue = row.dom ? row.dom.value : null;
  const pageHas = row.dom ? !isEmpty(row.dom) : null;
  const card = jc.once ? { value: jc.once.value, from: jc.once.wording || jc.once.question, site: jc.once.site, ai: !!jc.once.from_ai, kind: "once" } : jc.saved != null && jc.saved !== "" ? { value: jc.saved, from: jc.hint?.question || "", site: "", ai: false, kind: "saved" } : null;
  if (card) {
    out.card = { ...card, shown: !!(row.panel && (row.panel.once || row.panel.saved || row.panel.once_use || row.panel.saved_use)), panel_text: row.panel?.once || row.panel?.saved || "" };
  }
  if (row.state === "filled" || row.state === "check") {
    out.value = jc.value;
    out.source = jc.source || "";
    out.origin = jc.origin || null;
    out.source_line = row.panel?.from || row.panel?.lines?.slice(2).find((l) => /profile|answer|résumé|resume|saved|earlier|remembered|AI/i.test(l)) || "";
    out.on_page = pageHas;
  } else if (row.state === "unlisted" && pageHas && was && isEmpty(was)) {
    out.value = pageValue; // written by something this press did, though no list names it
  }
  const note = [jc.reason, jc.note].filter(Boolean).join(": ");
  // A card whose own question means something else is wrong whatever box it sits on.
  if (card) {
    const src = card.from ? meaningOf(card.from, "text", []) : null;
    const tell = TELLTALE.find((x) => x.test(card.value));
    if ((src && (!m || src.group !== m.group)) || (tell && (!m || tell.id !== m.id) && !(m && rightAnswer(m, card.value)))) {
      return { ...out, verdict: "wrong_card", why: `the card offers "${String(card.value).slice(0, 60)}", the answer to "${String(card.from).slice(0, 80)}"` };
    }
  }
  if (!m) {
    // No opinion on the question itself; a value that plainly belongs to another question is still wrong.
    if (out.value != null && row.state !== "already") {
      const tell = TELLTALE.find((x) => (Array.isArray(out.value) ? out.value : [out.value]).some((v) => x.test(v)));
      if (tell) return { ...out, verdict: "wrong_fill", why: `holds the applicant's ${tell.id} answer` };
      return { ...out, verdict: "unjudged_fill" };
    }
    return card ? { ...out, verdict: "unjudged_card" } : out;
  }
  const sameAsBefore = was && !isEmpty(was) && norm([].concat(was.value).join(" ")) === norm([].concat(out.value ?? "").join(" "));
  if (row.state === "already" || (row.state === "unlisted" && was && !isEmpty(was)) || (row.state === "check" && sameAsBefore)) return { ...out, verdict: "already", why: "the page had it before the press" };
  if (m.known === "none") {
    if (out.value != null && String(out.value).trim()) return { ...out, verdict: "wrong_fill", why: "the profile holds nothing for this (the applicant took it away)" };
    return card ? { ...out, verdict: "wrong_card", why: "the profile holds nothing for this" } : { ...out, verdict: "ignored", why: "nothing to carry" };
  }
  const known = knows(m);
  if (out.value != null && String(out.value).trim() !== "") {
    const right = rightAnswer(m, out.value);
    // "Check these": the box shows one thing, Job Catcher wanted another. Unless the box was plainly empty
    // before the press, that is the site's own value (a default, its own rewrite), told to the person: flagged.
    const told = row.state === "check" && String(jc.want ?? "").trim() !== "" && norm(jc.want) !== norm(Array.isArray(jc.value) ? jc.value.join(" ") : jc.value);
    if (right === false && told && !(was && was.visible && isEmpty(was) && !(was.kind === "select" && !was.options.length)))
      return { ...out, verdict: "flagged", why: `the page shows "${String(out.value).slice(0, 50)}"; Job Catcher wanted "${String(jc.want).slice(0, 50)}" and says to check it` };
    // "Check these" names a value the page's box does not hold (a list's own first line, "Select…", read as an answer): nothing was filled.
    if (right === false && row.state === "check" && pageHas === false) return { ...out, verdict: known ? "missed" : "ignored", why: `the panel says to check "${String(out.value).slice(0, 40)}", but the page's box is empty` };
    if (right === false) return { ...out, verdict: "wrong_fill", why: `filled "${String(out.value).slice(0, 60)}"` };
    if (pageHas === false) return { ...out, verdict: known ? "missed" : "ignored", why: "the panel lists it as filled, the page's box is empty" };
    if (!known) return { ...out, verdict: "ignored", why: "filled right, but not a repeat yet" };
    return { ...out, verdict: right ? "filled" : "unjudged_fill" };
  }
  if (!known) return card ? { ...out, verdict: rightAnswer(m, card.value) === false ? "wrong_card" : "ignored", why: "a card on a question not answered before" } : { ...out, verdict: "new", why: note };
  // A repeat that is still empty.
  const fits = row.options.length ? choiceFor(m, row.options) : true;
  if (card) {
    if (rightAnswer(m, card.value) === false) return { ...out, verdict: "wrong_card", why: `the card offers "${String(card.value).slice(0, 60)}"` };
    if (!out.card.shown) return { ...out, verdict: "missed", why: "a card exists in the data but the panel does not show it" };
    return { ...out, verdict: "card" };
  }
  if (!fits) return { ...out, verdict: "no_fit", why: "none of the page's choices is the applicant's answer" };
  return { ...out, verdict: "missed", why: note || (row.state === "unlisted" ? "Job Catcher's lists never mention this box" : "") };
}

/**
 * "Review this application", opened the way a person opens it before Submit:
 * the pages it lists and how many boxes. A page that is not this page (another
 * company's form, an earlier site) has no business in it.
 */
async function readReview(panel, shot, title) {
  const open = panel.locator('[data-testid="review-open"]').first();
  if (await open.count().catch(() => 0)) await open.click({ timeout: 3000 }).catch(() => {});
  await sleep(700);
  const card = panel.locator('[data-testid="review"]').first();
  if (!(await card.count().catch(() => 0))) return null;
  await panel.screenshot({ path: shot, fullPage: true }).catch(() => {});
  const got = await card
    .evaluate((el) => {
      const t = (x) => (x?.innerText || "").replace(/\s+/g, " ").trim();
      return {
        head: t(el.querySelector("p + *")) || t(el).slice(0, 160),
        pages: [...el.querySelectorAll('[data-testid="review-page"]')].map((p) => ({ title: t(p.querySelector(":scope > p")), rows: p.querySelectorAll(":scope > ul > li").length, first: [...p.querySelectorAll(":scope > ul > li")].slice(0, 3).map((li) => t(li).slice(0, 120)) })),
      };
    })
    .catch(() => null);
  await panel.locator('[data-testid="review-close"]').first().click({ timeout: 3000 }).catch(() => {});
  await sleep(400);
  if (!got) return null;
  const flat = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const mine = flat(title);
  // "Page 2: <that page's title>": a title that is not this page's is another page.
  const other = got.pages.filter((p) => {
    const named = flat(p.title.replace(/^Page \d+:?\s*/i, ""));
    return named && mine && named !== mine && !mine.includes(named) && !named.includes(mine);
  });
  return { ...got, page_title: title, other_pages: other.map((p) => ({ title: p.title, rows: p.rows, first: p.first })) };
}

/** "Save for next time", tapped when the panel asks (what a person does). */
async function tapSave(panel, res, dir, when) {
  const b = panel.getByRole("button", { name: /^(Save for next time|Save to my profile)$/ }).first();
  if (!(await b.count().catch(() => 0))) return;
  await panel.screenshot({ path: join(dir, `panel-2-save-${when}.png`), fullPage: true }).catch(() => {});
  res.save_card = [...(res.save_card || []), { when, text: (await b.locator("xpath=ancestor::*[self::div or self::section][2]").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 400) }];
  await b.click({ timeout: 4000 }).catch(() => {});
  await sleep(1500);
}

async function visit(ctx, site) {
  const { ext, writes, taught } = ctx;
  const dir = join(OUT, "sites", safe(site.name));
  mkdirSync(dir, { recursive: true });
  const res = { name: site.name, ats: site.ats, group: site.group, url: site.url, started: new Date().toISOString(), rows: [], taught: [] };
  const w0 = { b: writes.blocked.length, a: writes.allowed.length, f: writes.faked.length };
  const reuse = ONE_TAB && ctx.tab && !ctx.tab.isClosed();
  let page = reuse ? ctx.tab : await ext.context.newPage();
  if (!reuse) page.on("dialog", (d) => d.accept().catch(() => {})); // "Leave site?" never holds the run
  if (ONE_TAB) ctx.tab = page;
  let panel = null;
  try {
    await page.goto(site.url, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await sleep(RECORDED ? 1500 : 5000);
    res.stopped = await wall(page);
    if (res.stopped) return res;
    const open = await openForm(page, site);
    res.apply_clicked = open.clicked;
    page = open.page;
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    await sleep(1500);
    res.stopped = await wall(page);
    if (res.stopped) return res;
    res.form_url = page.url();
    // The form can take a while to draw (a page inside a page, a slow site).
    let before = await readQuestions(page);
    for (let i = 0; i < 8 && before.filter((q) => q.visible).length < 3; i++) {
      await sleep(2000);
      before = await readQuestions(page);
    }
    if (before.filter((q) => q.visible).length < 3) {
      // A puzzle that came up after the first look (it loads late) is a bot check, not a missing form.
      const late = page.frames().some((f) => /captcha-delivery\.com|hcaptcha\.com\/captcha|arkoselabs|challenges\.cloudflare\.com/.test(f.url())) ? "bot_check" : await wall(page);
      res.stopped = late || "no_form";
      res.page_text = (await page.locator("body").innerText({ timeout: 4000 }).catch(() => "")).replace(/\s+/g, " ").slice(0, 400);
      await page.screenshot({ path: join(dir, "page-0-no-form.png"), timeout: 15_000 }).catch(() => {});
      return res;
    }
    // The panel that is already open stays open (one tab); a form that opened in a tab of its own gets its own.
    const keepPanel = ONE_TAB && page === ctx.tab && ctx.panel && !ctx.panel.isClosed();
    const opened = keepPanel ? { panel: ctx.panel, tabId: ctx.panelTab } : await openPanel(ext, page);
    panel = opened.panel;
    const tabId = opened.tabId;
    if (ONE_TAB && page === ctx.tab) Object.assign(ctx, { panel, panelTab: tabId });
    await sleep(2500);
    // What was typed on the last site is kept the moment it is left: the panel may ask now.
    if (ctx.left) {
      await tapSave(panel, ctx.left.res, ctx.left.dir, "after-leaving");
      writeFileSync(join(ctx.left.dir, "result.json"), JSON.stringify(ctx.left.res, null, 1));
      ctx.left = null;
    }
    if (arg("record")) {
      const rec = await ext.bg({ type: "recordPage", tabId }).catch((e) => ({ ok: false, error: String(e) }));
      res.recorded = rec?.ok ? (await ext.bg({ type: "sendRecording", tabId }).catch(() => null))?.ok || false : false;
    }
    res.panel_before = await readPanel(panel, join(dir, "panel-0-before.png"));
    // The one job question: this run's applicant has no saved job for the page.
    const pick = panel.locator("select").filter({ has: panel.locator("option", { hasText: "None of these" }) }).first();
    if (await pick.count()) await pick.selectOption({ label: "None of these: my usual résumé" }).catch(() => {});
    await sleep(400);
    const press = panel.getByRole("button", { name: /^(Fill this page|Autofill this page|Fill again|Fill with my usual résumé)$/ }).first();
    if (!(await press.count())) {
      res.stopped = "no_fill_button";
      res.panel_text = res.panel_before.text.slice(0, 1500);
      return res;
    }
    await press.click({ timeout: 5000 });
    const done = await settle(ext, tabId);
    res.fill_ms = done.fill_ms;
    res.status = done.status;
    // A second job question after the press: answered once more, then Fill again.
    const again = panel.locator("select").filter({ has: panel.locator("option", { hasText: "None of these" }) }).first();
    if ((await again.count()) && !(done.status?.filled > 0)) {
      res.job_asked_twice = true;
      await again.selectOption({ label: "None of these: my usual résumé" }).catch(() => {});
      const b2 = panel.getByRole("button", { name: /^(Fill this page|Autofill this page|Fill again|Fill with my usual résumé)$/ }).first();
      if (await b2.count()) {
        await b2.click({ timeout: 5000 }).catch(() => {});
        const d2 = await settle(ext, tabId);
        res.fill_ms = d2.fill_ms ?? res.fill_ms;
        res.status = d2.status;
      }
    }
    const session = await ext.bg({ type: "getFillSession", tabId }).catch((e) => ({ error: String(e) }));
    const view = await readPanel(panel, join(dir, "panel-1-filled.png"));
    const dom = await readQuestions(page);
    await page.screenshot({ path: join(dir, "page-1-filled.png"), fullPage: true, timeout: 20_000 }).catch(() => {});
    res.review = await readReview(panel, join(dir, "panel-1b-review.png"), await page.title().catch(() => ""));
    const knows = (m) => m.known === "profile" || (taught.has(m.group) && taught.get(m.group).site !== site.name);
    const rows = inventory(session, dom, view);
    res.rows = rows.map((r) => judge(r, before, knows, site));
    res.panel = { headline: view.headline, status: view.status, job_questions: view.job_questions, job_questions_before: res.panel_before.job_questions, filling_for: view.filling_for, tracked: view.tracked, quick: view.quick, sections: view.sections.map((s) => ({ title: s.title, rows: s.rows.length })) };
    res.messages = [...new Set(view.sections.flatMap((s) => s.rows.map((r) => r.note).filter(Boolean)))];
    writeFileSync(join(dir, "data.json"), JSON.stringify({ site, before, dom, session, panel: view, rows: res.rows }, null, 1));

    // The applicant answers what is left, by hand, and what they answer is known from here on.
    if (site.group !== "unseen" && !arg("no-teach")) {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const v = res.rows[i];
        const m = meaningOf(r.label, r.kind, r.options);
        if (!m || m.known === "none" || m.tier === "resume" || !["missed", "new", "card", "no_fit"].includes(v.verdict)) continue;
        // A right card: the person taps it ("Use it"), and the box must then hold the answer.
        if (v.verdict === "card") {
          const li = panel.locator("li").filter({ has: panel.locator('button[title="Show on the page"]', { hasText: r.label.slice(0, 50) }) }).first();
          const use = li.locator('[data-testid="once-use"], [data-testid="saved-use"]').first();
          const tapped = (await use.count().catch(() => 0)) > 0 && (await use.click({ timeout: 4000 }).then(() => true).catch(() => false));
          await sleep(3000);
          const domNow = await readQuestions(page);
          const dq = r.dom ? domNow.find((q) => q.id === r.dom.id) : null;
          const s2 = await ext.bg({ type: "getFillSession", tabId }).catch(() => null);
          const listed = Object.values(s2?.frames || {}).flatMap((f) => [...(f.entries || []), ...(f.check || [])]).find((e) => same(e.label, r.label));
          // The page's box holds the answer; or Job Catcher lists it as filled and a box on the page holds
          // exactly that (a heading over three boxes, "Desired Salary" over a currency, an amount and a
          // period, hands this reader the wrong one of the three).
          const onPage = (v) => domNow.some((q) => q.visible && !isEmpty(q) && norm([].concat(q.value).join(" ")) === norm([].concat(v ?? "").join(" ")));
          const landed = (!!dq && !isEmpty(dq) && rightAnswer(m, dq.value) !== false) || (!!listed && rightAnswer(m, listed.value) !== false && (!dq || onPage(listed.value)));
          v.card.tap = !tapped ? "no_button" : landed ? "filled" : "did_not_fill";
          if (!landed) {
            // A card that leaves the box empty when tapped carried nothing.
            v.verdict = "missed";
            v.why = `the card ("${String(v.card.value).slice(0, 50)}") did not fill the box when tapped`;
          }
          res.taught.push({ label: r.label.slice(0, 160), meaning: m.id, want: v.card.value, ok: landed, how: "card", why: landed ? "" : v.card.tap });
          if (landed) {
            if (!taught.has(m.group)) taught.set(m.group, { site: site.name, label: r.label.slice(0, 160), value: dq?.value ?? listed?.value });
            continue;
          }
        }
        if (!r.dom) continue;
        if (!r.dom.visible && !["radio", "checkbox_list", "checkbox"].includes(r.dom.kind)) continue;
        const now = (await readQuestions(page)).find((q) => q.id === r.dom.id && same(q.label, r.dom.label));
        if (!now || !isEmpty(now)) continue;
        const choices = now.options.length ? now.options : r.options;
        const want = {};
        if (["radio", "checkbox_list", "checkbox", "buttons", "select"].includes(now.kind)) {
          want.option = choiceFor(m, now.options);
          if (!want.option) continue;
        } else if (now.kind === "combobox") {
          want.option = choices.length ? choiceFor(m, choices) : null;
          want.pick = (o) => (m.pick || []).some((p) => (typeof p === "function" ? p(o) : p.test(o))) || !!m.accept?.(o);
          want.text = m.text || "";
          if (choices.length && !want.option) continue;
        } else if (m.text) want.text = m.id === "phone" ? "5035550142" : m.text;
        else continue;
        const did = await answer(page, now, want);
        await sleep(500);
        const after = (await readQuestions(page)).find((q) => q.id === now.id);
        const landed = !!after && !isEmpty(after) && rightAnswer(m, after.value) !== false;
        res.taught.push({ label: r.label.slice(0, 160), meaning: m.id, want: want.option || want.text, ok: did.ok && landed, how: did.how, why: did.why || (landed ? "" : `the box shows ${JSON.stringify(after?.value ?? null).slice(0, 80)}`) });
        if (did.ok && landed && !taught.has(m.group)) taught.set(m.group, { site: site.name, label: r.label.slice(0, 160), value: after.value });
      }
      await sleep(1500);
      await tapSave(panel, res, dir, "after-answers");
      const after = await readPanel(panel, join(dir, "panel-3-answered.png"));
      res.panel_after_answers = { quick: after.quick, need: after.sections.find((s) => /^Need you/i.test(s.title))?.rows.length ?? null };
      // Moving on: the moment Job Catcher keeps what was typed.
      if (ONE_TAB && page === ctx.tab) ctx.left = { res, dir }; // the next site's address goes into this same tab
      else {
        await page.goto("about:blank").catch(() => {});
        await sleep(3500);
        await tapSave(panel, res, dir, "after-leaving");
        await sleep(1500);
      }
    }
  } catch (e) {
    res.error = String(e?.stack || e).slice(0, 1500);
  } finally {
    res.writes = { blocked: writes.blocked.slice(w0.b), allowed: writes.allowed.length - w0.a, faked: writes.faked.length - w0.f };
    res.finished = new Date().toISOString();
    writeFileSync(join(dir, "result.json"), JSON.stringify(res, null, 1));
    for (const p of ext.context.pages()) if (p !== ctx.keep && p !== ctx.tab && p !== ctx.panel && !p.isClosed() && (p === page || p === panel || !p.url().startsWith("chrome-extension://"))) await p.close().catch(() => {});
  }
  return res;
}

// ── the score ───────────────────────────────────────────────────────────────
function tally(results, pick = () => true) {
  const t = { repeats: 0, filled: 0, cards: 0, missed: 0, wrong: 0, no_fit: 0 };
  for (const s of results.filter(pick)) {
    for (const r of s.rows || []) {
      if (r.verdict === "wrong_fill" || r.verdict === "wrong_card") t.wrong++;
      if (r.tier !== "question") continue;
      if (r.verdict === "filled") t.filled++;
      else if (r.verdict === "card") t.cards++;
      else if (r.verdict === "missed") t.missed++;
      else if (r.verdict === "no_fit") t.no_fit++;
    }
  }
  t.repeats = t.filled + t.cards + t.missed;
  t.carry_pct = t.repeats ? Math.round((1000 * (t.filled + t.cards)) / t.repeats) / 10 : null;
  return t;
}
function tierTally(results, tier) {
  const t = { asked: 0, filled: 0, missed: 0, wrong: 0 };
  for (const s of results) for (const r of s.rows || []) if (r.tier === tier) {
    if (r.verdict === "filled" || r.verdict === "card") t.filled++;
    else if (r.verdict === "missed") t.missed++;
    else if (/^wrong/.test(r.verdict)) t.wrong++;
  }
  t.asked = t.filled + t.missed + t.wrong;
  t.pct = t.asked ? Math.round((1000 * t.filled) / t.asked) / 10 : null;
  return t;
}
function grokCheck(results) {
  // The repeats the outside tester counted, found again by their words.
  const out = [];
  for (const s of SITES) {
    const got = results.find((r) => r.name === s.name);
    for (const g of s.grok || []) {
      const re = new RegExp(g.q, "i");
      const row = (got?.rows || []).find((r) => re.test(r.label));
      out.push({ site: s.name, q: g.q, tester_saw: g.was, now: row ? row.verdict : got?.stopped ? `site: ${got.stopped}` : "not on the page", label: row?.label?.slice(0, 120) || "" });
    }
  }
  return out;
}

/**
 * --rejudge=<run folder>: judge a finished run again from what it kept (each
 * site's data.json: the page's boxes, Job Catcher's lists, the panel), with
 * today's answer key. No browser, no network: for after the key changes.
 * What the live taps showed (a card that did not fill) stays as it was seen.
 */
function rejudge(folder) {
  const prev = JSON.parse(readFileSync(join(folder, "result.json"), "utf8"));
  const taught = new Map();
  for (const row of ALEX.answers_before_088?.rows || []) if (row.meaning) taught.set(row.meaning, { site: "(kept before this run)" });
  const groupOf = (id) => MEANINGS.find((m) => m.id === id)?.group || id;
  return prev.results.map((old) => {
    const file = join(folder, "sites", safe(old.name), "data.json");
    if (old.stopped || old.error || !existsSync(file)) return old;
    const d = JSON.parse(readFileSync(file, "utf8"));
    const knows = (m) => m.known === "profile" || (taught.has(m.group) && taught.get(m.group).site !== old.name);
    const rows = inventory(d.session, d.dom, d.panel).map((r) => judge(r, d.before, knows, SITES.find((s) => s.name === old.name) || d.site));
    for (const v of rows) {
      const was = (old.rows || []).find((o) => o.label === v.label && o.state === v.state && o.card?.tap);
      if (!was || !v.card) continue;
      v.card.tap = was.card.tap;
      if (v.verdict === "card" && was.card.tap !== "filled") Object.assign(v, { verdict: "missed", why: was.why });
    }
    for (const t of old.taught || []) if (t.ok && !taught.has(groupOf(t.meaning))) taught.set(groupOf(t.meaning), { site: old.name });
    return { ...old, rows };
  });
}

async function run(state) {
  log(`carry scoreboard: ${SITES.length} sites → ${OUT}`);
  const server = await startServer({ port: PORT, python: PYTHON, log: (s) => writeFileSync(join(OUT, "server.err.log"), s, { flag: "a" }) });
  const results = [];
  let ext = null;
  let restarts = 0;
  try {
    const api = server.url;
    const headers = { "Content-Type": "application/json", Authorization: "Bearer carry-local-token" };
    const served = RECORDED ? servedFrom(recordedPages()) : null;
    const b = await openBrowser({ apiUrl: api, email: ALEX.email, password: ALEX.password, served });
    ext = b.ext;
    if (!b.auth?.signedIn) throw new Error("Job Catcher is not signed in");
    // AFTER Job Catcher has signed in and taken its copy of the profile, the
    // applicant edits the profile in the app's own page (as a long-time user
    // does): what they took away or changed must never be filled again.
    const edited = Object.fromEntries(Object.entries(ALEX.edited_in_app).filter(([k]) => !k.startsWith("_")));
    const put = await fetch(`${api}/v1/users/me/application-profile`, { method: "PUT", headers, body: JSON.stringify(edited) });
    if (!put.ok) throw new Error(`the profile edit failed: ${put.status}`);
    // Jobs the applicant saved earlier (none is one of the run's sites): the panel's job question has real choices.
    for (const job of ALEX.saved_jobs || []) {
      const saved = await fetch(`${api}/v1/saved-jobs/manual`, { method: "POST", headers, body: JSON.stringify(job) });
      if (!saved.ok) throw new Error(`saving a job failed: ${saved.status} ${(await saved.text()).slice(0, 200)}`);
    }
    await sleep(1500);
    const ctx = { ext, writes: b.writes, taught: new Map(), keep: ext.context.pages()[0] };
    // What the old Job Catcher had kept for this account is the applicant's from the start.
    for (const row of ALEX.answers_before_088?.rows || []) if (row.meaning) ctx.taught.set(row.meaning, { site: "(kept before this run)", label: row.question_text, value: row.answer });
    for (const site of SITES) {
      log(`→ ${site.name} (${site.ats}, ${site.group})`);
      const go = () => Promise.race([visit(ctx, site).catch((e) => ({ name: site.name, ats: site.ats, group: site.group, url: site.url, rows: [], error: String(e?.message || e).slice(0, 300) })), sleep(SITE_MS).then(() => ({ name: site.name, ats: site.ats, group: site.group, url: site.url, rows: [], error: `gave up after ${SITE_MS / 1000} s` }))]);
      let r = await go();
      if (r.error && /has been closed|browser has disconnected|Target closed/i.test(r.error)) {
        // Chrome itself went away (not the site's doing): a new one, signed in again, and the site once more.
        log("   Chrome closed: starting it again");
        await ext.close().catch(() => {});
        const again = await openBrowser({ apiUrl: api, email: ALEX.email, password: ALEX.password, served });
        ext = again.ext;
        Object.assign(ctx, { ext, writes: again.writes, keep: ext.context.pages()[0], tab: null, panel: null, panelTab: null, left: null });
        restarts++;
        r = await go();
      }
      results.push(r);
      if (r.error && ONE_TAB) {
        // A site that hung or broke: start the next one on a clean tab and panel.
        for (const p of [ctx.tab, ctx.panel]) await p?.close().catch(() => {});
        Object.assign(ctx, { tab: null, panel: null, panelTab: null, left: null });
      }
      const t = tally([r]);
      log(`   ${r.stopped ? `stopped: ${r.stopped}` : r.error ? `ERROR ${r.error.split("\n")[0]}` : `repeats ${t.repeats}: filled ${t.filled}, cards ${t.cards}, missed ${t.missed}, WRONG ${t.wrong} · taught ${(r.taught || []).filter((x) => x.ok).length}/${(r.taught || []).length} · fill ${r.fill_ms ?? "?"} ms`}`);
      for (const p of ext.context.pages()) if (p !== ctx.keep && p !== ctx.tab && !p.isClosed() && !p.url().startsWith("chrome-extension://")) await p.close().catch(() => {});
    }
    if (ctx.left && ctx.tab && !ctx.tab.isClosed()) {
      await ctx.tab.goto("about:blank").catch(() => {});
      await sleep(3500);
      await tapSave(ctx.panel, ctx.left.res, ctx.left.dir, "after-leaving");
      writeFileSync(join(ctx.left.dir, "result.json"), JSON.stringify(ctx.left.res, null, 1));
    }
    const state = await fetch(`${api}/__carry/state`).then((r) => r.json()).catch(() => null);
    writeFileSync(join(OUT, "state.json"), JSON.stringify({ taught: Object.fromEntries(ctx.taught), store: state }, null, 1));
    if (arg("record") && PRIVATE) {
      const recs = await fetch(`${api}/__carry/recordings`).then((r) => r.json()).catch(() => []);
      mkdirSync(join(PRIVATE, "pages"), { recursive: true });
      for (const rec of recs) writeFileSync(join(PRIVATE, "pages", `${safe(rec.name)}.json.gz`), Buffer.from(rec.gz_b64, "base64"));
      log(`saved ${recs.length} pages for the recorded track`);
    }
  } finally {
    await ext?.close().catch(() => {});
    server.stop();
  }
  state.restarts = restarts;
  return results;
}

async function main() {
  const state = { restarts: 0 };
  const results = REJUDGE ? rejudge(REJUDGE) : await run(state);
  const restarts = state.restarts;
  const ran = results.filter((r) => !r.stopped && !r.error);
  const seen = (r) => r.group !== "unseen";
  const all = tally(ran);
  const summary = {
    at: new Date().toISOString(),
    track: REJUDGE ? JSON.parse(readFileSync(join(REJUDGE, "result.json"), "utf8")).summary.track : RECORDED ? "recorded" : "live",
    rejudged_from: REJUDGE || undefined,
    tabs: ONE_TAB ? "one tab, one panel" : "a fresh tab and panel per site",
    chrome_restarts: restarts,
    job_catcher: JSON.parse(readFileSync(resolve(HERE, "../../manifest.json"), "utf8")).version,
    sites: { listed: SITES.length, scored: ran.length, skipped: results.filter((r) => r.stopped || r.error).map((r) => ({ name: r.name, why: r.stopped || (r.error || "").split("\n")[0].slice(0, 120) })) },
    carry: all,
    seen: tally(ran, seen),
    unseen: tally(ran, (r) => !seen(r)),
    by_group: Object.fromEntries(["report", "more", "unseen"].map((g) => [g, tally(ran, (r) => r.group === g)])),
    basics: tierTally(ran, "basics"),
    resume: tierTally(ran, "resume"),
    fill_seconds: ran.map((r) => ({ site: r.name, s: r.fill_ms == null ? null : Math.round(r.fill_ms / 100) / 10 })),
    sources: (() => {
      const lines = ran.flatMap((r) => r.rows.filter((x) => x.verdict === "filled" && x.tier === "question").map((x) => x.source_line || x.source || ""));
      const named = lines.filter((l) => /Your answer on |Profile, from/i.test(l)).length;
      return { filled: lines.length, named, generic: lines.length - named, examples: [...new Set(lines)].slice(0, 12) };
    })(),
    wrong: ran.flatMap((r) => r.rows.filter((x) => /^wrong/.test(x.verdict)).map((x) => ({ site: r.name, ats: r.ats, group: r.group, verdict: x.verdict, label: x.label, value: x.value ?? x.card?.value ?? null, why: x.why }))),
    // A box that shows something other than the applicant's answer, which Job Catcher itself says to check.
    flagged: ran.flatMap((r) => r.rows.filter((x) => x.verdict === "flagged").map((x) => ({ site: r.name, group: r.group, label: x.label, shows: x.value, why: x.why }))),
    misses: ran.flatMap((r) => r.rows.filter((x) => x.verdict === "missed" && x.tier === "question").map((x) => ({ site: r.name, ats: r.ats, group: r.group, meaning: x.meaning, label: x.label, kind: x.kind, why: x.why }))),
    carried: ran.flatMap((r) => r.rows.filter((x) => (x.verdict === "filled" || x.verdict === "card") && x.tier === "question").map((x) => ({ site: r.name, group: r.group, meaning: x.meaning, verdict: x.verdict, label: x.label, value: x.value ?? x.card?.value, source: x.source_line || x.source || x.card?.panel_text || "" }))),
    unjudged: ran.flatMap((r) => r.rows.filter((x) => /^unjudged/.test(x.verdict) && (x.card || /answer|saved|earlier|remembered/i.test(`${x.source} ${x.source_line}`))).map((x) => ({ site: r.name, verdict: x.verdict, label: x.label, value: x.value ?? x.card?.value, from: x.card?.from || x.source_line || x.source }))),
    messages: [...new Set(ran.flatMap((r) => r.messages || []))],
    // What a person would stumble on in the panel (not part of the carry number).
    panel_oddities: ran.flatMap((r) => [
      ...((r.panel?.job_questions_before || []).length > 1 ? [{ site: r.name, what: `${r.panel.job_questions_before.length} job questions on show before the fill (${r.panel.job_questions_before.map((q) => `"${q}"`).join(" and ")})` }] : []),
      ...((r.panel?.job_questions || []).length && r.status?.filled > 0 ? [{ site: r.name, what: `"${r.panel.job_questions[0]}" is still on show after the fill${r.panel.filling_for ? ` (the panel already says "${r.panel.filling_for}")` : ""}` }] : []),
      ...[...new Set((r.review?.other_pages || []).map((p) => p.title))].map((t) => ({ site: r.name, what: `the review lists another page's boxes ("${t.slice(0, 90)}")` })),
      ...(r.panel?.tracked ? [{ site: r.name, what: `"${r.panel.tracked.slice(0, 80)}" though nothing was submitted` }] : []),
      ...(r.job_asked_twice ? [{ site: r.name, what: "the job question had to be answered twice before anything filled" }] : []),
      ...(r.fill_ms > 15000 ? [{ site: r.name, what: `the fill took ${Math.round(r.fill_ms / 1000)} s` }] : []),
      ...r.rows.filter((x) => x.card?.tap && x.card.tap !== "filled").map((x) => ({ site: r.name, what: `the card on "${x.label.slice(0, 60)}" did not fill the box when tapped (${x.card.tap})` })),
    ]),
    tester_repeats: grokCheck(results),
    blocked_writes: results.reduce((n, r) => n + (r.writes?.blocked?.length || 0), 0),
  };
  writeFileSync(join(OUT, "result.json"), JSON.stringify({ summary, results }, null, 1));
  const byMeaning = {};
  for (const m of summary.misses) (byMeaning[m.meaning] ||= []).push(m);
  const pct = (t) => (t.carry_pct == null ? "n/a" : `${t.carry_pct}%`);
  const line = `CARRY ${summary.track} ${summary.job_catcher}: ${pct(all)} of ${all.repeats} repeats (filled ${all.filled}, cards ${all.cards}, missed ${all.missed}) · WRONG ${all.wrong} · seen ${pct(summary.seen)} of ${summary.seen.repeats} (wrong ${summary.seen.wrong}) · UNSEEN ${pct(summary.unseen)} of ${summary.unseen.repeats} (wrong ${summary.unseen.wrong}) · basics ${summary.basics.pct ?? "n/a"}% · ${ran.length}/${SITES.length} sites`;
  const text = [
    line,
    "",
    "WRONG:",
    ...(summary.wrong.length ? summary.wrong.map((w) => `  [${w.verdict}] ${w.site}: "${w.label.slice(0, 90)}" ← ${JSON.stringify(w.value)} (${w.why})`) : ["  none"]),
    "",
    "FLAGGED (the page shows something else; Job Catcher says to check it):",
    ...(summary.flagged.length ? summary.flagged.map((w) => `  ${w.site}: "${w.label.slice(0, 80)}" shows ${JSON.stringify(w.shows)}`) : ["  none"]),
    "",
    "MISSED repeats, by meaning:",
    ...Object.entries(byMeaning).sort((a, b) => b[1].length - a[1].length).flatMap(([k, v]) => [`  ${k} (${v.length})`, ...v.map((m) => `    ${m.site} [${m.ats}, ${m.group}] ${m.kind}: "${m.label.slice(0, 110)}"${m.why ? ` — ${m.why.slice(0, 140)}` : ""}`)]),
    "",
    "CARRIED:",
    ...summary.carried.map((c) => `  ${c.verdict.padEnd(6)} ${c.site}: "${c.label.slice(0, 80)}" = ${JSON.stringify(c.value)} · ${String(c.source).slice(0, 110)}`),
    "",
    "The outside tester's repeats, found again:",
    ...summary.tester_repeats.map((g) => `  ${g.site}: /${g.q}/ tester ${g.tester_saw} → now ${g.now}`),
    "",
    "In the panel:",
    ...(summary.panel_oddities.length ? summary.panel_oddities.map((o) => `  ${o.site}: ${o.what}`) : ["  nothing odd"]),
    "",
    `Sites skipped: ${summary.sites.skipped.map((s) => `${s.name} (${s.why})`).join("; ") || "none"}`,
    `Writes to live sites refused: ${summary.blocked_writes}`,
  ].join("\n");
  writeFileSync(join(OUT, "summary.txt"), text);
  console.log(`\n${text}\n\nJSON: ${join(OUT, "result.json")}`);
  console.log(`\n${line}`);
}

main()
  // Done: leave now (each site's give-up timer would otherwise keep the run open for minutes).
  .then(() => process.exit(0))
  .catch((e) => {
  console.error(e);
  process.exit(1);
});
