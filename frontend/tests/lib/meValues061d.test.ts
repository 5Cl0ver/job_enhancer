// Spec 061 PR D: the values Me's rows show, and "Find a setting". Invented data.
import { describe, expect, it } from "vitest";
import { findSettings, SETTINGS_INDEX } from "@/lib/me";
import { emailValue, initialOf, jobCatcherValue, resumesValue, wantsValue } from "@/lib/meValues";
import type { ResumeRecord } from "@/hooks/useAI";
import type { EmailAccount } from "@/hooks/useEmailAccount";
import type { LookingFor } from "@/hooks/useLookingFor";

const resume = (id: string, extra: Partial<ResumeRecord> = {}) =>
  ({ id, filename: `${id}.pdf`, is_active: false, ...extra }) as ResumeRecord;

describe("Me's row values", () => {
  it("Résumés: Main + how many others", () => {
    expect(resumesValue(undefined)).toBeUndefined();
    expect(resumesValue([])).toBe("None yet");
    expect(resumesValue([resume("a", { is_active: true, is_master: true })])).toBe("Main");
    expect(resumesValue([resume("a", { is_master: true, is_active: true }), resume("b"), resume("c")])).toBe("Main + 2");
  });

  it("Job Catcher: the newest version seen, or not added", () => {
    expect(jobCatcherValue([])).toBe("Not added yet");
    expect(
      jobCatcherValue([
        { version: "0.64.0", browser: null, last_seen_at: "2026-12-01T10:00:00Z" },
        { version: "0.65.0", browser: null, last_seen_at: "2026-12-09T10:00:00Z" },
      ]),
    ).toBe("On · 0.65.0");
  });

  it("Email: provider and when it was checked, or what's wrong", () => {
    const now = new Date("2026-12-10T15:00:00");
    const acct = (extra: Partial<EmailAccount>) =>
      ({ email_address: "sam@yahoo.example", provider: "yahoo", status: "connected", last_scan_at: null, ...extra }) as EmailAccount;
    expect(emailValue(null, now)).toBe("Not connected");
    expect(emailValue(acct({}), now)).toBe("Yahoo · not checked yet");
    expect(emailValue(acct({ status: "error" }), now)).toBe("Yahoo · needs you");
    expect(emailValue(acct({ last_scan_at: new Date("2026-12-10T09:14:00").toISOString() }), now)).toMatch(/^Yahoo · checked 9:14$/);
    expect(emailValue(acct({ last_scan_at: new Date("2026-12-08T09:14:00").toISOString() }), now)).toMatch(/^Yahoo · checked Dec 8$/);
  });

  it("What I want: where and pay, or anything", () => {
    expect(wantsValue({ where_words: "Remote", pay_words: "$25+/hr" } as LookingFor)).toBe("Remote · $25+/hr");
    expect(wantsValue({ where_words: null, pay_words: null } as LookingFor)).toBe("Anything, anywhere");
  });

  it("the avatar's initial", () => {
    expect(initialOf("wren Calloway")).toBe("W");
    expect(initialOf("", "kai@example.com")).toBe("K");
    expect(initialOf(null)).toBe("?");
  });
});

describe("Find a setting", () => {
  it("finds by name or by the words people type", () => {
    expect(findSettings("phone")[0].to).toBe("/me/profile#contact");
    expect(findSettings("follow")[0].to).toBe("/me/account#follow-up");
    expect(findSettings("résumé")[0].label).toMatch(/résumé/i);
    expect(findSettings("visa")[0].label).toBe("Work authorization");
    expect(findSettings("")).toEqual([]);
    expect(findSettings("zzzz")).toEqual([]);
  });

  it("every setting opens a page of Me", () => {
    for (const s of SETTINGS_INDEX) expect(s.to).toMatch(/^\/me(\/|#|$)/);
  });
});
