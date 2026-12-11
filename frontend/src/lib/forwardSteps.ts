/**
 * Forward your job emails (spec 070): the steps for each mail app, and the
 * plain words for what last came to the forwarding address. Pure, so the
 * words are tested alone (tests/lib/forwardSteps.test.ts).
 */
import type { EmailForward } from "@/hooks/useEmailAccount";

export type MailApp = "gmail" | "outlook" | "yahoo" | "proton" | "other";

export interface ForwardHow {
  app: MailApp;
  name: string;
  /** Forwarding one email by hand. */
  byHand: string;
  /** Setting a rule so job emails go by themselves (numbered). */
  rule: string[];
  /** One honest line when a rule isn't possible on the free plan. */
  note?: string;
}

const BY_HAND = "Open a job email, press Forward, paste your address in To, and send.";

export const FORWARD_APPS: ForwardHow[] = [
  {
    app: "gmail",
    name: "Gmail",
    byHand: BY_HAND,
    rule: [
      "On a computer, open Gmail's Settings (the gear) → See all settings → Forwarding and POP/IMAP.",
      "Press Add a forwarding address and paste your address. Gmail sends a code: it shows up here within a minute.",
      "Type the code in Gmail and press Verify. Leave forwarding itself off.",
      "Search for your job emails (for example: application OR interview OR offer), open the search options, press Create filter, tick Forward it to, and pick your address.",
    ],
  },
  {
    app: "outlook",
    name: "Outlook / Hotmail",
    byHand: BY_HAND,
    rule: [
      "In Outlook on the web, open Settings → Mail → Rules → Add new rule.",
      "Add a condition, for example Subject includes “application”, “interview” or “offer”.",
      "Add the action Forward to, paste your address, and save.",
    ],
  },
  {
    app: "yahoo",
    name: "Yahoo",
    byHand: BY_HAND,
    rule: [],
    note: "Yahoo forwards by itself only on Yahoo Mail Plus. Forward by hand, or connect Yahoo with an app password and the app reads job emails by itself.",
  },
  {
    app: "proton",
    name: "Proton",
    byHand: BY_HAND,
    rule: [
      "On a paid Proton plan: Settings → All settings → Proton Mail → Forward emails → Add forwarding rule.",
      "Paste your address and add a condition, for example Subject contains “application”.",
    ],
    note: "On the free plan, forward by hand.",
  },
  {
    app: "other",
    name: "Other",
    byHand: BY_HAND,
    rule: ["Look in your email's settings for Rules or Filters with a Forward to action, and paste your address."],
  },
];

/** What became of the last email, in a few words. */
export function resultText(result: EmailForward["last_result"]): string {
  switch (result) {
    case "update":
      return "it was about your jobs";
    case "nothing_new":
      return "nothing about your jobs in it";
    case "duplicate":
      return "already had it";
    case "no_text":
      return "no text the app could read";
    case "confirmation":
      return "a code to confirm the address";
    default:
      return "";
  }
}

/** "Last email received: Today, 9:14 AM · it was about your jobs", or the
 * waiting line before any came. */
export function lastReceivedText(fwd: Pick<EmailForward, "last_received_at" | "last_result">, when: (iso: string) => string): string {
  if (!fwd.last_received_at) return "No email yet. Forward one job email to try it.";
  const what = resultText(fwd.last_result);
  return `Last email received: ${when(fwd.last_received_at)}${what ? ` · ${what}` : ""}`;
}

/** Gmail's own forwarding-confirm page, exactly (no other google.com site):
 * the server only keeps such a link; the card checks again. */
export function confirmLinkOk(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === "https:" &&
      (u.hostname === "mail-settings.google.com" || u.hostname === "mail.google.com") &&
      u.port === "" &&
      u.username === "" &&
      /^\/mail(\/u\/\d+)?\/vf-/.test(u.pathname)
    );
  } catch {
    return false;
  }
}
