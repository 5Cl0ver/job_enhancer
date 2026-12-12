// @vitest-environment happy-dom
// 073 — two bugs a live check of Job Catcher 0.76.0 found, each shown on a
// REAL recorded page (test/real: structure real, ids and company scrubbed).
//
// 1. Ashby's Yes/No buttons never stuck. Live (jobs.ashbyhq.com, Dec 2026):
//    a click — synthetic or Chrome's own — does choose, but Ashby marks the
//    button `aria-pressed="true"` (and ticks its hidden checkbox) a microtask
//    AFTER the click, and a second click un-chooses it (a toggle). Job
//    Catcher read the button straight after its click, saw nothing chosen,
//    and called it "didn't stick". Below, the recorded page's buttons are
//    given exactly that measured behaviour.
// 2. Stripe's careers search page (stripe.com/jobs/search) has a newsletter
//    box — "Get industry insights and updates from Stripe" — and Job Catcher
//    put the profile email in it. A marketing sign-up is never filled, and a
//    job search page is no application.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectFields, pageFurniture } from "../src/autofill/scan.js";
import { fieldGuard, profileKeyFor, profileValues } from "../src/autofill/classify/profileKeys.js";
import { createSession, pointRefusal } from "../src/autofill/session.js";
import { readField, setTrustedDriver, writeField, writeTrusted } from "../src/autofill/widgets.js";

const here = dirname(fileURLToPath(import.meta.url));
const page = (path) => new DOMParser().parseFromString(readFileSync(join(here, path), "utf8"), "text/html");
const visible = (el) => !el.closest("[hidden], [aria-hidden='true']");

/** Ashby's Yes/No as measured live: chosen a microtask after the click; a click on the chosen one un-chooses it. */
function ashbyYesNo(doc, { trustedOnly = false, drv = null } = {}) {
  for (const group of doc.querySelectorAll(".ashby-application-form-input-yesno")) {
    const buttons = [...group.querySelectorAll("button")];
    const box = group.querySelector("input[type=checkbox]");
    for (const b of buttons) {
      b.addEventListener("click", () => {
        if (trustedOnly && !drv?.realInput) return;
        const was = b.getAttribute("aria-pressed") === "true";
        queueMicrotask(() => {
          for (const o of buttons) o.setAttribute("aria-pressed", "false");
          b.setAttribute("aria-pressed", was ? "false" : "true");
          box.checked = !was && b.dataset.option === "yes";
        });
      });
    }
  }
  return doc;
}

const yesNo = (doc, start) => collectFields(doc, { visible }).find((f) => f.kind === "buttons" && f.question.startsWith(start));

afterEach(() => setTrustedDriver(null));

describe("073 bug 1: Ashby's Yes/No buttons stick (real Ashby page)", () => {
  const Q = "Are you authorized to work";

  it("the recorded page's group is read as two buttons", () => {
    const f = yesNo(page("real/ashby-a-1.html"), Q);
    expect(f.options.map((o) => o.label)).toEqual(["Yes", "No"]);
  });

  it("a click Ashby marks a moment later is waited for: 'Yes' is chosen and said to be", async () => {
    const doc = ashbyYesNo(page("real/ashby-a-1.html"));
    const f = yesNo(doc, Q);
    const res = await writeField(f, ["Yes"]);
    expect(res).toMatchObject({ ok: true, actual: "Yes" });
    expect(f.options[0].el.getAttribute("aria-pressed")).toBe("true");
    // Ashby's own hidden box (what it sends) says yes too.
    expect(f.options[0].el.parentElement.querySelector("input[type=checkbox]").checked).toBe(true);
  });

  it("an answer already chosen is never pressed again (a second press un-chooses it)", async () => {
    const doc = ashbyYesNo(page("real/ashby-a-1.html"));
    const f = yesNo(doc, Q);
    await writeField(f, ["No"]);
    expect(readField(f)).toBe("No");
    const again = await writeField(f, ["No"]);
    expect(again).toMatchObject({ ok: true, actual: "No" });
    expect(f.options[1].el.getAttribute("aria-pressed")).toBe("true");
  });

  it("rung 3: a group that takes only a real click gets Chrome's own click on the one answer, then the same check", async () => {
    const drv = { realInput: false, ops: [] };
    const doc = ashbyYesNo(page("real/ashby-a-1.html"), { trustedOnly: true, drv });
    const f = yesNo(doc, Q);
    // Where things are on screen (happy-dom draws nothing): each button its own spot.
    f.options.forEach((o, i) => {
      o.el.getBoundingClientRect = () => ({ left: 10 + i * 100, top: 10, width: 80, height: 30, right: 90 + i * 100, bottom: 40 });
    });
    doc.elementFromPoint = (x) => f.options[x < 100 ? 0 : 1].el;
    drv.run = vi.fn(async (ops) => {
      for (const op of ops) {
        drv.ops.push(op);
        if (op.op !== "click") continue;
        drv.realInput = true;
        doc.elementFromPoint(op.x, op.y).click();
        drv.realInput = false;
      }
      return { ok: true };
    });
    setTrustedDriver(drv);
    // Rung 1 can't choose it here…
    expect((await writeField(f, ["Yes"])).ok).toBe(false);
    // …rung 3 does: one click, on "Yes".
    const res = await writeTrusted(f, ["Yes"]);
    expect(res).toMatchObject({ ok: true, actual: "Yes" });
    expect(drv.ops.filter((o) => o.op === "click")).toEqual([expect.objectContaining({ op: "click", x: 50 })]);
  });
});

describe("073 bug 2: a careers search page's newsletter box is never filled (real careers page)", () => {
  const seen = (el) => !el.closest("[hidden], [aria-hidden='true'], [data-jec-hidden]");
  const careers = () => page("real/careers-073-1.html");
  const newsletter = (doc) => collectFields(doc, { visible: seen }).find((f) => /insights and updates/i.test(f.question));

  it("the newsletter's email box is a marketing sign-up: never the profile's email", () => {
    const f = newsletter(careers());
    expect(f).toBeTruthy();
    expect(f.hints.autocomplete).toBe("email"); // it does look like an email box…
    expect(fieldGuard(f)).toBe("marketing"); // …and is never filled
    expect(pointRefusal(f)).toBe("");
  });

  it("the page is no application and no form: its filters, search, newsletter and footer country picker are page furniture", () => {
    const doc = careers();
    const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: seen });
    expect(s.isApplication()).toBe(false);
    expect(s.presence().form).toBe(false);
  });

  it("a fill on it anyway leaves the newsletter box empty", async () => {
    const doc = careers();
    const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: seen });
    await s.fillKnown({ values: profileValues({ first_name: "Marisol", last_name: "Okafor", country: "United States" }, "marisol.okafor@example.com"), answers: [], site: "careers.example" });
    expect(newsletter(doc).el.value).toBe("");
  });

  it("a real application's email box still fills: Ashby's, Greenhouse's, Lever's", () => {
    for (const path of ["real/ashby-a-1.html", "real/greenhouse-c2-1.html", "real/lever-072-1.html"]) {
      const email = collectFields(page(path), { visible: seen }).find((f) => profileKeyFor(f) === "email");
      expect(email, path).toBeTruthy();
      expect(fieldGuard(email), path).toBe(null);
      expect(pageFurniture(email), path).toBe(false);
    }
  });
});
