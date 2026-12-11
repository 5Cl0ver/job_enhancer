/**
 * Is the posting still open? (spec 070 B), pure. The server checks a saved
 * job's link (on "Check again", and once a day for jobs not applied to yet)
 * and says "open", "closed" or "unknown"; closed only on a strong signal (a
 * site's own "job not found", its job API, a 404 from an applicant system).
 * Unit-tested in tests/lib/postingCheck070.test.ts.
 */
import { serverDate } from "@/lib/dates";
import type { SavedJob } from "@/types/api";

/** The posting looked closed at its last check. */
export function postingClosed(sj: Pick<SavedJob, "posting_status"> | null | undefined): boolean {
  return sj?.posting_status === "closed";
}

/** "Dec 10, 3:14 PM" (the year too when it isn't this year's). */
export function checkedWhen(iso: string | null | undefined, now: Date = new Date()): string {
  const d = serverDate(iso);
  if (!d) return "";
  const day = d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `${day}, ${time}`;
}

/** "This posting looks closed (checked Dec 10, 3:14 PM)" */
export function closedLine(
  sj: Pick<SavedJob, "posting_checked_at">,
  now: Date = new Date(),
): string {
  const when = checkedWhen(sj.posting_checked_at, now);
  return when ? `This posting looks closed (checked ${when})` : "This posting looks closed";
}

/** What a check said, in one short line (after "Check again"). */
export function checkedLine(
  sj: Pick<SavedJob, "posting_status" | "posting_checked_at">,
  now: Date = new Date(),
): string | null {
  const when = checkedWhen(sj.posting_checked_at, now);
  if (!sj.posting_status || !when) return null;
  if (sj.posting_status === "open") return `Still open when checked ${when}`;
  if (sj.posting_status === "unknown") return `Couldn't tell if it's open (checked ${when})`;
  return null;
}

/** "2 closed postings hidden" (or "shown", once they're brought back). */
export function closedHiddenText(count: number, shown = false): string {
  const what = count === 1 ? "1 closed posting" : `${count} closed postings`;
  return `${what} ${shown ? "shown" : "hidden"}`;
}
