/**
 * What each row in Me says it's set to now (spec 061, US6: "Main + 2",
 * "On · 0.65.0", "Yahoo · checked 9:14"). Pure, so each one is tested.
 * Undefined while it's still loading: the row shows nothing rather than a
 * wrong value.
 */
import type { ResumeRecord } from "@/hooks/useAI";
import type { EmailAccount, EmailForward } from "@/hooks/useEmailAccount";
import type { JobCatcherInstall } from "@/hooks/useJobCatcher";
import type { LookingFor } from "@/hooks/useLookingFor";
import type { ApplicationProfile } from "@/hooks/useApplicationProfile";
import { mainResume, ownResumes } from "@/lib/resumeChoice";

export function profileValue(p: ApplicationProfile | null | undefined): string | undefined {
  if (p === undefined) return undefined;
  const place = [p?.city, p?.state].filter(Boolean).join(", ");
  return place || (p?.first_name ? "Add your address" : "Add your details");
}

export function wantsValue(lf: LookingFor | undefined): string | undefined {
  if (!lf) return undefined;
  const parts = [lf.where_words, lf.pay_words].filter((x): x is string => !!x && !!x.trim());
  return parts.length ? parts.join(" · ") : "Anything, anywhere";
}

export function answersValue(count: number | undefined): string | undefined {
  if (count === undefined) return undefined;
  return count ? `${count} kept` : "None yet";
}

export function resumesValue(rows: ResumeRecord[] | undefined): string | undefined {
  if (!rows) return undefined;
  const own = ownResumes(rows);
  if (!own.length) return "None yet";
  const others = own.length - (mainResume(own) ? 1 : 0);
  return mainResume(own) ? (others ? `Main + ${others}` : "Main") : `${own.length}`;
}

export function lettersValue(count: number | undefined): string | undefined {
  if (count === undefined) return undefined;
  return count ? String(count) : "None yet";
}

/** "On · 0.65.0" when a Job Catcher said hello on this account. */
export function jobCatcherValue(installs: JobCatcherInstall[] | undefined): string | undefined {
  if (!installs) return undefined;
  if (!installs.length) return "Not added yet";
  const latest = [...installs].sort((a, b) => b.last_seen_at.localeCompare(a.last_seen_at))[0];
  return `On · ${latest.version}`;
}

const PROVIDERS: Record<string, string> = { yahoo: "Yahoo", gmail: "Gmail", outlook: "Outlook", icloud: "iCloud", aol: "AOL" };

/** "Yahoo · checked 9:14" (today), "… checked Dec 8" (before), or what's wrong. */
/** Forwarding only, no inbox (spec 070): "Forwarding · last email Dec 8". */
export function forwardValue(fwd: Pick<EmailForward, "last_received_at">, now = new Date()): string {
  if (!fwd.last_received_at) return "Forwarding · no email yet";
  const at = new Date(fwd.last_received_at);
  const when =
    at.toDateString() === now.toDateString()
      ? "today"
      : at.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `Forwarding · last email ${when}`;
}

export function emailValue(account: EmailAccount | null | undefined, now = new Date()): string | undefined {
  if (account === undefined) return undefined;
  if (!account || !account.email_address) return "Not connected";
  const name = PROVIDERS[account.provider?.toLowerCase()] ?? account.email_address.split("@")[1] ?? "Email";
  if (account.status === "error") return `${name} · needs you`;
  if (!account.last_scan_at) return `${name} · not checked yet`;
  const at = new Date(account.last_scan_at);
  const sameDay = at.toDateString() === now.toDateString();
  const when = sameDay
    ? at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/i, "")
    : at.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${name} · checked ${when}`;
}

/** The first letter of the name, for the round avatar. */
export function initialOf(name: string | null | undefined, email?: string | null): string {
  const from = (name || email || "?").trim();
  return (from[0] ?? "?").toUpperCase();
}
