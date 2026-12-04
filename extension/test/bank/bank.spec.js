// @vitest-environment happy-dom
// The test bank (spec 044): real job pages and application steps the Tester
// Bot saved, every name in them replaced with an invented one, each with its
// right answers written down (answers/*.json, contracts/test-bank.md).
//
//   save pages: the real extractor (extractJob) reads the page; title,
//               company, link, place, remote (and the description's shape)
//               are scored right / wrong / empty.
//   fill pages: the real fill engine (sections, then scan → resolve → write) fills the step
//               with the invented applicant (profile-alex.json); each box is
//               scored right / wrong / empty by what the page then holds (the
//               engine's own reader), else what the engine says it put there.
//
// Prints a score table per site, and fails when a site's right count drops or
// its wrong count rises below/above baseline.json (which only moves up).
// UPDATE_BANK=1 rewrites baseline.json from this run (say so in the PR).
// BANK_DUMP=<page> prints every box of a fill page as the engine reads it.
import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { extractJob } from "../../src/extract/index.js";
import { profileValues } from "../../src/autofill/classify/profileKeys.js";
import { collectFields } from "../../src/autofill/scan.js";
import { resolve } from "../../src/autofill/resolve.js";
import { createSession } from "../../src/autofill/session.js";
import { fillSections } from "../../src/autofill/sections/index.js";
import { readField } from "../../src/autofill/widgets.js";

const here = dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(join(here, ...p), "utf8");
const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const answers = readdirSync(join(here, "answers"))
  .filter((f) => f.endsWith(".json"))
  .map((f) => ({ name: f.replace(/\.json$/, ""), ...JSON.parse(read("answers", f)) }));
const baseline = JSON.parse(read("baseline.json"));

const norm = (s) => String(s ?? "").toLowerCase().replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
const digits = (s) => String(s ?? "").replace(/\D/g, "");

/** A save page's document; an iCIMS-style page sits in a frame of its outer page. */
function saveDoc(a) {
  const doc = parse(read("pages", `${a.name}.html`));
  if (!a.frame) return doc;
  // The outer page: only its tab title and the frame (never read for the job).
  const outer = parse(`<title>Employment Services - Lakeview County Public Schools - MANAGER - 1 in Miri, Florida | Careers</title><iframe id="icims_content_iframe"></iframe>`);
  Object.defineProperty(outer.querySelector("iframe"), "contentDocument", { get: () => doc });
  return outer;
}

function scoreSave(a) {
  const job = extractJob(saveDoc(a), a.page_url || a.url);
  const rows = [];
  const add = (field, verdict, got, want) => rows.push({ field, verdict, got, want });
  for (const field of ["title", "company", "url"]) {
    if (a[field] == null) continue;
    const got = field === "url" ? String(job.url || "").replace(/\/$/, "") : job[field];
    const want = field === "url" ? a.url.replace(/\/$/, "") : a[field];
    add(field, !norm(got) ? "empty" : norm(got) === norm(want) ? "right" : "wrong", got, want);
  }
  if (a.location != null) {
    // location_exact: nothing more than the place (spec 052: never "<title's last words> Brennick, OR").
    const placeOk = a.location_exact ? norm(job.location) === norm(a.location) : norm(job.location).includes(norm(a.location));
    add("location", !norm(job.location) ? "empty" : placeOk ? "right" : "wrong", job.location, a.location);
  }
  if (a.is_remote != null) add("is_remote", job.is_remote === a.is_remote ? "right" : "wrong", job.is_remote, a.is_remote);
  // The description's shape: no escaped line breaks, no words run together across blocks.
  const desc = String(job.description || "");
  const flat = norm(desc);
  // …and nothing after its last sentence (a collapsed button's word or letter).
  const clean =
    !/\\n|\\t/.test(desc) &&
    (a.description_has || []).every((s) => flat.includes(norm(s))) &&
    (!a.description_ends || flat.endsWith(norm(a.description_ends)));
  add("description", clean ? "right" : "wrong", desc.slice(-80), a.description_ends || a.description_has || "clean");
  return rows;
}

// --- filling ---------------------------------------------------------------

const alex = JSON.parse(read("profile-alex.json"));
const POPUP = 'dialog[open], [aria-modal="true"], [role="dialog"]';
/** On screen for a person, judged by what the saved page's markup says. */
const visible = (el) => !el.closest("[hidden], [aria-hidden='true'], [style*='display:none'], [style*='visibility:hidden']") || !!el.closest(POPUP);

/**
 * The copy a fill uses. A page's answer key may add what the user remembered
 * elsewhere (`answers`) and the linked saved job's pay (`pay`, spec 052).
 */
function alexCopy(a = {}) {
  return {
    values: profileValues(alex.profile, alex.email, new Date("2026-11-30T12:00:00"), alex.history),
    answers: [...(alex.answers || []), ...(a.answers || [])],
    history: alex.history,
    years: alex.years_experience ?? null,
    pay: a.pay || null,
    // Where the linked saved job was found (spec 053): the bank's applicant
    // found these jobs on LinkedIn, unless a page's answer key says otherwise.
    foundOn: a.foundOn ?? "LinkedIn",
    resumeFile: null,
  };
}

const qnorm = (s) => norm(s).replace(/[*:?]+/g, "").replace(/\s+/g, " ").trim();
function findBox(fields, box) {
  const want = qnorm(box.label);
  const hits = (test) => fields.filter((f) => test(qnorm(f.question)));
  const found = [hits((q) => q === want), hits((q) => q.startsWith(want)), hits((q) => q.includes(want))].find((l) => l.length) || [];
  return found[box.nth || 0] || null;
}

const PLACEHOLDER = /^(select|choose|please|make a selection|not specified|--|—)/i;
/**
 * What a box holds after the fill: the page's own value, else what the engine
 * says it put there, else — for a drawn dropdown happy-dom can't open — what
 * the engine decides for it (resolve), so its choice is still scored.
 */
function shown(field, entries, copy) {
  let v = String(readField(field) ?? "").trim();
  if (field.kind === "select") {
    const o = field.el.selectedOptions?.[0];
    v = !field.el.value || !o || PLACEHOLDER.test(o.textContent.trim()) ? "" : o.textContent.trim();
  }
  if (PLACEHOLDER.test(v)) v = "";
  if (v) return v;
  const entry = String(entries.find((e) => e.id === field.id)?.value ?? "").trim();
  if (entry || !copy || field.kind !== "combobox") return entry;
  const decided = resolve(field, copy);
  return decided?.values?.length ? String(decided.values[0]) : "";
}

function verdict(got, expect) {
  if (expect === "leave" || expect === "needs_you") return got ? "wrong" : "right";
  if (!got) return "empty";
  const options = Array.isArray(expect) ? expect : [expect];
  const ok = options.some((e) => {
    const n = norm(e);
    if (norm(got) === n || norm(got).includes(n)) return true;
    return digits(e).length >= 7 && digits(got).endsWith(digits(e));
  });
  return ok ? "right" : "wrong";
}

async function scoreFill(a) {
  const doc = parse(read("pages", `${a.name}.html`));
  const dump = process.env.BANK_DUMP && (process.env.BANK_DUMP === "all" || a.name.startsWith(process.env.BANK_DUMP));
  const before = dump ? new Map(collectFields(doc, { visible }).map((f) => [f.id, shown(f, [], null)])) : null;
  const copy = alexCopy(a);
  const session = createSession({ doc, send: vi.fn(async () => ({})), visible });
  // The engine waits for drawn dropdowns to open and settle; nothing here ever
  // answers, so time is run forward instead of waited out.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame", "Date", "performance"] });
  try {
    let done = false;
    // As a press does (autofill.entry.js): the résumé sections, then the rest.
    (async () => {
      await fillSections(doc, copy, { session, auto: false, userEdited: () => false });
      await session.fillKnown(copy);
    })().finally(() => (done = true));
    // A fill still waiting after two minutes of page time is scored as it stands.
    for (let t = 0; !done && t < 480; t++) await vi.advanceTimersByTimeAsync(250);
  } finally {
    vi.useRealTimers();
  }
  const fields = collectFields(doc, { visible });
  const { entries, check = [] } = session.report();
  // A page's own wrong value the engine lists as "check this" (spec 044) is
  // flagged, not left as right: scored empty (the user's one press away).
  const flagged = new Set(check.map((c) => c.id));
  if (dump) {
    for (const f of fields) console.log(`[${a.name}] ${f.kind.padEnd(8)} ${JSON.stringify(f.question)} = ${JSON.stringify(shown(f, entries, copy))}${before.get(f.id) ? `  (before: ${JSON.stringify(before.get(f.id))})` : ""}`);
  }
  return a.boxes.map((box) => {
    const field = findBox(fields, box);
    if (!field) return { field: box.label, verdict: "empty", got: "(no box found)", want: box.expect };
    const got = shown(field, entries, copy);
    const v = verdict(got, box.expect);
    if (v === "wrong" && flagged.has(field.id)) return { field: box.label, verdict: "empty", got: `${got} (flagged: check this)`, want: box.expect };
    return { field: box.label, verdict: v, got, want: box.expect };
  });
}

// --- the table ---------------------------------------------------------------

function tally(results) {
  const sites = {};
  for (const { a, rows } of results) {
    const s = (sites[a.site] ||= { pages: 0, right: 0, wrong: 0, empty: 0 });
    s.pages++;
    for (const r of rows) s[r.verdict]++;
  }
  return sites;
}

function table(kind, sites) {
  const lines = [`${kind.padEnd(16)} pages  right  wrong  empty  score`];
  let all = { pages: 0, right: 0, wrong: 0, empty: 0 };
  for (const [site, s] of Object.entries(sites).sort()) {
    const total = s.right + s.wrong + s.empty;
    lines.push(`${site.padEnd(16)} ${String(s.pages).padStart(5)} ${String(s.right).padStart(6)} ${String(s.wrong).padStart(6)} ${String(s.empty).padStart(6)}  ${String(Math.round((100 * s.right) / (total || 1))).padStart(4)}%`);
    for (const k of Object.keys(all)) all[k] += s[k];
  }
  const total = all.right + all.wrong + all.empty;
  lines.push(`${"all".padEnd(16)} ${String(all.pages).padStart(5)} ${String(all.right).padStart(6)} ${String(all.wrong).padStart(6)} ${String(all.empty).padStart(6)}  ${String(Math.round((100 * all.right) / (total || 1))).padStart(4)}%`);
  return lines.join("\n");
}

function misses(results) {
  return results
    .flatMap(({ a, rows }) => rows.filter((r) => r.verdict !== "right").map((r) => `  ${a.name} · ${r.field}: ${r.verdict} — got ${JSON.stringify(r.got)}, want ${JSON.stringify(r.want)}`))
    .join("\n");
}

describe("test bank (spec 044)", () => {
  it("scores every saved page and application step, never below the baseline", async () => {
    const saves = answers.filter((a) => a.kind === "save").map((a) => ({ a, rows: scoreSave(a) }));
    const fills = [];
    for (const a of answers.filter((x) => x.kind === "fill")) fills.push({ a, rows: await scoreFill(a) });
    const scores = { save: tally(saves), fill: tally(fills) };
    console.log(`\n${table("SAVING", scores.save)}\n\n${table("FILLING", scores.fill)}\n`);
    if (process.env.BANK_MISSES) console.log(`Misses:\n${misses(saves)}\n${misses(fills)}`);
    if (process.env.UPDATE_BANK) {
      const out = {};
      for (const kind of ["save", "fill"]) {
        out[kind] = Object.fromEntries(Object.entries(scores[kind]).sort().map(([site, s]) => [site, { right: s.right, wrong: s.wrong }]));
      }
      writeFileSync(join(here, "baseline.json"), JSON.stringify(out, null, 2) + "\n");
      return;
    }
    const drops = [];
    for (const kind of ["save", "fill"]) {
      for (const [site, base] of Object.entries(baseline[kind] || {})) {
        const now = scores[kind][site] || { right: 0, wrong: 0 };
        if (now.right < base.right) drops.push(`${kind} ${site}: right ${now.right} < ${base.right}`);
        if (now.wrong > base.wrong) drops.push(`${kind} ${site}: wrong ${now.wrong} > ${base.wrong}`);
      }
    }
    expect(drops, `Scores dropped below baseline.json:\n${misses(saves)}\n${misses(fills)}`).toEqual([]);
  }, 120_000);

  it("holds no page without its answers, and no answers without a page", () => {
    const pages = readdirSync(join(here, "pages")).map((f) => f.replace(/\.html$/, "")).sort();
    expect(pages).toEqual(answers.map((a) => a.name).sort());
  });
});
