// @vitest-environment happy-dom
// Spec 052: which saved job an application page is (a Workday page whose
// tab title doesn't name the job), and what a site says after the user's
// own Submit (sent, or an error). Invented companies, titles and ids.
import { afterEach, describe, expect, it, vi } from "vitest";
import { bestJobMatch, titleCore } from "../panel/src/lib/context.ts";
import { confirmationIn } from "../src/autofill/applyPage.js";
import { namesJob, submitErrorIn, submitOutcome } from "../src/autofill/applied.js";
import { watchSubmits } from "../src/autofill/submitWatch.js";

const WD = "https://northwind.wd5.myworkdayjobs.com/en-US/External/job/Portland-OR/Applications-Developer-II_JR-1001";
const job = (over) => ({ id: "j1", job_listing_id: "l1", title: "Applications Developer II", company: "Northwind Traders Inc", location: "Portland, OR", url: "https://www.linkedin.com/jobs/view/4000000001/", applied: false, ...over });

describe("bestJobMatch: a Workday application and the same job saved from a board", () => {
  it("is matched by the title in its address and the company it names", () => {
    for (const url of [`${WD}/apply/autofillWithResume`, `${WD}/apply/signIn`, WD]) {
      expect(bestJobMatch({ url, title: "Workday" }, [job()])?.id).toBe("j1");
    }
  });

  it("matches a saved title with extras (Hybrid, the requisition id)", () => {
    const saved = job({ title: "Applications Developer II (Hybrid) - JR-1001" });
    expect(bestJobMatch({ url: `${WD}/apply`, title: "Careers" }, [saved])?.id).toBe("j1");
  });

  it("never matches another title, another company, or another Workday posting", () => {
    const page = { url: `${WD}/apply`, title: "Careers" };
    expect(bestJobMatch(page, [job({ title: "Applications Developer I" })])).toBeNull();
    expect(bestJobMatch(page, [job({ company: "Southwind Partners" })])).toBeNull();
    // Saved from this same Workday site, but another requisition: another job.
    const other = job({ url: "https://northwind.wd5.myworkdayjobs.com/en-US/External/job/Remote/Applications-Developer-II_JR-2002" });
    expect(bestJobMatch(page, [other])).toBeNull();
  });

  it("never guesses between two different saved jobs that fit", () => {
    const page = { url: `${WD}/apply`, title: "Careers" };
    const two = [job(), job({ id: "j2", location: "Salem, OR", url: "https://www.linkedin.com/jobs/view/4000000002/" })];
    expect(bestJobMatch(page, two)).toBeNull();
    // The same job saved twice (same place): either is this page.
    const twice = [job(), job({ id: "j2", url: "https://www.linkedin.com/jobs/view/4000000002/" })];
    expect(["j1", "j2"]).toContain(bestJobMatch(page, twice)?.id);
  });

  it("titleCore drops only the extras", () => {
    expect(titleCore("Applications Developer II (Hybrid)")).toBe("applications developer ii");
    expect(titleCore("Data Analyst - R12345")).toBe("data analyst");
    expect(titleCore("Engineer 2")).toBe("engineer 2");
  });
});

describe("what a site says after Submit", () => {
  it.each([
    ["Successfully Applied to Data Analyst (R-1001) Your application has been sent. Thank you!"],
    ["Application sent Your application was sent to Brightwater Analytics!"],
    ["Thank you for submitting your application. We will be in touch."],
    ["Thanks for applying! We have received your application."],
  ])("a confirmation: %s", (text) => {
    expect(confirmationIn(text)).not.toBe("");
    expect(submitOutcome({ text })?.kind).toBe("sent");
  });

  it.each([
    ["Unable to authenticate request", "Unable to authenticate request"],
    ["Oops! Something went wrong. Please try again later.", "Something went wrong"],
    ["We could not submit your application at this time.", "We could not submit your"],
    ["Your session has expired. Sign in again.", "Your session has expired"],
  ])("an error: %s", (text, want) => {
    expect(submitErrorIn(text)).toBe(want);
    expect(submitOutcome({ text })).toEqual({ kind: "error", error: want });
  });

  it("an alert on the page is an error in its own words, without an email or a phone", () => {
    expect(submitOutcome({ text: "", alert: "Write to help@example.com or 555-010-2000" })).toEqual({ kind: "error", error: "Write to … or …" });
  });

  it("nothing new said: no verdict; what was there before the press never counts", () => {
    expect(submitOutcome({ text: "Tell us about yourself" })).toBeNull();
    expect(submitOutcome({ text: "Something went wrong", before: { error: "Something went wrong" } })).toBeNull();
    const words = confirmationIn("Thank you for applying");
    expect(submitOutcome({ text: "Thank you for applying", before: { words } })).toBeNull();
  });

  it("a confirmation wins over an error on the same page", () => {
    expect(submitOutcome({ text: "Thank you for applying. Something went wrong? Contact us." })?.kind).toBe("sent");
  });

  it("never a confirmation in a page's ordinary words", () => {
    for (const text of ["Thank you for your interest in Northwind", "Submit application", "Review your application before you send it"]) {
      expect(submitOutcome({ text })).toBeNull();
    }
  });

  it("namesJob: the confirmation names the job's title, whole words", () => {
    expect(namesJob("Successfully Applied to Data Analyst (R-1001)", "Data Analyst")).toBe(true);
    expect(namesJob("Successfully Applied to Data Analysts", "Data Analyst")).toBe(false);
    expect(namesJob("Thank you for applying", "Data Analyst")).toBe(false);
  });
});

describe("watchSubmits: the page side", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  function setup(html, recent = false) {
    document.body.innerHTML = html;
    const sent = [];
    const send = vi.fn(async (msg) => {
      sent.push(msg);
      if (msg.type === "submitRecent") return { ok: true, pressed: recent };
      return { ok: true };
    });
    const w = watchSubmits({ send, isCurrent: () => true, lookMs: 10, watchMs: 500 });
    return { sent, stop: w.stop };
  }
  const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));

  it("a final Submit, then the site's confirmation: reported once", async () => {
    const { sent, stop } = setup('<main><p id="msg"></p><button type="button" id="go">Submit Application</button></main>');
    document.getElementById("go").click();
    await settle();
    expect(sent.map((m) => m.type)).toContain("submitPressed");
    document.getElementById("msg").textContent = "Your application has been sent. Thank you!";
    await settle(100);
    const done = sent.filter((m) => m.type === "appliedConfirmed");
    expect(done).toHaveLength(1);
    expect(done[0].words).toMatch(/application has been sent/i);
    stop();
  });

  it("an error instead: reported as an error, never as sent", async () => {
    const { sent, stop } = setup('<main><div id="msg"></div><button type="button" id="go">Submit</button></main>');
    document.getElementById("go").click();
    await settle();
    document.getElementById("msg").textContent = "Unable to authenticate request";
    await settle(100);
    expect(sent.filter((m) => m.type === "appliedConfirmed")).toHaveLength(0);
    expect(sent.find((m) => m.type === "submitFailed")?.error).toBe("Unable to authenticate request");
    stop();
  });

  it("a step button, or a sign-in's Submit, is never a final Submit", async () => {
    const { sent, stop } = setup('<main><button type="button" id="next">Next</button><form><input type="password"><button type="button" id="in">Submit</button></form></main>');
    document.getElementById("next").click();
    document.getElementById("in").click();
    await settle();
    expect(sent.filter((m) => m.type === "submitPressed")).toHaveLength(0);
    stop();
  });

  it("the page after a Submit in this tab: its confirmation counts", async () => {
    const { sent, stop } = setup("<main><h1>Successfully Applied to Data Analyst (R-1001)</h1></main>", true);
    await settle(100);
    expect(sent.filter((m) => m.type === "appliedConfirmed")).toHaveLength(1);
    stop();
  });

  it("a page with no Submit before it: a confirmation there is never reported", async () => {
    const { sent, stop } = setup("<main><h1>Thank you for applying</h1></main>", false);
    await settle(100);
    expect(sent.filter((m) => m.type === "appliedConfirmed")).toHaveLength(0);
    stop();
  });
});
