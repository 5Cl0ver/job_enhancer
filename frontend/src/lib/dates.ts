/**
 * Dates from the server, shown on the user's own calendar day (spec 052).
 *
 * The server keeps every time in UTC. A time sent without its zone
 * ("2026-11-30T03:15:00") would be read by the browser as LOCAL time, a day
 * off near midnight ("In Applied since" one day late). A plain date
 * ("2026-11-30") would be read as UTC midnight, a day early west of UTC. So:
 * a zone-less time is UTC, a plain date is that calendar day here.
 */

const PLAIN_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HAS_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/** The moment a server date means, or null when missing or unreadable. */
export function serverDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const text = value.trim();
  let d: Date;
  if (PLAIN_DATE.test(text)) {
    const [y, m, day] = text.split("-").map(Number);
    d = new Date(y, m - 1, day);
  } else if (text.includes("T") && !HAS_ZONE.test(text)) {
    d = new Date(`${text}Z`);
  } else {
    d = new Date(text);
  }
  return Number.isNaN(d.getTime()) ? null : d;
}

/** A server date in milliseconds (NaN when unreadable), for sorting and sums. */
export function serverTime(value: string | null | undefined): number {
  return serverDate(value)?.getTime() ?? Number.NaN;
}

/** "Nov 30" (or as `options` say), on the user's own calendar; "" if unreadable. */
export function localDay(
  value: string | null | undefined,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" },
  locale?: string,
): string {
  const d = serverDate(value);
  return d ? d.toLocaleDateString(locale, options) : "";
}
