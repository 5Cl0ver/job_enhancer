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

// PR #215 review: the guards above must never catch an application's own
// boxes. The review's repros (markup shapes from the review, not saved pages).
describe("073 review: a sign-up or a search page is told apart from the application around it", () => {
  const all = () => true;
  const mk = (html) => new DOMParser().parseFromString(`<html><body>${html}</body></html>`, "text/html");
  const sess = (doc) => createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: all });

  it("a page-wide form (ASP.NET's aspnetForm): the apply step's Email fills; only the footer's newsletter box is a sign-up", () => {
    const doc = mk(`<form id=aspnetForm action="/apply.aspx"><main><h1>Apply: Enter your email</h1><label for=e>Email address</label><input id=e type=email autocomplete=email></main>
      <footer><h3>Subscribe to our newsletter</h3><label for=n>Your email</label><input id=n type=email></footer></form>`);
    const [email, footer] = collectFields(doc, { visible: all });
    expect(email.hints.signup).toBeFalsy();
    expect(fieldGuard(email)).toBe(null);
    expect(fieldGuard(footer)).toBe("marketing");
  });

  it("a step whose heading offers the talent community too ('Apply or join…') is still the application", () => {
    const doc = mk(`<form class="apply-step"><h2>Apply or join our talent community</h2><label for=e>Email</label><input id=e type=email autocomplete=email><label for=f>First name</label><input id=f autocomplete=given-name></form>`);
    const fields = collectFields(doc, { visible: all });
    expect(fields.map(fieldGuard)).toEqual([null, null]);
    expect(sess(doc).presence().form).toBe(true);
  });

  it("an apply pop-up with no <form> inside Tailwind's 'backdrop-filter' wrapper is a form, never a search page's filters", () => {
    const doc = mk(`<div class="fixed inset-0"><div class="panel backdrop-filter backdrop-blur"><div class=row><label for=q1>Expected salary</label><input id=q1></div><div class=row><label for=q2>Notice period</label><input id=q2></div><div class=row><label for=q3>Visa</label><input id=q3></div></div></div>`);
    const fields = collectFields(doc, { visible: all });
    expect(fields.map(pageFurniture)).toEqual([false, false, false]);
    expect(sess(doc).presence().form).toBe(true);
    // A bare "filter" class is no filters area either.
    const bare = mk(`<div class="filter"><div class=row><label for=q1>Expected salary</label><input id=q1></div><div class=row><label for=q2>Notice period</label><input id=q2></div><div class=row><label for=q3>Visa</label><input id=q3></div></div>`);
    expect(collectFields(bare, { visible: all }).map(pageFurniture)).toEqual([false, false, false]);
  });

  it("Ant Design's lists (an input type=search that is a combobox) are questions, not a search box", () => {
    const doc = mk(`<form><h2>A few questions</h2>
      <label for=a>Years of experience</label><input id=a type=search role=combobox aria-haspopup=listbox>
      <label for=b>Preferred office</label><input id=b type=search role=combobox aria-haspopup=listbox>
      <label for=c>Why us?</label><textarea id=c></textarea></form>`);
    // However scan reads them, a combobox typed into to search its own choices is never furniture.
    for (const id of ["a", "b"]) expect(pageFurniture({ el: doc.getElementById(id), kind: "combobox", question: "Years of experience", hints: { type: "search" } })).toBe(false);
    expect(collectFields(doc, { visible: all }).some(pageFurniture)).toBe(false);
  });

  it("only sign-up wording is marketing by its words, and such a box is listed for the user, never left quietly", async () => {
    const guard = (q) => fieldGuard(collectFields(mk(`<form><label for=a>${q}</label><input id=a type=text></form>`), { visible: all })[0]);
    expect(guard("Were you referred by someone in our talent network?")).not.toBe("marketing");
    expect(guard("Please list any product updates from your last role you led")).not.toBe("marketing");
    expect(guard("Would you like to receive updates from Acme about future roles?")).toBe("marketing");
    expect(guard("Join our talent community")).toBe("marketing");
    const doc = mk(`<form><label for=n>Name</label><input id=n autocomplete=name><label for=e>Email</label><input id=e type=email autocomplete=email><label for=u>Would you like to receive updates from Acme about future roles?</label><input id=u type=text><input type=file></form>`);
    const s = sess(doc);
    await s.fillKnown({ values: profileValues({ first_name: "Marisol", last_name: "Okafor" }, "marisol.okafor@example.com"), answers: [], site: "careers.example" });
    expect(doc.getElementById("e").value).toBe("marisol.okafor@example.com");
    expect(doc.getElementById("u").value).toBe("");
    expect(s.report().need_you.map((n) => n.reason)).toContain("marketing");
  });
});
