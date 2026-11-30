import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * When you saved a job, or applied: "Applied Nov 29" / "Saved Nov 28"
 * (spec 044). "" when the date is missing or unreadable.
 */
export function savedWhen(job: { applied_at?: string | null; created_at?: string | null }): string {
  const iso = job.applied_at || job.created_at;
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  const day = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${job.applied_at ? "Applied" : "Saved"} ${day}`;
}

/**
 * A saved description as shown: no leading blank space or literal "\n"
 * text (an older save could start with one). Display only; the saved text
 * is left as it is.
 */
export function cleanDescription(text?: string | null): string {
  return (text ?? "").replace(/^(?:\s|\\[nrt])+/, "").trimEnd();
}

/**
 * "$80,299 – $104,389" (yearly) or "$50 – $100 /hr" (hourly).
 * Hourly listings must be labeled — a bare "$50" reads as an annual salary.
 */
export function formatSalary(
  min?: number | null,
  max?: number | null,
  currency?: string | null,
  period?: "yearly" | "hourly" | null,
): string | null {
  const curr = currency ?? "USD";
  const fmt = (n: number) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: curr,
      maximumFractionDigits: 0,
    }).format(n);

  // Ignore non-positive sentinels (Indeed's -1 "no max") so stale rows that
  // still hold one don't render "$80,000 – -$1".
  const lo = min && min > 0 ? min : null;
  const hi = max && max > 0 ? max : null;

  let range: string | null = null;
  if (lo && hi) range = `${fmt(lo)} – ${fmt(hi)}`;
  else if (lo) range = `${fmt(lo)}+`;
  else if (hi) range = `Up to ${fmt(hi)}`;
  if (!range) return null;

  return period === "hourly" ? `${range} /hr` : range;
}
