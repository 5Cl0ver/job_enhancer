// @vitest-environment happy-dom
// 079 C — fill and panel leftovers, from Grok's real-person test of Job
// Catcher 0.78.0 (Dec 2026). Each bug is shown first on the tester's REAL
// saved pages: the private recordings in test/real-private/ are read when
// present (never in CI). Invented applicant only.
import { describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSession } from "../src/autofill/session.js";

const here = dirname(fileURLToPath(import.meta.url));
const PRIVATE = join(here, "real-private");
const recording = (prefix) => {
  if (!existsSync(PRIVATE)) return null;
  const f = readdirSync(PRIVATE).find((n) => n.startsWith(prefix) && n.endsWith(".json"));
  return f ? JSON.parse(readFileSync(join(PRIVATE, f), "utf8")) : null;
};
const parse = (html) => new DOMParser().parseFromString(html, "text/html");
/** The frame of a recording that holds `marker` (iCIMS fills inside its own frame). */
const frameDoc = (rec, marker) => parse(rec.frames.find((f) => f.html.includes(marker)).html);
const seen = (el) => !el.closest("[hidden], [data-jec-hidden]");
const session = (doc, edited = new Set()) => createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: seen, userEdited: (el) => edited.has(el) });

// ---- C1. The résumé's email never wins over the profile's ---------------------

describe("079 C1: after the site read the résumé, Fill puts the profile's email back", () => {
  const PROFILE_EMAIL = "wren@example.com";
  const RESUME_EMAIL = "wren.resume@example.org";
  const copy = () => ({
    values: { first_name: ["Wren"], last_name: ["Calloway"], email: [PROFILE_EMAIL] },
    answers: [],
    resumeText: `Wren Calloway\n${RESUME_EMAIL} | 503-555-0142\nIT Support`,
  });
  // The page as the tester found it after iCIMS read the résumé and reloaded
  // (?resumeSubmitted=1): Email AND Login hold the résumé's address.
  const afterReading = (doc) => {
    doc.getElementById("PersonProfileFields.Email").value = RESUME_EMAIL;
    doc.getElementById("PersonProfileFields.Login").value = RESUME_EMAIL;
    return doc;
  };

  for (const [name, prefix] of [
    ["Canon", "1212-205827"],
    ["Peraton", "1212-210352"],
  ]) {
    it(`${name}'s real step 1: Email and Login get the profile's email on a press`, { timeout: 60_000 }, async () => {
      const rec = recording(prefix);
      if (!rec) return; // private recording not here (CI)
      const doc = afterReading(frameDoc(rec, "PersonProfileFields.Login"));
      const s = session(doc);
      await s.fillKnown(copy());
      expect(doc.getElementById("PersonProfileFields.Email").value).toBe(PROFILE_EMAIL);
      expect(doc.getElementById("PersonProfileFields.Login").value).toBe(PROFILE_EMAIL);
      // Filled (with Undo), never "check this".
      expect(s.report().check.find((c) => c.label === "Email")).toBeUndefined();
    });
  }

  const PAGE = `<form>
    <label for="em">Email</label><input type="email" id="em" autocomplete="email">
    <label for="lg">Login</label><input type="text" id="lg" autocomplete="username"></form>`;

  it("a step filled by itself does the same", async () => {
    const doc = parse(PAGE);
    doc.getElementById("em").value = RESUME_EMAIL;
    await session(doc).fillKnown(copy(), { auto: true });
    expect(doc.getElementById("em").value).toBe(PROFILE_EMAIL);
  });

  it("an address that isn't the résumé's (an old one) is still 'check this', never written over", async () => {
    const doc = parse(PAGE);
    doc.getElementById("em").value = "old.wren@example.net";
    const s = session(doc);
    await s.fillKnown(copy());
    expect(doc.getElementById("em").value).toBe("old.wren@example.net");
    expect(s.report().check.map((c) => c.label)).toContain("Email");
  });

  it("the site's own saved login (not the résumé's address) is never written over", async () => {
    const doc = parse(PAGE);
    doc.getElementById("em").value = RESUME_EMAIL;
    doc.getElementById("lg").value = "wren-site-login";
    await session(doc).fillKnown(copy());
    expect(doc.getElementById("em").value).toBe(PROFILE_EMAIL);
    expect(doc.getElementById("lg").value).toBe("wren-site-login");
  });

  it("a box the user typed the résumé's address in is theirs", async () => {
    const doc = parse(PAGE);
    const em = doc.getElementById("em");
    em.value = RESUME_EMAIL;
    await session(doc, new Set([em])).fillKnown(copy());
    expect(em.value).toBe(RESUME_EMAIL);
  });

  it("Undo puts the page's address back", async () => {
    const doc = parse(PAGE);
    doc.getElementById("em").value = RESUME_EMAIL;
    const s = session(doc);
    await s.fillKnown(copy());
    const entry = s.report().entries.find((e) => e.label === "Email");
    expect(entry).toBeTruthy();
    await s.undo(entry.id);
    expect(doc.getElementById("em").value).toBe(RESUME_EMAIL);
  });
});

// ---- C2. A required follow-up the page switches on after an answer ----------

describe("079 C2: Peraton's 'Please specify' (on after 'Job Board') is listed, never left unsaid", () => {
  // iCIMS, as it acts live: "Job Board" switches the follow-up list on and
  // loads its choices (the tester's error page shows them, cut to a few).
  const icimsFollowUp = (doc) => {
    const hear = doc.getElementById("rcf3048");
    hear.addEventListener("change", () => {
      const more = doc.getElementById("rcf3049");
      if (hear.value !== "Job Board") return;
      setTimeout(() => {
        more.disabled = false;
        more.innerHTML = `<option value="" selected></option><option value="Circa">Circa</option><option value="ClearanceJobs">ClearanceJobs</option><option value="Indeed">Indeed</option>`;
      }, 50);
    });
    return doc;
  };
  const copy = () => ({ values: { first_name: ["Wren"], last_name: ["Calloway"], email: ["wren@example.com"] }, answers: [] });

  it("the real page: 'Please specify' is required and switched off until a source is chosen", () => {
    const rec = recording("1212-210352");
    if (!rec) return;
    const more = frameDoc(rec, "rcf3049").getElementById("rcf3049");
    expect(more.disabled).toBe(true);
    expect(more.getAttribute("aria-required")).toBe("true");
  });

  it("answered on its card: the follow-up shows in the panel as required", { timeout: 60_000 }, async () => {
    const rec = recording("1212-210352");
    if (!rec) return;
    const doc = icimsFollowUp(frameDoc(rec, "rcf3049"));
    const s = session(doc);
    await s.fillKnown(copy());
    const hear = s.scan().find((f) => f.el.id === "rcf3048");
    expect((await s.fix(hear.id, "Job Board", { remember: false })).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 120));
    const r = s.report();
    const listed = [...r.need_you, ...r.check].find((x) => /Please specify$/.test(x.label));
    expect(listed).toBeTruthy();
    expect(listed.required).toBe(true);
  });

  it("a step drawn in place (Workday's next step) never lists its boxes before its own fill", async () => {
    const doc = parse(`<div id="step"><label for="a">City</label><input id="a" aria-required="true"><label for="b">Zip</label><input id="b" aria-required="true"></div>`);
    const s = session(doc);
    await s.fillKnown(copy());
    doc.body.innerHTML = `<div id="step2"><label for="c">Degree</label><input id="c" aria-required="true"></div>`;
    s.scan();
    expect(s.report().check.find((c) => c.label === "Degree")).toBeUndefined();
  });
});
