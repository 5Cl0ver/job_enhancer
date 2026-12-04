// Spec 053: Applied after a real Submit, read off REAL pages (test/real,
// saved from public pages with nothing submitted; structure real, text
// replaced). Greenhouse's confirmation, Lever's thanks, Jobvite's "Application
// Sent!" and its "You've already applied!" each say the application went in;
// Greenhouse's own application form says nothing of the kind until then.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { confirmationIn, finalSubmitButton, finalSubmitOfForm, readableText } from "../src/autofill/applyPage.js";
import { prominentText, queryDeep, submitOutcome } from "../src/autofill/applied.js";
import { looksLikeApplication } from "../src/autofill/submitWatch.js";
import { watchForSubmit } from "../src/autofill/track.js";

const here = dirname(fileURLToPath(import.meta.url));

function real(name, url) {
  const win = new Window({ url });
  win.document.write(readFileSync(join(here, "real", name), "utf8"));
  return win.document;
}
const said = (doc) => submitOutcome({ text: prominentText(doc, readableText), errorText: readableText(doc.body), before: {} });

const GH = "https://job-boards.greenhouse.io/northwind/jobs/4001234567";

describe("what a site says after the user's Submit, on real pages", () => {
  it("Greenhouse's confirmation page: sent, surely an application", () => {
    const out = said(real("greenhouse-d-2.html", `${GH}/confirmation`));
    expect(out).toMatchObject({ kind: "sent", sure: true });
    expect(out.words).toMatch(/thank you for applying/i);
  });

  it("Lever's thanks page: its h3 'Application submitted!'", () => {
    const out = said(real("lever-d-1.html", "https://jobs.lever.co/brightwater/11111111-2222-4333-8444-555555555555/thanks"));
    expect(out).toMatchObject({ kind: "sent", sure: true });
  });

  it("Jobvite's 'Application Sent!' page", () => {
    const out = said(real("jobvite-d-1.html", "https://jobs.jobvite.com/kestrel/job/oAbCdEf1/applyConfirmation"));
    expect(out).toMatchObject({ kind: "sent", sure: true });
    expect(out.words).toMatch(/application sent/i);
  });

  it("Jobvite's duplicateApplication page: 'You've already applied!' counts as applied", () => {
    const out = said(real("jobvite-d-2.html", "https://jobs.jobvite.com/kestrel/job/oAbCdEf1/duplicateApplication"));
    expect(out).toMatchObject({ kind: "sent", sure: true });
  });

  it("Greenhouse's application form: nothing said yet, and its Submit is the final one", () => {
    const doc = real("greenhouse-d-1.html", GH);
    expect(said(doc)).toBeNull();
    const button = [...doc.querySelectorAll("button[type='submit']")].find((b) => /submit application/i.test(b.textContent));
    expect(finalSubmitButton(button)).toBe(button);
    expect(finalSubmitOfForm({ submitter: button, target: button.form })).toBe(button);
    expect(looksLikeApplication(button)).toBe(true);
  });

  it("Greenhouse's form submit never marks the job by itself any more (the confirmation does)", () => {
    const doc = real("greenhouse-d-1.html", GH);
    let marked = 0;
    watchForSubmit({ doc, loc: new URL(GH), isCurrent: () => true, onSubmit: () => marked++ });
    doc.querySelector("form#application-form").dispatchEvent(new doc.defaultView.Event("submit", { bubbles: true, cancelable: true }));
    expect(marked).toBe(0);
  });
});

describe("a dialog drawn inside shadow roots (LinkedIn's Easy Apply)", () => {
  // LinkedIn's Easy Apply dialog sits in a same-origin frame, behind shadow
  // roots (dev.to/maazkhanxo, "Bypassing Shadow DOMs & same-origin iframes:
  // how I solved LinkedIn's massive SDUI update"). No LinkedIn markup is
  // reachable without signing in, so only the shadow-root nesting is built
  // here, with the standard dialog role and LinkedIn's own words.
  const nested = () => {
    const doc = new Window({ url: "https://www.linkedin.com/jobs/view/4000000009/" }).document;
    doc.write("<!doctype html><html><body><main><h1>Platform Engineer</h1></main><div id='outer'></div></body></html>");
    const outer = doc.getElementById("outer").attachShadow({ mode: "open" });
    outer.innerHTML = "<div id='inner'></div>";
    const inner = outer.getElementById("inner").attachShadow({ mode: "open" });
    inner.innerHTML = "<div role='dialog' aria-modal='true'><h2>Apply to Brightwater Analytics</h2><button>Submit application</button></div>";
    return { doc, inner };
  };

  it("finds the dialog two shadow roots deep", () => {
    const { doc } = nested();
    expect(queryDeep(doc, "[role='dialog']")).toHaveLength(1);
  });

  it("reads 'Application sent' there once it shows, never before", () => {
    const { doc, inner } = nested();
    expect(confirmationIn(prominentText(doc, readableText))).toBe("");
    inner.querySelector("[role='dialog']").innerHTML = "<h2>Application sent</h2><p>Your application was sent to Brightwater Analytics!</p>";
    const out = said(doc);
    expect(out).toMatchObject({ kind: "sent", sure: true });
  });
});

describe("the words: tight on purpose", () => {
  it("'Application sent' only as the two words together", () => {
    expect(confirmationIn("Application Sent!")).not.toBe("");
    expect(confirmationIn("Send application")).toBe("");
    expect(confirmationIn("Submit application Sent: 1")).toBe("");
    expect(confirmationIn("Send application sent")).toBe("");
    expect(confirmationIn("Resend application sent")).toBe("");
  });

  it("'already applied' only when the site says you did, never 'if you have'", () => {
    expect(confirmationIn("You've already applied!")).not.toBe("");
    expect(confirmationIn("If you have already applied, sign in to check your status")).toBe("");
    expect(confirmationIn("If you've already applied, we'll be in touch")).toBe("");
    expect(confirmationIn("Once you have applied, you'll get an email")).toBe("");
    expect(confirmationIn("Application form sent to your email for review")).toBe("");
  });
});
