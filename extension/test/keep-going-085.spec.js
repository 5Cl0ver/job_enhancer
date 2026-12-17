// Spec 085 B2, "Keep going": after a step fills with nothing left for the
// user, Job Catcher presses the page's own Next / Continue and fills the next
// step, and stops at the review page. It NEVER presses Submit, Apply, Send,
// Finish, anything that agrees, signs or certifies, a sign-in or an account
// button; when unsure it presses nothing.
//
// Saved real pages: test/bank/pages (Workday, Oracle, Taleo, iCIMS),
// test/real/adp-056-*.html, test/real/jobvite-d-1.html. The Workday review
// step is a hand-made fixture (test/fixtures/workday-review-085.html: no real
// one has been saved yet).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import * as keepGoing from "../src/autofill/keepGoing.js";
import { MAX_STEPS, claimStep, decideAfterFill, pickStepButton, pressAndWait, stepKeyOf } from "../src/autofill/keepGoing.js";

// New in the 085 B2 review (read off the module so the file loads before they exist).
const { createUserWatch, emptyRequiredBox, snapshotBoxes, typingInFocus } = keepGoing;
import { isReviewPage } from "../src/autofill/review.js";
import { finalSubmitButton, stepName } from "../src/autofill/applyPage.js";

const here = dirname(fileURLToPath(import.meta.url));

/** A page as a browser would hold it, at an address. */
function page(html, url = "https://apply.example.com/job/1/apply") {
  const win = new Window({ url });
  win.document.write(html);
  return win.document;
}
const file = (...p) => readFileSync(join(here, ...p), "utf8");
const bank = (name, url) => page(file("bank", "pages", `${name}.html`), url);
const real = (name) => page(file("real", `${name}.html`), "https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html");
const fixture = (name, url) => page(file("fixtures", `${name}.html`), url);
/** A small form with one box and the given footer. */
const form = (footer, more = "") => page(`<main><h1>Your details</h1><form><label for="n">Name</label><input id="n" value="Alex">${more}${footer}</form></main>`);
const label = (el) => (el ? (el.tagName === "INPUT" ? el.value : el.textContent).trim() || el.getAttribute("aria-label") : null);

const CLEAN = { entries: [{ id: "a" }], need_you: [], check: [], suggestions: [], already: [] };
const WORKDAY = "https://brightwater.wd5.myworkdayjobs.com/en-US/External/job/Patient-Access_R-1/apply/applyManually";

/** A saved step as a fill leaves it: every required box answered (saved pages hold no values). */
function answered(doc) {
  for (let i = 0, el; i < 100 && (el = emptyRequiredBox(doc)); i++) {
    if (el.type === "checkbox" || el.type === "radio") el.checked = true;
    else if (el.tagName === "SELECT") el.selectedIndex = el.options.length - 1;
    else if ("value" in el && el.tagName !== "BUTTON") el.value = "Filled";
    else el.textContent = "Filled";
  }
  return doc;
}
/** Workday step 1 (saved) as a fill leaves it. */
const workdayFilled = () => answered(bank("workday-3-step1", WORKDAY));

describe("pickStepButton: only the page's own Next / Continue, never a final or agreeing button", () => {
  const NEVER = [
    "Submit",
    "Submit application",
    "Submit Application ›",
    "Apply",
    "Apply now",
    "Send",
    "Send application",
    "Finish",
    "Complete",
    "Complete application",
    "I agree",
    "Agree",
    "Agree and continue",
    "Accept & continue",
    "Accept and Continue",
    "Sign",
    "Sign and continue",
    "Certify",
    "Certify and continue",
    "I understand",
    "Confirm",
    "Confirm and continue",
    "Create account",
    "Create Account and Continue",
    "Sign in",
    "Log in",
    "Review",
    "Review and Submit",
    "Back",
    "Previous",
    "Save draft",
    "Save as Draft",
    "Upload",
    "Add another",
    "Continue Working",
    "Continue as guest",
    "Continue with LinkedIn",
    "Next job",
    "Quit",
  ];
  for (const words of NEVER) {
    it(`never "${words}"`, () => {
      expect(pickStepButton(form(`<button type="button">${words}</button>`))).toBeNull();
      expect(pickStepButton(form(`<input type="submit" value="${words}">`))).toBeNull();
    });
  }

  const PRESS = ["Next", "Next →", "Continue ›", "Continue", "Save and continue", "Save & Continue", "Next step", "Continue to next step", "Save and Continue to the next step", "Proceed"];
  for (const words of PRESS) {
    it(`presses "${words}" (and it is never a final Submit)`, () => {
      const el = pickStepButton(form(`<button type="button">${words}</button>`));
      expect(label(el)).toBe(words);
      expect(finalSubmitButton(el)).toBeNull();
    });
  }

  it("an icon button the page names Next (aria-label)", () => {
    const el = pickStepButton(form(`<button type="button" aria-label="Next"><svg></svg></button>`));
    expect(el?.getAttribute("aria-label")).toBe("Next");
  });

  it("a Next whose aria-label, title or value says it submits is never pressed", () => {
    expect(pickStepButton(form(`<button type="button" aria-label="Submit application">Next</button>`))).toBeNull();
    expect(pickStepButton(form(`<button type="button" title="Submit and finish">Continue</button>`))).toBeNull();
    expect(pickStepButton(form(`<button type="submit" value="apply">Continue</button>`))).toBeNull();
  });

  it("a hidden, disabled, aria-disabled or menu Next is never pressed", () => {
    expect(pickStepButton(form(`<button type="button" hidden>Next</button>`))).toBeNull();
    expect(pickStepButton(form(`<button type="button" style="display:none">Next</button>`))).toBeNull();
    expect(pickStepButton(form(`<div aria-hidden="true"><button type="button">Next</button></div>`))).toBeNull();
    expect(pickStepButton(form(`<button type="button" disabled>Next</button>`))).toBeNull();
    expect(pickStepButton(form(`<button type="button" aria-disabled="true">Next</button>`))).toBeNull();
    expect(pickStepButton(form(`<button type="button" aria-haspopup="listbox">Next</button>`))).toBeNull();
  });

  it("a plain link, a search box's button, or Job Catcher's own UI is never pressed", () => {
    expect(pickStepButton(form(`<a href="/page/2">Next</a>`))).toBeNull();
    expect(pickStepButton(page(`<div role="search"><input><button>Next</button></div>`))).toBeNull();
    expect(pickStepButton(page(`<form><input><jec-ui-autofill><button>Next</button></jec-ui-autofill></form>`))).toBeNull();
  });

  it("a Next in a sign-in form (a password box shown) is never pressed", () => {
    expect(pickStepButton(page(`<form><input type="email"><input type="password"><button>Continue</button></form>`))).toBeNull();
  });

  it("a Next inside a dialog counts only when the dialog is the open form", () => {
    const doc = page(`<form><input></form><div role="dialog"><input><button>Next</button></div>`);
    expect(pickStepButton(doc)).toBeNull();
    const dialog = doc.querySelector("[role=dialog]");
    expect(label(pickStepButton(doc, { scope: dialog }))).toBe("Next");
  });

  it("two different step buttons: unsure, so nothing is pressed", () => {
    expect(pickStepButton(form(`<button type="button">Next</button><button type="button">Continue</button>`))).toBeNull();
  });

  it("the same button twice (top and bottom): one of them", () => {
    const el = pickStepButton(form(`<button type="button" id="top">Next</button><p>…</p><button type="button" id="bottom">Next</button>`));
    expect(el?.id).toBe("bottom");
  });

  // Review blocker: the button's own words said only "Continue", but the
  // sentence beside it made the press an agreement.
  it("a Next / Continue whose press the page says agrees to something is never pressed", () => {
    const WORDINGS = [
      "By clicking Continue, you agree to our Terms of Use and consent to the Privacy Policy.",
      "By clicking Next you agree to the terms.",
      "By continuing you accept our terms.",
      "By pressing Continue, I acknowledge that I have read the notice.",
      "By proceeding you certify that the information is true.",
      "You agree to our Terms of Use by clicking Continue.",
    ];
    for (const words of WORDINGS) {
      expect(pickStepButton(form(`<p>${words}</p><button type="button">Continue</button>`)), words).toBeNull();
      expect(pickStepButton(form(`<p>${words}</p><button type="button">Next</button>`)), words).toBeNull();
    }
    // Said through the button's aria-describedby, outside its form.
    const doc = page(`<p id="why">By clicking Next you agree to our terms.</p><form><input><button type="button" aria-describedby="why">Next</button></form>`);
    expect(pickStepButton(doc)).toBeNull();
    // In the footer that holds the button, with no form around it.
    expect(pickStepButton(page(`<main><input><div class="footer"><span>By continuing you accept the Privacy Policy</span><button type="button">Continue</button></div></main>`))).toBeNull();
  });

  it("an agreement sentence that is hidden, or about another button, does not stop a plain Next", () => {
    expect(label(pickStepButton(form(`<button type="button">Next</button>`, `<div hidden><p>By clicking Next you agree to the terms.</p></div>`)))).toBe("Next");
    expect(label(pickStepButton(form(`<button type="button">Next</button>`, `<p>Read our privacy policy. Terms and conditions apply.</p>`)))).toBe("Next");
  });

  // Review blocker: "the same label twice is one" folded the form's Continue
  // with a cookie banner's Continue and pressed the banner's.
  it("a cookie or consent banner's Continue is never pressed, nor folded with the form's", () => {
    const COOKIES = "<p>We use cookies. By continuing you accept our cookie policy.</p>";
    const FORM = `<form><label for="n">Name</label><input id="n" value="Alex"><button type="button" id="f">Continue</button></form>`;
    for (const attrs of ["", 'class="cookie-bar"', 'id="gdpr"', 'aria-label="Consent"', 'class="site-banner"']) {
      // The banner sits apart from the form (the usual place): the form's own Continue.
      const apart = page(`<main><div class="app"><div class="step">${FORM}</div></div></main><div ${attrs}>${COOKIES}<button type="button" id="c">Continue</button></div>`);
      expect(pickStepButton(apart)?.id, attrs || "a plain div").toBe("f");
      // The banner's sentence right beside the form's button: not even that one.
      const beside = page(`<main>${FORM}<div ${attrs}>${COOKIES}<button type="button" id="c">Continue</button></div></main>`);
      expect(pickStepButton(beside), attrs || "a plain div").toBeNull();
    }
    // A banner's own button, with no form on the page, is never one either.
    expect(pickStepButton(page(`<main><input><div class="cookie-consent"><button type="button">Continue</button></div></main>`))).toBeNull();
    expect(pickStepButton(page(`<main><input></main><div id="onetrust-banner-sdk"><button type="button">Continue</button></div>`))).toBeNull();
  });

  it("the same label in two different forms is not one button: unsure", () => {
    const doc = page(`<form><input><button type="button" id="a">Next</button></form><form><input><button type="button" id="b">Next</button></form>`);
    expect(pickStepButton(doc)).toBeNull();
  });

  it("a step button outside the application's form is not pressed when the form has its own", () => {
    const doc = page(`<form><input><button type="button" id="in">Next</button></form><div><button type="button" id="out">Continue</button></div>`);
    expect(pickStepButton(doc)?.id).toBe("in");
  });

  it("Workday (saved): Save and Continue in the page footer", () => {
    const el = pickStepButton(bank("workday-3-step1", WORKDAY));
    expect(el?.getAttribute("data-automation-id")).toBe("pageFooterNextButton");
  });

  it("Taleo (saved): Save and Continue, shown top and bottom; never Save as Draft, Quit or the pop-up's Confirm", () => {
    for (const n of [1, 2, 3]) {
      const el = pickStepButton(bank(`taleo-1-step${n}`));
      expect(el?.value).toBe("Save and Continue");
    }
  });

  it("Oracle (saved): Next; never a dialog's Agree or Continue Working", () => {
    for (const n of [2, 3]) expect(label(pickStepButton(bank(`oracle-1-step${n}`)))).toBe("Next");
    // The last step: only Submit and Back. Nothing to press.
    expect(pickStepButton(bank("oracle-1-step4"))).toBeNull();
  });

  it("iCIMS (saved): the email step's Next; the profile step (Submit Profile, Create a Login) has nothing to press", () => {
    expect(label(pickStepButton(bank("icims-1-step1")))).toBe("Next");
    expect(pickStepButton(bank("icims-1-step2"))).toBeNull();
    expect(pickStepButton(bank("icims-2-step2"))).toBeNull();
  });
});

describe("isReviewPage: the last look before Submit", () => {
  it("ADP's review step (saved) as before", () => {
    expect(isReviewPage(real("adp-056-review"))).toBe(true);
    expect(isReviewPage(real("adp-056-1"))).toBe(false);
  });

  it("Workday's review step: its progress bar says Review (hand-made fixture)", () => {
    const doc = fixture("workday-review-085", WORKDAY);
    expect(isReviewPage(doc, stepName(doc))).toBe(true);
  });

  it("a step the site names Review or Summary", () => {
    const doc = form(`<button>Next</button>`);
    expect(isReviewPage(doc, "Review")).toBe(true);
    expect(isReviewPage(doc, "Review and Submit")).toBe(true);
    expect(isReviewPage(doc, "Summary")).toBe(true);
    expect(isReviewPage(doc, "My Information")).toBe(false);
    expect(isReviewPage(doc, "Work Summary")).toBe(false);
  });

  it("a Review heading over read-only answers with a final Submit", () => {
    const doc = page(`<h1>Review your application</h1><dl><dt>Email</dt><dd>alex@example.com</dd></dl><button>Submit application</button>`);
    expect(isReviewPage(doc)).toBe(true);
  });

  it("a Review heading over a form still being filled is not one", () => {
    const boxes = "<input><input><input><textarea></textarea>";
    expect(isReviewPage(page(`<h2>Summary</h2><form>${boxes}<button>Next</button></form>`))).toBe(false);
  });

  it("a hidden Review heading never counts", () => {
    expect(isReviewPage(page(`<div hidden><h2>Review</h2></div><p>Hello</p><button>Submit</button>`))).toBe(false);
  });

  it("form steps, a confirmation page and hidden dialogs are not review pages", () => {
    expect(isReviewPage(page(file("real", "jobvite-d-1.html")))).toBe(false);
    for (const n of [1, 2, 3, 4]) {
      const doc = bank(`oracle-1-step${n}`);
      expect(isReviewPage(doc, stepName(doc)), `oracle step ${n}`).toBe(false);
    }
    for (const name of ["workday-3-step1", "workday-3-step2", "taleo-1-step1", "taleo-1-step2", "taleo-1-step3", "icims-1-step2"]) {
      const doc = bank(name, WORKDAY);
      expect(isReviewPage(doc, stepName(doc)), name).toBe(false);
    }
  });
});

describe("decideAfterFill: press only when nothing is left for the user", () => {
  const decide = (doc, more = {}) => decideAfterFill({ doc, url: doc.location.href, report: CLEAN, presence: { form: true, app: true }, stepsDone: 0, pressedThisStep: false, stepName: stepName(doc), ...more });

  it("a clean Workday step: Save and Continue", () => {
    const d = decide(workdayFilled());
    expect(d.press?.getAttribute("data-automation-id")).toBe("pageFooterNextButton");
  });

  it("Workday (saved, as loaded): its salary box (\"What are your salary expectations?*\") still empty stops it, even with nothing listed", () => {
    expect(decide(bank("workday-3-step1", WORKDAY))).toEqual({ stop: "needs_you" });
  });

  it("a box that needs the user, a flagged fill, a check, a suggestion, Chrome's typing waiting, an upload going: stop", () => {
    const doc = workdayFilled;
    const item = { id: "q1", label: "x" };
    expect(decide(doc(), { report: { ...CLEAN, need_you: [item] } })).toEqual({ stop: "needs_you" });
    expect(decide(doc(), { report: { ...CLEAN, need_you: [{ ...item, reason: "check", flag: "ai_guess" }] } })).toEqual({ stop: "needs_you" });
    expect(decide(doc(), { report: { ...CLEAN, check: [item] } })).toEqual({ stop: "needs_you" });
    expect(decide(doc(), { report: { ...CLEAN, suggestions: [item] } })).toEqual({ stop: "needs_you" });
    expect(decide(doc(), { report: { ...CLEAN, typing: 1 } })).toEqual({ stop: "needs_you" });
    expect(decide(doc(), { report: { ...CLEAN, rule_conflicts: 1 } })).toEqual({ stop: "needs_you" });
    expect(decide(doc(), { report: { ...CLEAN, resume: "failed" } })).toEqual({ stop: "needs_you" });
    expect(decide(doc(), { uploading: true })).toEqual({ stop: "needs_you" });
    // Another frame of the same tab still has something for the user.
    expect(decide(doc(), { otherNeeds: 2 })).toEqual({ stop: "needs_you" });
    // The résumé went in, or there was no box for it: fine.
    expect(decide(doc(), { report: { ...CLEAN, resume: "attached" } }).press).toBeTruthy();
    expect(decide(doc(), { report: { ...CLEAN, resume: "no_box" } }).press).toBeTruthy();
  });

  it("the review page: stop, even with a Next on it (ADP)", () => {
    expect(decide(real("adp-056-review"))).toEqual({ stop: "review" });
    expect(decide(fixture("workday-review-085", WORKDAY))).toEqual({ stop: "review" });
  });

  it("a final Submit on show: stop (Oracle's last step)", () => {
    expect(decide(bank("oracle-1-step4"))).toEqual({ stop: "review" });
  });

  it("a sign-in, account or CAPTCHA page: stop", () => {
    expect(decide(bank("icims-1-step2"), { presence: { form: true, app: true, password: true } })).toEqual({ stop: "sign_in" });
    expect(decide(form(`<button>Next</button>`), { presence: { form: true, signup: true } })).toEqual({ stop: "sign_in" });
    expect(decide(form(`<button>Next</button>`), { report: { ...CLEAN, signup: true } })).toEqual({ stop: "sign_in" });
    expect(decide(form(`<button>Next</button>`, `<div class="g-recaptcha"></div>`))).toEqual({ stop: "sign_in" });
    const login = page(`<form><input><button>Next</button></form>`, "https://apply.example.com/login");
    expect(decide(login)).toEqual({ stop: "sign_in" });
  });

  it("an error on the page or on a box: stop", () => {
    expect(decide(form(`<button>Next</button>`, `<div role="alert">Please fix the errors below</div>`))).toEqual({ stop: "error" });
    const doc = form(`<button>Next</button>`, `<input id="e" aria-invalid="true" aria-describedby="e-msg"><span id="e-msg" role="alert">This field is required</span>`);
    expect(decide(doc, { fields: [{ el: doc.getElementById("e") }] })).toEqual({ stop: "error" });
  });

  it("an empty alert region, or one that only says all went well, is no error", () => {
    expect(decide(form(`<button>Next</button>`, `<div role="alert"></div>`)).press).toBeTruthy();
    expect(decide(form(`<button>Next</button>`, `<div role="alert">Profile successfully imported.</div>`)).press).toBeTruthy();
  });

  it("Oracle (saved): the step's own 'This info is required.' stops it", () => {
    expect(decide(bank("oracle-1-step3"))).toEqual({ stop: "error" });
  });

  it("pressed once on this step already: stop (no loop)", () => {
    expect(decide(form(`<button>Next</button>`), { pressedThisStep: true })).toEqual({ stop: "no_change" });
  });

  it(`${MAX_STEPS} steps pressed in this run: stop`, () => {
    expect(decide(form(`<button>Next</button>`), { stepsDone: MAX_STEPS })).toEqual({ stop: "limit" });
    expect(decide(form(`<button>Next</button>`), { stepsDone: MAX_STEPS - 1 }).press).toBeTruthy();
  });

  it("no step button, or more than one: unsure, nothing pressed", () => {
    expect(decide(form(`<button>Save as Draft</button>`))).toEqual({ stop: "unsure" });
    expect(decide(form(`<button>Next</button><button>Continue</button>`))).toEqual({ stop: "unsure" });
  });
});

describe("a required box left empty that Job Catcher didn't list (085 B2 review)", () => {
  const decide = (doc, more = {}) => decideAfterFill({ doc, url: doc.location.href, report: CLEAN, presence: { form: true, app: true }, stepName: stepName(doc), ...more });
  const NEXT = `<button type="button">Next</button>`;

  it("a required box with no question, an unknown widget, an unticked required box, an unpicked list: stop, nothing pressed", () => {
    const EMPTY = [
      `<input required>`,
      `<input aria-required="true">`,
      `<textarea required></textarea>`,
      `<select required><option value="">Select One</option><option value="y">Yes</option></select>`,
      `<div role="combobox" aria-required="true" tabindex="0">Select One</div>`,
      `<button role="combobox" aria-required="true" type="button">Choose…</button>`,
      `<div role="radiogroup" aria-required="true"><div role="radio" aria-checked="false">Yes</div><div role="radio" aria-checked="false">No</div></div>`,
      `<input type="radio" name="q" value="y" required><input type="radio" name="q" value="n">`,
      `<input type="checkbox" required>`,
      `<div contenteditable="true" aria-required="true"></div>`,
      `<label for="w">Why this job? *</label><input id="w">`,
      `<span id="l">Start date *</span><input aria-labelledby="l">`,
    ];
    for (const box of EMPTY) {
      const doc = form(NEXT, box);
      expect(decide(doc), box).toEqual({ stop: "needs_you" });
      expect(emptyRequiredBox(doc), box).toBeTruthy();
    }
  });

  it("the same boxes answered: Next is pressed", () => {
    const FULL = [
      `<input required value="Alex">`,
      `<textarea required>Because</textarea>`,
      `<select required><option value="">Select One</option><option value="y" selected>Yes</option></select>`,
      `<div role="combobox" aria-required="true" tabindex="0">Yes</div>`,
      `<div role="radiogroup" aria-required="true"><div role="radio" aria-checked="true">Yes</div></div>`,
      `<input type="radio" name="q" value="y" required><input type="radio" name="q" value="n" checked>`,
      `<input type="checkbox" required checked>`,
      `<label for="w">Why this job? *</label><input id="w" value="I like it">`,
      `<input>`,
    ];
    for (const box of FULL) expect(label(decide(form(NEXT, box)).press), box).toBe("Next");
  });

  it("an empty required box that is hidden, disabled, read-only, in a search form, a banner or a closed pop-up does not stop it", () => {
    const NOT = [`<input required hidden>`, `<div style="display:none"><input required></div>`, `<input required disabled>`, `<input required readonly>`, `<input required aria-disabled="true">`];
    for (const box of NOT) expect(label(decide(form(NEXT, box)).press), box).toBe("Next");
    const doc = page(
      `<form role="search"><input required></form><div class="cookie-banner"><input type="checkbox" required></div><main><form><input value="Alex">${NEXT}</form></main><div role="dialog" hidden><input required></div>`,
    );
    expect(label(decide(doc).press)).toBe("Next");
    expect(emptyRequiredBox(doc)).toBeNull();
  });

  it("a pop-up that is the form: its own empty required box stops it", () => {
    const doc = page(`<form><input value="Alex"></form><div role="dialog"><input required>${NEXT}</div>`);
    const dialog = doc.querySelector("[role=dialog]");
    expect(decide(doc, { scope: dialog })).toEqual({ stop: "needs_you" });
    dialog.querySelector("input").value = "Alex";
    expect(label(decide(doc, { scope: dialog }).press)).toBe("Next");
  });

  it("a radio drawn as its label (the real one hidden by style) still counts", () => {
    const doc = form(NEXT, `<input type="radio" id="r1" name="q" required style="display:none"><label for="r1">Yes</label>`);
    expect(decide(doc)).toEqual({ stop: "needs_you" });
  });
});

describe("the user working on the page: never pressed under them (085 B2 review)", () => {
  /** A fake event as the page would see it. */
  const ev = (type, target, more = {}) => ({ type, target, isTrusted: true, composedPath: () => [target], ...more });
  /** A fake clock. */
  const clock = () => {
    let t = 1000;
    return { now: () => t, go: (ms) => (t += ms) };
  };

  it("a trusted key, typing or press in a box after the fill: busy; only before the fill: not", () => {
    const doc = form(`<button>Next</button>`, `<input id="x">`);
    const box = doc.getElementById("x");
    for (const e of [ev("keydown", box, { key: "a" }), ev("input", box), ev("pointerdown", box), ev("paste", box), ev("change", box)]) {
      const c = clock();
      const w = createUserWatch({ now: c.now });
      w.note(e);
      c.go(100);
      const fillAt = c.now();
      expect(w.since(fillAt), e.type).toBe(false);
      c.go(300);
      w.note(e);
      expect(w.since(fillAt), e.type).toBe(true);
    }
  });

  it("Job Catcher's own writes (untrusted) and its own trusted keys never count", () => {
    const doc = form(`<button>Next</button>`, `<input id="x">`);
    const box = doc.getElementById("x");
    const w = createUserWatch({ now: clock().now, ours: (e) => e.ours === true });
    w.note(ev("input", box, { isTrusted: false }));
    w.note(ev("keydown", box, { key: "a", isTrusted: false }));
    w.note(ev("keydown", box, { key: "a", ours: true }));
    w.note(ev("input", box, { ours: true }));
    expect(w.since(0)).toBe(false);
  });

  it("a focus the user brought into a box counts; the page's own autofocus does not", () => {
    const doc = form(`<button>Next</button>`, `<input id="x">`);
    const box = doc.getElementById("x");
    const c = clock();
    const w = createUserWatch({ now: c.now });
    w.note(ev("focusin", box)); // the page focusing its first box on load
    expect(w.since(0)).toBe(false);
    w.note(ev("keydown", doc.body, { key: "Tab" })); // Tab on the page: a lead, not work by itself
    expect(w.since(0)).toBe(false);
    c.go(50);
    w.note(ev("focusin", box));
    expect(w.since(0)).toBe(true);
  });

  it("a press on the bare page (its scrollbar) or a scroll key is not work on the form; a typed key anywhere is", () => {
    const doc = form(`<button>Next</button>`);
    const w = createUserWatch({ now: clock().now });
    w.note(ev("pointerdown", doc.documentElement));
    w.note(ev("pointerdown", doc.body));
    w.note(ev("keydown", doc.body, { key: "PageDown" }));
    expect(w.since(0)).toBe(false);
    w.note(ev("keydown", doc.body, { key: "x" }));
    expect(w.since(0)).toBe(true);
  });

  it("the focused box typed in since the fill (no event seen): busy; untouched or Job Catcher's own value: not", () => {
    const doc = form(`<button>Next</button>`, `<input id="x"><input id="y">`);
    const x = doc.getElementById("x");
    const valueOf = (el) => String(el.value ?? "");
    const snap = snapshotBoxes(doc, valueOf);
    x.focus();
    expect(typingInFocus(doc, snap, { valueOf })).toBe(false);
    x.value = "Ale";
    expect(typingInFocus(doc, snap, { valueOf })).toBe(true);
    // The focus on something that isn't a box: nothing to say.
    doc.querySelector("button").focus();
    expect(typingInFocus(doc, snap, { valueOf })).toBe(false);
    // A box drawn since the fill: busy only with something Job Catcher didn't write there.
    const late = doc.createElement("input");
    doc.querySelector("form").appendChild(late);
    late.focus();
    expect(typingInFocus(doc, snap, { valueOf })).toBe(false);
    late.value = "mine";
    expect(typingInFocus(doc, snap, { valueOf, written: () => "mine" })).toBe(false);
    expect(typingInFocus(doc, snap, { valueOf })).toBe(true);
  });

  it("decideAfterFill: the user busy stops it on a clean step (user_busy), nothing pressed", () => {
    const doc = workdayFilled();
    const at = { doc, url: doc.location.href, report: CLEAN, presence: { form: true, app: true }, stepName: stepName(doc) };
    expect(decideAfterFill(at).press).toBeTruthy();
    expect(decideAfterFill({ ...at, userBusy: true })).toEqual({ stop: "user_busy" });
  });
});

describe("pressAndWait: one press, then the step must change", () => {
  /** A fake clock: `wait` moves time on. */
  function clock() {
    let t = 0;
    return { now: () => t, wait: async (ms) => void (t += ms) };
  }

  it("the step changes: moved, pressed once", async () => {
    const c = clock();
    let step = { href: "https://a/x", name: "One" };
    let presses = 0;
    const out = await pressAndWait({
      el: {},
      press: () => {
        presses++;
        step = { href: "https://a/x", name: "Two" };
      },
      readStep: () => step,
      fingerprint: () => "q1",
      ...c,
    });
    expect(out).toBe("moved");
    expect(presses).toBe(1);
  });

  it("a step drawn in place with no name: its questions changed", async () => {
    const c = clock();
    let fp = "q1|q2";
    const out = await pressAndWait({ el: {}, press: () => void (fp = "q3"), readStep: () => ({ href: "https://a/x", name: "" }), fingerprint: () => fp, ...c });
    expect(out).toBe("moved");
  });

  it("nothing changes: no_change after the wait, and only one press", async () => {
    const c = clock();
    let presses = 0;
    const out = await pressAndWait({ el: {}, press: () => presses++, readStep: () => ({ href: "https://a/x", name: "One" }), fingerprint: () => "q1", timeoutMs: 8000, ...c });
    expect(out).toBe("no_change");
    expect(presses).toBe(1);
    expect(c.now()).toBeGreaterThanOrEqual(8000);
  });

  it("a press that throws: no_change", async () => {
    const c = clock();
    const out = await pressAndWait({ el: {}, press: () => {
      throw new Error("gone");
    }, readStep: () => ({ href: "h", name: "" }), fingerprint: () => "", ...c });
    expect(out).toBe("no_change");
  });
});

describe("claimStep: the tab's run, kept across page loads", () => {
  const T = 1_000_000;
  it("presses each step at most once, and at most MAX_STEPS in a run", () => {
    let held = null;
    let r = claimStep(held, { same: true, step: "s1", now: T });
    expect(r).toMatchObject({ ok: true, steps: 1 });
    held = r.held;
    r = claimStep(held, { same: true, step: "s1", now: T + 10 });
    expect(r).toMatchObject({ ok: false, stop: "no_change" });
    for (let i = 2; i <= MAX_STEPS; i++) {
      r = claimStep(held, { same: true, step: `s${i}`, now: T + i });
      expect(r.ok).toBe(true);
      held = r.held;
    }
    r = claimStep(held, { same: true, step: "s99", now: T + 99 });
    expect(r).toMatchObject({ ok: false, stop: "limit", steps: MAX_STEPS });
  });

  it("another application, or a run left hours ago, starts afresh", () => {
    const held = claimStep(null, { same: true, step: "s1", now: T }).held;
    expect(claimStep(held, { same: false, step: "s1", now: T + 5 })).toMatchObject({ ok: true, steps: 1 });
    expect(claimStep(held, { same: true, step: "s1", now: T + 3 * 60 * 60 * 1000 })).toMatchObject({ ok: true, steps: 1 });
  });

  it("a step key holds no page words", () => {
    const key = stepKeyOf({ href: "https://a.example/apply?email=alex@example.com", name: "My Information" }, "first name|last name");
    expect(key).toMatch(/^[0-9a-z]+$/);
    expect(key).not.toContain("alex");
    expect(stepKeyOf({ href: "h", name: "A" }, "x")).not.toBe(stepKeyOf({ href: "h", name: "B" }, "x"));
  });
});

describe("the background's run (background/keepGoing.js)", () => {
  async function setup(over = {}) {
    const { createKeepGoing } = await import("../src/background/keepGoing.js");
    const store = {};
    const storage = {
      get: async (k) => (k in store ? { [k]: store[k] } : {}),
      set: async (o) => Object.assign(store, o),
      remove: async (k) => void delete store[k],
    };
    const frames = { 0: { need_you: [] } };
    const kg = createKeepGoing({
      storage,
      setting: async () => true,
      inRun: async () => false,
      keepFilling: async () => true,
      application: async () => ({ job: null, app: { site: "a.example", id: "1" } }),
      sameApplication: (a, b) => a?.app?.id === b?.app?.id,
      pressing: () => false,
      frames: async () => frames,
      ...over,
    });
    return { kg, store, frames };
  }
  const sender = { tab: { id: 7, url: "https://a.example/apply" }, frameId: 0 };

  it("off by default, on an Apply for me / Claude run, or with keep filling off: nothing may be pressed", async () => {
    for (const over of [{ setting: async () => false }, { inRun: async () => true }, { keepFilling: async () => false }]) {
      const { kg } = await setup(over);
      expect((await kg.handle({ type: "keepGoing", op: "press", step: "s1" }, sender)).ok).toBe(false);
      expect((await kg.handle({ type: "keepGoing", op: "state", step: "s1" }, sender)).ok).toBe(false);
    }
  });

  it("each step is claimed once; the run survives a page load (kept in storage)", async () => {
    const { kg, store } = await setup();
    expect(await kg.handle({ op: "press", step: "s1" }, sender)).toMatchObject({ ok: true, steps: 1 });
    expect(store["je_going:7"].pressed).toEqual(["s1"]);
    expect(await kg.handle({ op: "state", step: "s1" }, sender)).toMatchObject({ ok: true, steps: 1, pressed: true, justPressed: true });
    expect(await kg.handle({ op: "press", step: "s1" }, sender)).toMatchObject({ ok: false, stop: "no_change" });
    expect(await kg.handle({ op: "press", step: "s2" }, sender)).toMatchObject({ ok: true, steps: 2 });
    await kg.handle({ op: "reset" }, sender);
    expect(store["je_going:7"]).toBeUndefined();
  });

  it("another frame of the tab still has a box for the user: no press", async () => {
    const { kg, frames } = await setup();
    frames[3] = { need_you: [{ id: "x" }] };
    expect(await kg.handle({ op: "press", step: "s1" }, sender)).toMatchObject({ ok: false, stop: "needs_you" });
    expect(await kg.handle({ op: "state", step: "s1" }, sender)).toMatchObject({ ok: true, otherNeeds: 1 });
  });

  it("a Fill press filling the tab: no press", async () => {
    const { kg } = await setup({ pressing: () => true });
    expect((await kg.handle({ op: "press", step: "s1" }, sender)).ok).toBe(false);
  });
});
