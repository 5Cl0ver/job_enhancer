// @vitest-environment happy-dom
// Apply for me 0.55.1 fixes (Tester Bot 2.1–2.6), Job Catcher's side: the
// place box's question without the page's status words, the profile's place
// over an old saved answer (offered to forget), boxes' errors and the résumé
// on the step's sheet, and the background's fixes resolving within seconds
// (no choice matches, a page that never answers, a tab in the background).
// Invented people and places only.
import { describe, expect, it, vi } from "vitest";
import { normalizeQuestion } from "../src/autofill/classify/answers.js";
import { profileKeyFor, profileValues } from "../src/autofill/classify/profileKeys.js";
import { resolve } from "../src/autofill/resolve.js";
import { collectFields } from "../src/autofill/scan.js";
import { createSession } from "../src/autofill/session.js";
import { boxError, stepBoxes } from "../src/autofill/stepSheet.js";
import { appRunView } from "../src/background/stepReport.js";
import { FIX_MS, createApplyRun, fixReason } from "../src/background/applyRun.js";
import { placeMatcher } from "../src/autofill/widgets.js";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const scan = (doc) => collectFields(doc, { visible: () => true });
const PROFILE = { first_name: "Alejandro", last_name: "Rivera", city: "Maplewood", state: "OR", country: "United States" };
const EMAIL = "alex.rivera@example.com";
const copy = (answers = []) => ({ values: profileValues(PROFILE, EMAIL), answers, site: "jobs.lever.co" });

// Lever's location box, as it is drawn: its suggestions list and status
// lines sit inside the same label.
const LEVER = `<form><ul><li class="application-question"><label>
  <div class="application-label">Current location <span class="required">✱</span></div>
  <div class="application-field"><input class="location-input" id="location-input" type="text" name="location" required>
    <div class="dropdown-container" style="display:none"><div class="dropdown-results"></div>
      <div class="dropdown-no-results" style="display:none">No location found. Try entering a different location</div>
      <div class="dropdown-loading-results"><span>Loading</span></div></div></div></label></li>
  <li class="application-question"><div class="application-label multiple-select">Pronouns</div><div class="application-field"><ul>
    <li><label><input type="checkbox" name="pronouns" value="He/him"><span>He/him</span></label></li>
    <li><label><input type="checkbox" name="pronouns" value="She/her"><span>She/her</span></label></li>
    <li><label><input type="checkbox" value="Custom" id="customPronounsOption"><span>Custom</span></label></li>
    <p class="description">Let the employer know what pronouns you use so that they can address you correctly.</p></ul></div></li>
  <li class="application-question"><label><div class="application-label">Resume/CV</div>
    <input type="file" name="resume"><span class="resume-upload-failure"><div>Couldn't auto-read resume.</div></span></label></li>
</ul></form>`;

describe("2.1 / 2.6: a box's own question, never the page's status words", () => {
  it("Lever's location reads 'Current location' and is the profile's place", () => {
    const fields = scan(parse(LEVER));
    const loc = fields.find((f) => f.hints.name === "location");
    expect(loc.question).toBe("Current location");
    expect(profileKeyFor(loc)).toBe("location");
    expect(fields.find((f) => f.kind === "checkbox_list").question).toBe("Pronouns");
    expect(fields.find((f) => f.kind === "file").question).toBe("Resume/CV");
  });

  it("other ways sites ask where you live are the profile's place", () => {
    for (const q of ["What is your location?", "Where do you live?", "Where are you currently based?", "City of residence"]) {
      expect(profileKeyFor({ question: q, kind: "text", hints: {} })).toBe("location");
    }
  });

  it("a group's options are never cut out of its question's own words ('Now' in 'Know', 'Other' in 'Otherwise')", () => {
    const doc = parse(`<form><div><p>Do you know any other languages? Otherwise, when could you start?</p>
      <label><input type="radio" name="s" value="n">Now</label><label><input type="radio" name="s" value="o">Other</label></div></form>`);
    expect(scan(doc).find((f) => f.kind === "radio").question).toBe("Do you know any other languages? Otherwise, when could you start?");
  });

  it("a checkbox with no words of its own never reads 'on'", () => {
    const doc = parse(`<form><fieldset><legend>I agree to be contacted about other roles</legend><input type="checkbox" id="c1"></fieldset></form>`);
    const box = scan(doc).find((f) => f.kind === "checkbox");
    expect(box.question).not.toBe("on");
    expect(box.question).toMatch(/contacted/);
  });
});

describe("2.1: the profile's place wins over an old saved answer", () => {
  const field = (question) => ({ question, key: normalizeQuestion(question), kind: "text", hints: {} });

  it("an old 'Current location' answer is never used, and is offered to forget", () => {
    const old = [{ question_key: "current location", answer: "Fernwick, OR, USA" }];
    const d = resolve(field("Current location"), copy(old));
    expect(d.source).toBe("profile");
    expect(d.values[0]).toBe("Maplewood, OR");
    expect(d.stale).toEqual({ key: "current location", answer: "Fernwick, OR, USA" });
  });

  it("one saved under the box's old noisy label is found too; one that agrees isn't offered", () => {
    const noisy = [{ question_key: normalizeQuestion("Current location No location found. Try entering a different location Loading"), answer: "Fernwick, OR" }];
    expect(resolve(field("Current location"), copy(noisy)).stale?.answer).toBe("Fernwick, OR");
    const same = [{ question_key: "@location", answer: "Maplewood, OR, USA" }];
    expect(resolve(field("Current location"), copy(same)).stale).toBeUndefined();
  });

  it("a place the page already holds is never written over, on a press too: 'check this', the profile's place one tap away", async () => {
    for (const auto of [false, true]) {
      const doc = parse(`<form><label for="loc">Location</label><input id="loc" value="Fernwick, OR"></form>`);
      const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: () => true });
      await s.fillKnown(copy(), { auto });
      expect(doc.querySelector("#loc").value).toBe("Fernwick, OR");
      const r = s.report();
      expect(r.entries).toEqual([]);
      expect(r.check).toEqual([expect.objectContaining({ label: "Location", value: "Fernwick, OR", want: "Maplewood, OR", place: true })]);
      // "Use my profile's place": one tap.
      expect((await s.useWanted(r.check[0].id)).ok).toBe(true);
      expect(doc.querySelector("#loc").value).toBe("Maplewood, OR");
    }
  });

  it("'Forget it' finds an answer saved under the box's old status noise, never another question", () => {
    const other = [{ question_key: normalizeQuestion("Current location of your last employer"), answer: "Fernwick, OR" }];
    expect(resolve(field("Current location"), copy(other)).stale).toBeUndefined();
    const loading = [{ question_key: normalizeQuestion("Current location Loading"), answer: "Fernwick, OR" }];
    expect(resolve(field("Current location"), copy(loading)).stale?.answer).toBe("Fernwick, OR");
  });

  it("a suggestion is the place only when its region matches too", () => {
    const fits = placeMatcher("Harborview, OR");
    expect(fits("Harborview, Oregon, United States")).toBe(true);
    expect(fits("Harborview, OR, USA")).toBe(true);
    expect(fits("Harborview, Maine, United States")).toBe(false);
    expect(fits("Harborview Heights, Oregon")).toBe(false);
    expect(placeMatcher("Harborview, OR, USA")("Harborview, Oregon, United States")).toBe(true);
    expect(placeMatcher("Harborview")("Harborview, Maine")).toBe(true);
  });

  it("a box filled after it was left for the user no longer looks unfilled", async () => {
    const doc = parse(`<form><label for="q">Favourite tool</label><input id="q" required></form>`);
    const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: () => true });
    await s.fillKnown(copy());
    expect(doc.querySelector("#q").getAttribute("data-jec-fill")).toBe("need");
    doc.querySelector("#q").value = "Soldering iron";
    s.report();
    expect(doc.querySelector("#q").hasAttribute("data-jec-fill")).toBe(false);
  });
});

describe("2.4: the step's sheet", () => {
  it("a typed place no suggestion matched is 'check this'; the résumé is listed when its box is gone", () => {
    const fields = [{ id: "f1", question: "Current location", kind: "text" }];
    const rows = stepBoxes(fields, () => "Maplewood, OR", { entries: [{ id: "f1", source: "profile", unsure: true }], resume_name: "Alex_Rivera.pdf" });
    expect(rows).toEqual([
      { q: "Current location", a: "Maplewood, OR", by: "job_catcher", from: "profile", check: true },
      { q: "Résumé", a: "Alex_Rivera.pdf", by: "job_catcher", from: "profile" },
    ]);
  });

  it("the site's error by a box goes with it", () => {
    const doc = parse(`<form><div data-automation-id="formField-degree"><label for="dg">Degree</label>
      <button id="dg" aria-haspopup="listbox">Select One</button>
      <div data-automation-id="errorMessage">Error - Degree required</div></div>
      <div data-automation-id="formField-school"><label for="sc">School</label><input id="sc"></div></form>`);
    const fields = scan(doc);
    expect(boxError(fields.find((f) => f.question === "Degree"))).toBe("Error - Degree required");
    expect(boxError(fields.find((f) => f.question === "School"))).toBe("");
    const invalid = parse(`<form><label for="u">URL</label><input id="u" aria-invalid="true" aria-describedby="u-e"><p id="u-e">Please enter a valid URL</p></form>`);
    expect(boxError(scan(invalid)[0])).toBe("Please enter a valid URL");
  });
});

describe("2.5: the panel", () => {
  it("says to switch tabs when filling waits for the application's tab", () => {
    expect(appRunView({ status: "filling", drive: { fixes: [{}] } }, { onTab: false, hidden: true }).text).toBe("Switch to the application tab to keep filling");
    expect(appRunView({ status: "filling", drive: {} }, { onTab: false }).text).toMatch(/another tab/);
  });
});

describe("2.3: a fix always resolves, within seconds", () => {
  const STEP = "https://wd5.tidewell.example/apply?job=4711&step=1";
  const reported = { key: "s1", url: STEP, sig: "phone device type", places: [{ frameId: 0, q: "phone device type", k: 1 }] };

  function setup({ fixResult = { ok: true }, active = true, hang = false } = {}) {
    const session = {};
    const list = [{ id: 7, windowId: 1, active, url: STEP, title: "Apply" }];
    const fix = { id: "x1", step: "s1", q: "Phone Device Type", k: 1, to: "Mobile" };
    const d = { fill: true, step: "s1", go_on: null, fixes: [fix], final_ok: false };
    let turn = 0;
    const c = {
      storage: {
        session: { get: vi.fn(async (k) => (typeof k === "string" ? { [k]: session[k] } : {})), set: vi.fn(async (o) => Object.assign(session, o)) },
        local: { get: vi.fn(async () => ({ je_token: "t" })) },
      },
      tabs: { get: vi.fn(async (id) => ({ ...list.find((x) => x.id === id) })), query: vi.fn(async () => list) },
      windows: { getAll: vi.fn(async () => []), get: vi.fn(async () => ({ id: 1, state: "normal" })) },
      scripting: {
        executeScript: vi.fn(async ({ args }) => {
          if (!args) return [{ frameId: 0, result: { boxes: [{ q: "Phone Device Type", a: "" }], final: false, step: "" } }];
          if (hang) return new Promise(() => {});
          return [{ frameId: 0, result: fixResult }];
        }),
      },
    };
    const calls = [];
    const api = vi.fn(async (path, init = {}) => {
      calls.push([init.method || "GET", path, init.body ? JSON.parse(init.body) : undefined]);
      if (path === "/v1/apply/active") {
        const live = turn++ < 2;
        return { ok: true, json: async () => (live ? { run_id: "r9", driver: "app", status: "filling", saved_job_id: "job-a", hosts: ["wd5.tidewell.example"], requests: [], drive: d } : { run_id: null }) };
      }
      return { ok: true, json: async () => ({ status: "filling", drive: {} }) };
    });
    const runner = createApplyRun({ api, press: vi.fn(async () => ({ ok: true })), fillSession: vi.fn(async () => ({ frames: {} })), jobOf: async (t) => (t.url === STEP ? "job-a" : null), chrome: c });
    return { runner, c, calls, list, session };
  }

  async function runLoop(t, ms = 60_000) {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      await t.runner.keepFor({ ...t.list[0] });
      await t.c.storage.session.set({ "je_app_drive:r9": { cur: reported } });
      const done = t.runner.loop();
      await vi.advanceTimersByTimeAsync(ms);
      await done;
    } finally {
      vi.useRealTimers();
    }
  }
  const results = (calls) => calls.filter(([, p]) => p.endsWith("/fill-results")).map(([, , b]) => b);

  it("no choice matches: the app hears why, with the box's choices", async () => {
    const t = setup({ fixResult: { ok: false, reason: "no_option", options: ["Home", "Home Cellular"] } });
    await runLoop(t);
    expect(results(t.calls)).toContainEqual({ fixes: [{ id: "x1", ok: false, reason: "no_option", options: ["Home", "Home Cellular"] }] });
  });

  it("a reason the app doesn't know (consent, no_data, unverified) goes as 'error', never one it refuses", async () => {
    expect(["consent", "no_data", "unverified", undefined, "no_option"].map(fixReason)).toEqual(["error", "error", "error", "error", "no_option"]);
    const t = setup({ fixResult: { ok: false, reason: "consent" } });
    await runLoop(t);
    expect(results(t.calls)).toContainEqual({ fixes: [{ id: "x1", ok: false, reason: "error" }] });
  });

  it("put in: the app hears it went in", async () => {
    const t = setup();
    await runLoop(t);
    expect(results(t.calls)).toContainEqual({ fixes: [{ id: "x1", ok: true }] });
  });

  it("a page that never answers: 'timeout' after FIX_MS, never a hang", async () => {
    const t = setup({ hang: true });
    await runLoop(t, FIX_MS + 10_000);
    expect(results(t.calls)).toContainEqual({ fixes: [{ id: "x1", ok: false, reason: "timeout" }] });
  });

  it("the tab in the background: the app is told to ask for the tab; too slow there is never a failure", async () => {
    const t = setup({ active: false, hang: true });
    await runLoop(t, FIX_MS + 10_000);
    expect(results(t.calls)).toContainEqual({ fixes: [], hidden: true });
    expect(results(t.calls).flatMap((r) => r.fixes)).toEqual([]);
    expect(t.c.tabs.update).toBeUndefined(); // never pulled forward
  });
});

describe("2.3: 'Open the application again' takes the run", () => {
  it("a new tab the user is looking at takes it from one in the background", async () => {
    const STEP = "https://careers.tidewell.example/apply?job=4711&step=1";
    const session = {};
    const list = [
      { id: 7, windowId: 1, active: true, url: STEP, title: "Apply" },
      { id: 9, windowId: 1, active: false, url: STEP, title: "Apply" },
    ];
    const c = {
      storage: { session: { get: vi.fn(async (k) => ({ [k]: session[k] })), set: vi.fn(async (o) => Object.assign(session, o)) }, local: { get: vi.fn(async () => ({ je_token: "t" })) } },
      tabs: { get: vi.fn(async (id) => ({ ...list.find((x) => x.id === id) })), query: vi.fn(async () => list) },
      windows: { getAll: vi.fn(async () => []) },
      alarms: { create: vi.fn(), clear: vi.fn() },
    };
    const api = vi.fn(async () => ({ ok: true, json: async () => ({ run_id: "r9", driver: "app", status: "filling", saved_job_id: "job-a", hosts: [], requests: [], drive: {} }) }));
    const runner = createApplyRun({ api, press: vi.fn(), fillSession: vi.fn(), jobOf: async () => "job-a", chrome: c });
    expect(await runner.keepFor({ ...list[0] })).toBe(true);
    // The user opens it again: the new tab shows, the first goes to the back.
    list[0].active = false;
    list[1].active = true;
    expect(await runner.keepFor({ ...list[1] })).toBe(true);
    expect(session["je_app_tab:r9"]).toMatchObject({ tabId: 9, fresh: true });
    expect(await runner.keepFor({ ...list[0] })).toBe(false);
  });
});
