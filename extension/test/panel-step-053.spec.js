// Spec 053: the panel always matches the page. A step is its address plus the
// site's own current-step name; Workday draws its steps in place at the same
// address, so only its progress bar says the step changed. The bar's markup
// (an <ol data-automation-id="progressBar"> whose current <li> is
// data-automation-id="progressBarActiveStep", "current step 2 of 4 My
// Information") is Workday's own as public open-source Workday autofill tools
// read it: github.com/andrewmillercode/Autofill-Jobs
// (src/public/contentScripts/workday.js) and
// github.com/Abhinav-Reddy-k/workday-copilot (utils/progressUtils.ts).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { createStepWatch, sameStep, stepOf } from "../src/autofill/pageStep.js";
import { createSession } from "../src/autofill/session.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";

const here = dirname(fileURLToPath(import.meta.url));
const URL_ = "https://tidewell.wd1.myworkdayjobs.com/en-US/Careers/job/Remote/Analyst_R-100/apply/applyManually";

function lab() {
  const html = readFileSync(join(here, "lab", "workday-steps-053.html"), "utf8").replace(/<script[\s\S]*?<\/script>/gi, "");
  const win = new Window({ url: URL_ });
  win.document.write(html);
  return win.document;
}

/** Workday's Save and Continue, as the lab page's own script does it. */
function nextStep(doc, { loading = false } = {}) {
  const active = doc.getElementById("active");
  active.textContent = "";
  doc.getElementById("step").innerHTML = "<p>Loading…</p>";
  if (loading) return;
  active.setAttribute("data-automation-id", "progressBarCompletedStep");
  const next = doc.getElementById("next-step");
  next.setAttribute("data-automation-id", "progressBarActiveStep");
  next.textContent = "current step 3 of 4 My Experience";
  doc.getElementById("step").innerHTML = '<h2>My Experience</h2><label for="why">Why us?</label><textarea id="why"></textarea>';
}

describe("which step is on show", () => {
  it("the site's own step name, never 'step 2 of 4'", () => {
    expect(stepOf(URL_, lab())).toEqual({ href: URL_, name: "My Information" });
  });

  it("Save and Continue at the same address is another step; a moment of loading is not", () => {
    const doc = lab();
    const onChange = vi.fn();
    const watch = createStepWatch({ read: () => stepOf(URL_, doc), onChange });
    expect(watch.tick()).toBe(false); // the first look
    nextStep(doc, { loading: true });
    expect(watch.tick()).toBe(false); // the bar empty for a moment: still My Information
    nextStep(doc);
    expect(watch.tick()).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][1].name).toBe("My Experience");
    expect(watch.tick()).toBe(false);
  });

  it("another address is another step, with or without a name", () => {
    expect(sameStep({ href: "a", name: "" }, { href: "b", name: "" })).toBe(false);
    expect(sameStep({ href: "a", name: "X" }, { href: "a", name: "" })).toBe(true);
    expect(sameStep({ href: "a", name: "X" }, { href: "a", name: "Y" })).toBe(false);
  });
});

describe("a new step drops the last step's review", () => {
  it("'Address Line 1' to check on My Information is gone on My Experience", async () => {
    const doc = lab();
    const session = createSession({ doc, send: vi.fn(async () => ({})), visible: () => true });
    const PROFILE = { first_name: "Wren", last_name: "Calloway", address_line1: "12 Ferry Lane", city: "Harborview", state: "OR", country: "United States" };
    const copy = { values: profileValues(PROFILE, "wren@example.com", new Date("2026-12-01T12:00:00")), answers: [], history: { work: [] } };
    await session.fillKnown(copy, {});
    const before = session.report();
    expect(before.entries.map((e) => e.label)).toContain("First Name");
    expect(before.check.map((c) => c.label)).toContain("Address Line 1");

    nextStep(doc);
    session.newStep();
    const after = session.report();
    expect(after.entries).toEqual([]);
    expect(after.check).toEqual([]);
    expect(after.need_you).toEqual([]);
  });
});
