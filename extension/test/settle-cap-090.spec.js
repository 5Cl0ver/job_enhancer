// @vitest-environment happy-dom
// Spec 090 FR-303: the after-fill re-check is short. A page that keeps
// emptying its boxes never holds "Checking what stuck…" for 25 s: the
// re-typing stops at the limit and the rest are judged as they are (listed
// to check). Made-up form and applicant.
import { describe, expect, it, vi } from "vitest";
import { profileValues } from "../src/autofill/classify/profileKeys.js";
import { RETYPE_BUDGET_MS, RETYPE_TRUSTED_MAX, createSession } from "../src/autofill/session.js";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const PROFILE = { first_name: "Marisol", last_name: "Okafor", phone: "503-555-0188", city: "Fernwick", postal_code: "97999", address_line1: "123 Main St" };
const copy = () => ({ values: profileValues(PROFILE, "marisol.okafor@example.com"), answers: [], site: "careers.example" });

describe("the re-check has a limit (FR-303)", () => {
  it("is about 5 s, and Chrome's own keys type at most about 40 characters", () => {
    expect(RETYPE_BUDGET_MS).toBeLessThanOrEqual(5000);
    expect(RETYPE_TRUSTED_MAX).toBeLessThanOrEqual(40);
  });

  it("a page that keeps emptying every box: the re-check stops at the limit", async () => {
    const doc = parse(
      `<form>${["fn:First name", "ln:Last name", "ph:Phone", "ci:City", "zp:Zip", "st:Street address"].map((p) => {
        const [id, label] = p.split(":");
        return `<label for="${id}">${label}</label><input id="${id}">`;
      }).join("")}</form>`,
    );
    // Every box is emptied when it's left, typed or not.
    for (const el of doc.querySelectorAll("input")) el.addEventListener("blur", () => (el.value = ""));
    const s = createSession({ doc, send: vi.fn(async () => ({ ok: true })), visible: () => true });
    await s.fillKnown(copy());
    // A clock that jumps 3 s at every look: only the first box or two are typed again.
    let t = 0;
    const clock = () => (t += 3000);
    const started = Date.now();
    await s.verifySettled({ retype: true, wait: 0, clock });
    const typedAgain = s.fillOutcomes().filter((b) => b.method === "typed").length;
    expect(typedAgain).toBeLessThan(6);
    expect(Date.now() - started).toBeLessThan(RETYPE_BUDGET_MS + 3000);
  });
});
