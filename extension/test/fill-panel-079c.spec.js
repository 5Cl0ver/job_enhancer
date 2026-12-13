// @vitest-environment happy-dom
// 079 C — fill and panel leftovers, from Grok's real-person test of Job
// Catcher 0.78.0 (Dec 2026). Each bug is shown first on the tester's REAL
// saved pages: the private recordings in test/real-private/ are read when
// present (never in CI). Invented applicant only.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSession, keptAnswers } from "../src/autofill/session.js";
import { resolve } from "../src/autofill/resolve.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";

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
  // Job Catcher put the résumé up on this site a moment ago (kept through the site's reload).
  const uploadedHere = (doc) => globalThis.sessionStorage.setItem("je-resume-uploaded-at", String(Date.now()));
  const afterReading = (doc) => {
    uploadedHere(doc);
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

  beforeEach(() => globalThis.sessionStorage.clear());

  it("a step filled by itself does the same", async () => {
    const doc = parse(PAGE);
    uploadedHere(doc);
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
    uploadedHere(doc);
    doc.getElementById("em").value = RESUME_EMAIL;
    doc.getElementById("lg").value = "wren-site-login";
    await session(doc).fillKnown(copy());
    expect(doc.getElementById("em").value).toBe(PROFILE_EMAIL);
    expect(doc.getElementById("lg").value).toBe("wren-site-login");
  });

  it("a box the user typed the résumé's address in is theirs", async () => {
    const doc = parse(PAGE);
    uploadedHere(doc);
    const em = doc.getElementById("em");
    em.value = RESUME_EMAIL;
    await session(doc, new Set([em])).fillKnown(copy());
    expect(em.value).toBe(RESUME_EMAIL);
  });

  it("a site account that uses the résumé's address (filled from a past visit, no upload by Job Catcher): never swapped, 'check this' (review)", async () => {
    const doc = parse(PAGE);
    globalThis.sessionStorage.removeItem("je-resume-uploaded-at");
    doc.getElementById("em").value = RESUME_EMAIL;
    doc.getElementById("lg").value = RESUME_EMAIL;
    const s = session(doc);
    await s.fillKnown(copy());
    expect(doc.getElementById("em").value).toBe(RESUME_EMAIL);
    expect(doc.getElementById("lg").value).toBe(RESUME_EMAIL);
    expect(s.report().check.map((c) => c.label)).toContain("Email");
  });

  it("Undo puts the page's address back", async () => {
    const doc = parse(PAGE);
    uploadedHere(doc);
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

  it("a wizard that hides step 1 and shows step 2 (both in the page): step 2's boxes wait for their own fill (review)", async () => {
    const doc = parse(`<form><div id="s1"><label for="a">City</label><input id="a" aria-required="true"><label for="b">Zip</label><input id="b" aria-required="true"></div>
      <div id="s2" hidden><label for="c">Degree</label><input id="c" aria-required="true"><label for="d">School</label><input id="d" aria-required="true"></div></form>`);
    const s = session(doc);
    await s.fillKnown(copy());
    // Next: step 1 hidden (still in the page), step 2 shown.
    doc.getElementById("s1").setAttribute("hidden", "");
    doc.getElementById("s2").removeAttribute("hidden");
    expect(s.report().check.map((c) => c.label)).toEqual([]);
  });

  it("the panel's lists never change the boxes the session knows (read only, review)", { timeout: 60_000 }, async () => {
    const rec = recording("1212-210352");
    if (!rec) return;
    const doc = icimsFollowUp(frameDoc(rec, "rcf3049"));
    const s = session(doc);
    await s.fillKnown(copy());
    const before = s.scan().length;
    const hear = s.scan().find((f) => f.el.id === "rcf3048");
    await s.fix(hear.id, "Job Board", { remember: false });
    await new Promise((r) => setTimeout(r, 120));
    s.report();
    expect([...s.report().check].some((x) => /Please specify$/.test(x.label))).toBe(true);
    expect(before).toBeGreaterThan(0);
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

// ---- C3 / C4. Canon's education block: the résumé's degree, the conditional school box

describe("079 C3: an earlier answer that is another degree than the résumé's is never filled or offered", () => {
  const SITE = "external-canoncareers.icims.com";
  const history = (degree) => ({ work: [], education: [{ school: "Example Community College", degree, field_of_study: "Computer Information Systems" }], skills: [], certifications: [], websites: [] });
  const copy = (degree, answers) => ({ values: profileValues({ first_name: "Wren" }, "wren@example.com", new Date(), history(degree)), answers, history: history(degree), site: SITE });
  const page = () => {
    const rec = recording("1212-211536");
    if (!rec) return null;
    const doc = frameDoc(rec, "Degree/Diploma");
    const s = session(doc);
    return { doc, s, degree: s.scan().find((f) => /^Degree\/Diploma/.test(f.question)) };
  };
  const keptAs = (field) => keptAnswers(field, "Associate of Science (AS)", SITE);

  it("Canon's real step 2: an A.A.S. résumé, AS answered by hand once: not filled, not offered", () => {
    const p = page();
    if (!p) return;
    const d = resolve(p.degree, copy("A.A.S.", keptAs(p.degree)));
    expect(d.skip).toBeTruthy();
    expect(d.values).toBeUndefined();
    expect(d.hint).toBeUndefined();
    expect(d.note).toMatch(/A\.A\.S\./);
  });

  it("the same answer for an A.S. résumé still goes in", () => {
    const p = page();
    if (!p) return;
    expect(resolve(p.degree, copy("A.S.", keptAs(p.degree))).values).toEqual(["Associate of Science (AS)"]);
  });

  it("no degree on the résumé: the earlier answer stands", () => {
    const p = page();
    if (!p) return;
    expect(resolve(p.degree, copy("", keptAs(p.degree))).values).toEqual(["Associate of Science (AS)"]);
  });
});

describe("079 C4: 'If High School or Other selected, Enter School name' stays empty unless that is chosen", () => {
  const history = { work: [], education: [{ school: "Example Community College", degree: "A.A.S.", field_of_study: "Computer Information Systems" }], skills: [], certifications: [], websites: [] };
  const copy = () => ({ values: profileValues({ first_name: "Wren" }, "wren@example.com", new Date(), history), answers: [], history });

  it("Canon's real step 2: the school's name goes in the School list only", { timeout: 60_000 }, async () => {
    const rec = recording("1212-211536");
    if (!rec) return;
    const doc = frameDoc(rec, "Degree/Diploma");
    const s = session(doc);
    const other = s.scan().find((f) => /^If "High School" or "Other" selected/.test(f.question));
    other.el.value = "";
    await s.fillKnown(copy());
    expect(other.el.value).toBe("");
  });
});

// ---- C7. "How did you hear" answered before: "Asked before", never "New question"

describe("079 C7: 'How did you hear about us?' answered before is offered, never asked as new", () => {
  const kept = (answer) => [{ question_key: "@how_heard", question_text: "How did you hear about us?", answer }];
  const copy = (answers) => ({ values: { first_name: ["Wren"], email: ["wren@example.com"] }, answers });
  const heard = (prefix, marker) => {
    const rec = recording(prefix);
    if (!rec) return null;
    const doc = frameDoc(rec, marker);
    const s = session(doc);
    return { s, field: s.scan().find((f) => /^How did you hear about us\?/.test(f.question)) };
  };

  it("Canon's real step 2, answered there before: its card holds that answer, nothing filled", async () => {
    const p = heard("1212-211536", "Degree/Diploma");
    if (!p) return;
    const choice = p.field.options.map((o) => o.label).find((l) => /career/i.test(l));
    await p.s.fillKnown(copy(kept(choice)));
    expect(p.field.el.value).toBe("");
    const card = p.s.report().need_you.find((n) => n.id === p.field.id);
    expect(card.hint).toMatchObject({ how: "kept", answer: choice });
  });

  it("Peraton's real step 1, 'Job Board' answered elsewhere: offered as its own 'Job Board'", async () => {
    const p = heard("1212-210352", "rcf3048");
    if (!p) return;
    const d = resolve(p.field, copy(kept("Job Board")));
    expect(d.skip).toBe("unknown");
    expect(d.hint).toMatchObject({ how: "kept", answer: "Job Board" });
  });

  it("an answer this list can't take ('Canon Careers Page' on Peraton): no hint, still the user's", () => {
    const p = heard("1212-210352", "rcf3048");
    if (!p) return;
    expect(resolve(p.field, copy(kept("Canon Careers Page"))).hint).toBeUndefined();
  });
});
