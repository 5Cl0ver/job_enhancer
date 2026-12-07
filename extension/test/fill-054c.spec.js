// Spec 054 PR C: the pure rules behind filling and knowing the job, from the
// 0.59.0 tester's real pages (the private recordings in test/real-private/
// are read when present; the markup below is cut from them with every name
// replaced). Invented applicant, companies and addresses only.
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { normalizeQuestion } from "../src/autofill/classify/answers.js";
import { jobValues } from "../src/autofill/classify/jobHistory.js";
import { HEARD_NOTE, gate } from "../src/autofill/classify/precedence.js";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { failureIn, submitOutcome, withoutTimeoutWarnings } from "../src/autofill/applied.js";
import { errorOnPage } from "../src/autofill/applyPage.js";
import { HEARD_CHECK, phoneTypePick, resolve } from "../src/autofill/resolve.js";
import { legalInPreferredBox, taughtDecision } from "../src/autofill/session.js";
import { CARRY_MS, carriedJob, memoAfter, memoLasts } from "../panel/src/lib/context.ts";

const here = dirname(fileURLToPath(import.meta.url));
const PRIVATE = join(here, "real-private");
const PROFILE = { first_name: "Wren", preferred_name: "Ren", last_name: "Calloway", phone: "555-010-4477", city: "Harborview", state: "OR", country: "United States", how_heard: "LinkedIn" };
const values = (p = PROFILE) => profileValues(p, "wren@example.com", new Date("2026-12-06T12:00:00"));
const copyOf = (extra = {}) => ({ values: values(), answers: [], ...extra });
const field = (question, kind = "text", extra = {}) => ({ question, kind, options: [], hints: {}, key: normalizeQuestion(question), ...extra });
const opts = (...labels) => labels.map((label) => ({ label }));
const recording = (prefix) => {
  if (!existsSync(PRIVATE)) return null;
  const f = readdirSync(PRIVATE).find((n) => n.startsWith(prefix) && n.endsWith(".json"));
  return f ? JSON.parse(readFileSync(join(PRIVATE, f), "utf8")) : null;
};
const docOf = (html) => {
  const win = new Window();
  win.document.write(html);
  return win.document;
};

describe("C6: a phone extension is never a remembered or taught one", () => {
  // Workday's own box (its real id and name, the tester's Workday page).
  const ext = field("Phone Extension", "text", { hints: { id: "phoneNumber--extension", name: "extension", type: "text" } });

  it("a remembered '1234' is left empty, quietly (the box is optional)", () => {
    const d = resolve(ext, copyOf({ answers: [{ question_key: "phone extension", answer: "1234" }] }));
    expect(d.values).toBeUndefined();
    expect(d).toMatchObject({ skip: "unknown", quiet: true });
  });

  it("a taught one is never put back either (the same last look)", () => {
    const d = gate(ext, copyOf(), taughtDecision(ext, { answer: "1234" }, copyOf()));
    expect(d.values).toBeUndefined();
    expect(d.skip).toBe("unknown");
  });

  it("the tester's page: its extension box held a saved answer (the source of '1234')", () => {
    const rec = recording("1204-190055");
    if (!rec) return; // private recording not here (CI)
    const box = rec.frames[0].boxes.find((b) => b.hints?.id === "phoneNumber--extension");
    expect(box.decision).toBe("would fill: learned");
    expect(rec.frames[0].html).toMatch(/id="phoneNumber--extension"[^>]*value="\[ANSWER\]"/);
  });
});

describe("C8: how did you hear is never a saved answer", () => {
  const heard = field("How Did You Hear About Us?", "combobox");

  it("a saved answer is neither filled nor offered; the profile's own is 'check this' (spec 057); the job's board first", () => {
    const answers = [{ question_key: "@how_heard", answer: "Job Board > Social Sites" }];
    expect(resolve(heard, copyOf({ answers }))).toMatchObject({ values: ["LinkedIn"], source: "profile", check: HEARD_CHECK });
    const d = resolve(heard, copyOf({ answers, values: values({ ...PROFILE, how_heard: "" }) }));
    expect(d).toMatchObject({ skip: "unknown", note: HEARD_NOTE });
    expect(d.offer).toBeUndefined();
    expect(resolve(heard, copyOf({ foundOn: "Indeed" })).values).toEqual(["Indeed"]);
  });

  it("a taught answer for the box is stopped by the gate", () => {
    const d = gate(heard, copyOf(), { values: ["Social Sites"], source: "learned" });
    expect(d).toMatchObject({ skip: "unknown", key: "how_heard", note: HEARD_NOTE });
  });
});

describe("C5: the preferred name's box", () => {
  it("holding the legal first name (Workday copies it on the tick) is the preferred name's to fix", () => {
    expect(legalInPreferredBox("Wren", copyOf())).toBe(true);
    expect(legalInPreferredBox("wren ", copyOf())).toBe(true);
    expect(legalInPreferredBox("Ren", copyOf())).toBe(false);
  });

  it("never when the profile has no preferred name (the legal one stands in)", () => {
    expect(legalInPreferredBox("Wren", { values: values({ ...PROFILE, preferred_name: "" }) })).toBe(false);
  });
});

describe("C7: Phone Device Type", () => {
  it("the one personal mobile choice, never a work line", () => {
    expect(phoneTypePick(opts("Home", "Home Cellular", "Work", "Work Cellular"))).toBe(1);
    expect(phoneTypePick(opts("Landline", "Mobile"))).toBe(1);
    expect(phoneTypePick(opts("Cell Phone", "Mobile"))).toBe(-1); // two: the user's
    expect(phoneTypePick(opts("Home", "Work"))).toBe(-1);
  });

  it("a drawn list gets the pick; a list with no mobile is left with why", () => {
    const listed = resolve(field("Phone Device Type", "select", { options: opts("Home", "Home Cellular", "Work Cellular") }), copyOf());
    expect(listed).toMatchObject({ values: ["Home Cellular"], key: "phone_type" });
    const drawn = resolve(field("Phone Device Type", "combobox"), copyOf());
    expect(drawn.pick(opts("Home", "Home Cellular", "Work Cellular"))).toBe(1);
    const none = resolve(field("Phone Device Type", "select", { options: opts("Home", "Work") }), copyOf());
    expect(none).toMatchObject({ skip: "unknown", key: "phone_type" });
    expect(none.note).toMatch(/mobile/);
  });

  // Spec 056 D2: the profile's phone type picks the line.
  it("a home phone picks the home line, never a cell; a work phone the work line", () => {
    const workday = opts("Home Cellular", "Home Landline", "Work Cellular", "Work Landline");
    expect(phoneTypePick(workday, "home")).toBe(1);
    expect(phoneTypePick(workday, "work")).toBe(3);
    expect(phoneTypePick(workday, "mobile")).toBe(0);
    expect(phoneTypePick(opts("Mobile", "Work Cellular"), "work")).toBe(1); // the one work line
    expect(phoneTypePick(opts("Mobile", "Home Cellular"), "home")).toBe(-1); // no home line: the user's
  });

  it("the profile's type reaches the box: a list's line, or a typed box's word", () => {
    const work = { ...PROFILE, phone_type: "work" };
    const listed = resolve(field("Phone Device Type", "select", { options: opts("Home Cellular", "Work Landline") }), { ...copyOf(), values: values(work) });
    expect(listed).toMatchObject({ values: ["Work Landline"], key: "phone_type" });
    const home = { ...PROFILE, phone_type: "home" };
    const none = resolve(field("Phone Device Type", "select", { options: opts("Mobile", "Work") }), { ...copyOf(), values: values(home) });
    expect(none).toMatchObject({ skip: "unknown", key: "phone_type" });
    expect(none.note).toMatch(/home phone/);
    expect(values(home).phone_type).toEqual(["Home", "Landline"]);
    expect(values({ ...PROFILE, phone_type: null }).phone_type).toEqual(["Mobile", "Cell"]);
  });
});

describe("C10: a past job's dates in month / day / year boxes (iCIMS)", () => {
  const job = { start_month: 6, start_year: 2022, end_month: 2, end_year: 2023, current: false };
  it("the day box gets the month's first day, never the month and year", () => {
    expect(jobValues("start", job, field("Start Date Day", "select"))).toEqual(["1", "01"]);
    expect(jobValues("end", job, field("End Date Month", "select"))).toEqual(["February", "02", "2"]);
    expect(jobValues("end", job, field("End Date Year", "text"))).toEqual(["2023"]);
  });
  it("no month on the résumé: no day either", () => {
    expect(jobValues("start", { ...job, start_month: null }, field("Start Date Day", "select"))).toEqual([]);
  });
});

describe("C12: a sign-out warning is never a failed Submit", () => {
  // iCIMS' own banner (its real markup, the tester's step 2 page).
  const BANNER =
    '<div id="timeoutWarningSection" aria-describedby="logoutErrorMessage" role="alert" class="iCIMS_Portal_Popup "> <div id="logoutErrorMessage" class="iCIMS_Message iCIMS_ErrorMessage"> <span id="sessiontTimeoutMsg">You will be logged out in <span id="timeoutSeconds" aria-live="polite">60</span> seconds due to inactivity.</span> </div> <div class="iCIMS_buttonContainer"> <input type="button" id="keepMeAliveButton" class="iCIMS_Button iCIMS_PrimaryButton" value="Keep me logged in"></div></div>';

  it("iCIMS' inactivity banner, shown after a step's Submit: no error", () => {
    const doc = docOf(`<main><h1>Questions</h1>${BANNER}</main>`);
    const alert = errorOnPage(doc);
    expect(alert).toMatch(/logged out/);
    expect(failureIn({ alert, errorText: doc.body.textContent })).toBe("");
    expect(submitOutcome({ text: "", errorText: doc.body.textContent, alert, before: {} })).toBeNull();
  });

  it("a real failure beside it still counts", () => {
    expect(failureIn({ alert: "You will be logged out in 60 seconds due to inactivity. Unable to submit your application." })).toBe("Unable to submit your application.");
    expect(withoutTimeoutWarnings("Are you still there? Something went wrong")).toBe("Something went wrong");
  });

  it("the tester's step 2 page: its banner says nothing about a Submit", () => {
    const rec = recording("1204-210556");
    if (!rec) return; // private recording not here (CI)
    const frame = rec.frames.find((f) => f.html.includes("timeoutWarningSection"));
    const doc = docOf(frame.html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, ""));
    const banner = doc.getElementById("timeoutWarningSection");
    expect(banner?.getAttribute("role")).toBe("alert");
    expect(failureIn({ alert: banner.textContent, errorText: doc.body.textContent })).toBe("");
  });
});

describe("C11: after a sign-in on the same site, the tab keeps the job it knew", () => {
  const job = { id: "j1", job_listing_id: "l1", title: "Help Desk Technician", company: "Brightfold Labs", location: "Harborview, OR", url: "https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=0000-aaaa&jobId=12345", applied: false };
  const at = Date.UTC(2026, 11, 6, 12);
  // ADP's own two addresses (the tester's pages): the job, then its code check's landing.
  const before = { url: "https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=0000-aaaa&jobId=12345", jobId: "j1", at };
  const after = "https://workforcenow.adp.com/mascsr/applicant/mdf/recruitment/postLogin.html";

  it("ADP's postLogin page keeps the job", () => {
    expect(carriedJob(before, after, [job], [], at + 60_000)?.id).toBe("j1");
  });

  it("never on another site, after a while, for a job the user said it isn't, or once a page names another posting", () => {
    expect(carriedJob(before, "https://careers.example.com/apply/step2", [job], [], at + 60_000)).toBeNull();
    expect(carriedJob(before, after, [job], [], at + CARRY_MS + 1)).toBeNull();
    expect(carriedJob(before, after, [job], ["j1"], at + 60_000)).toBeNull();
    const wd = { url: "https://brightfold.wd1.myworkdayjobs.com/en-US/External/job/Harborview-OR/Help-Desk-Technician_JR0001234/apply", jobId: "j1", at };
    expect(carriedJob(wd, "https://brightfold.wd1.myworkdayjobs.com/en-US/External/job/Harborview-OR/Field-Technician_JR0009999/apply", [job], [], at + 60_000)).toBeNull();
    // Workday's sign-in hop, then the same posting's apply step: kept.
    expect(carriedJob(wd, "https://brightfold.wd1.myworkdayjobs.com/en-US/External/job/Harborview-OR/Help-Desk-Technician_JR0001234/apply/applyManually", [job], [], at + 60_000)?.id).toBe("j1");
  });

  it("a shared host's other company, or another posting there, is never the job (review)", () => {
    const adp = (q) => `https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?${q}`;
    // ADP: another company's cid; the same company's other jobId.
    expect(carriedJob(before, adp("cid=0000-bbbb&jobId=12345"), [job], [], at + 60_000)).toBeNull();
    expect(carriedJob(before, adp("cid=0000-aaaa&jobId=777"), [job], [], at + 60_000)).toBeNull();
    // Paycom: another company's client key.
    const paycom = (k) => `https://www.paycomonline.net/v4/ats/web.php/jobs/ViewJobDetails?job=111&clientkey=${k}`;
    expect(carriedJob({ url: paycom("ABC"), jobId: "j1", at }, paycom("XYZ"), [job], [], at + 60_000)).toBeNull();
    // A page naming the same posting still carries.
    expect(carriedJob(before, adp("cid=0000-aaaa&jobId=12345"), [job], [], at + 60_000)?.id).toBe("j1");
  });

  it("only a direct match is remembered: a carried one never extends the window", () => {
    expect(memoAfter(null, before.url, job, at)).toEqual({ url: before.url, jobId: "j1", at });
    // On postLogin the job is carried (no direct match): nothing new written.
    expect(memoAfter(before, after, null, at + 60_000)).toBeNull();
    expect(carriedJob(before, after, [job], [], at + CARRY_MS + 1)).toBeNull();
    // The same direct match on the same page: nothing to write.
    expect(memoAfter(before, before.url, job, at + 60_000)).toBeNull();
  });

  // One tab moving page to page: what it remembers, then what it carries.
  const walk = (pages) => {
    let memo = null;
    let carried = null;
    for (const [i, { url, direct }] of pages.entries()) {
      const t = at + i * 60_000;
      carried = direct ? null : carriedJob(memo, url, [job], [], t);
      const next = memoAfter(memo, url, direct, t);
      if (next) memo = next;
      else if (memo && !memoLasts(memo, url, direct, t)) memo = null;
    }
    return carried;
  };

  it("X's job, then Y's posting, then Y's sign-in landing: never X's job (review)", () => {
    const yPosting = "https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=0000-bbbb&jobId=555";
    expect(walk([{ url: before.url, direct: job }, { url: yPosting, direct: null }, { url: after, direct: null }])).toBeNull();
    // Workday: another posting of the same company, then a step with no posting of its own.
    const wd = (p) => `https://brightfold.wd1.myworkdayjobs.com/en-US/External/${p}`;
    expect(
      walk([
        { url: wd("job/Harborview-OR/Help-Desk-Technician_JR0001234/apply"), direct: job },
        { url: wd("job/Harborview-OR/Field-Technician_JR0009999/apply"), direct: null },
        { url: wd("apply/userHome"), direct: null },
      ]),
    ).toBeNull();
  });

  it("X's job, then X's own sign-in landing: still X's job", () => {
    expect(walk([{ url: before.url, direct: job }, { url: after, direct: null }])?.id).toBe("j1");
  });

  it("the tester's ADP pages: from the pre-login form to Personal Information", () => {
    const a = recording("1204-212703");
    const b = recording("1204-213223");
    if (!a || !b) return; // private recordings not here (CI)
    expect(carriedJob({ url: a.url, jobId: "j1", at }, b.url, [job], [], at + 60_000)?.id).toBe("j1");
  });
});

describe("C8 (review): how-heard is filled only with where the job was found", () => {
  it("a profile-sourced value that isn't resolve's own how-heard answer is stopped too", () => {
    const heard = field("How did you hear about us?", "select", { options: opts("LinkedIn", "Indeed") });
    expect(gate(heard, copyOf(), { values: ["LinkedIn"], source: "profile", key: "how_heard" })).toMatchObject({ skip: "unknown", key: "how_heard" });
    expect(gate(heard, copyOf({ foundOn: "Indeed" }), { values: ["Indeed"], source: "profile", key: "how_heard", heard: true })).toMatchObject({ values: ["Indeed"] });
    expect(gate(heard, copyOf(), { values: ["Indeed"], source: "learned", key: "how_heard", heard: true })).toMatchObject({ skip: "unknown" });
  });
});
