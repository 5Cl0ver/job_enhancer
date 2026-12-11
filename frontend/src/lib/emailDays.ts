/**
 * The Email updates list in time order (spec 058 E2): one continuous list
 * sorted by when the email came (or when the app found it), under day
 * headings for the last week ("Today", "Yesterday", "Fri, Dec 5") and month
 * headings before that ("November 2026"). Pure, so it's tested alone.
 */
import type { DetectedEvent } from "@/hooks/useEmailAccount";

export type SortOrder = "newest" | "oldest";
export type DateBy = "email" | "found";
export type TypeChip = "all" | "interview" | "rejected" | "offer" | "applied" | "other";

export const TYPE_CHIPS: { key: TypeChip; label: string }[] = [
  { key: "all", label: "All" },
  { key: "interview", label: "Interview" },
  { key: "rejected", label: "Rejected" },
  { key: "offer", label: "Offer" },
  { key: "applied", label: "Applied" },
  { key: "other", label: "Other" },
];

type Dated = Pick<DetectedEvent, "email_date" | "created_at"> & Partial<Pick<DetectedEvent, "source">>;

/** The moment a row is placed by: when the email came, or when it was found. */
export function whenOf(ev: Dated, by: DateBy): string {
  return by === "found" ? ev.created_at : (ev.email_date ?? ev.created_at);
}

/** Which type chip an email falls under. */
export function typeOf(ev: Pick<DetectedEvent, "event_type">): TypeChip {
  const t = ev.event_type;
  return t === "interview" || t === "rejected" || t === "offer" || t === "applied" ? t : "other";
}

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysAgo = (d: Date, now: Date) => Math.round((dayStart(now) - dayStart(d)) / 86_400_000);

/** "2026-11", in the viewer's own time. */
export function monthKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** "November 2026". */
export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString([], { month: "long", year: "numeric" });
}

export interface Heading {
  key: string;
  label: string;
}

/** The heading a moment goes under: a day in the last week, else its month. */
export function headingOf(iso: string, now: Date = new Date()): Heading {
  const d = new Date(iso);
  const ago = daysAgo(d, now);
  if (ago >= 0 && ago < 7) {
    const label =
      ago === 0
        ? "Today"
        : ago === 1
          ? "Yesterday"
          : d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
    return { key: `d:${dayStart(d)}`, label };
  }
  return { key: `m:${monthKey(iso)}`, label: monthLabel(monthKey(iso)) };
}

/** The time on a row: "9:14 AM" in the last week, else the date. */
export function rowTime(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const ago = daysAgo(d, now);
  if (ago >= 0 && ago < 7) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

export interface Section<T> extends Heading {
  /** The month the section is in, for "Jump to month". */
  month: string;
  events: T[];
}

/** One continuous list in strict time order, cut under headings. Never mixed:
 * every email is sorted first, then the headings follow the order. */
export function sections<T extends Dated & { id: string }>(
  events: T[],
  by: DateBy,
  sort: SortOrder,
  now: Date = new Date(),
): Section<T>[] {
  const at = (ev: T) => new Date(whenOf(ev, by)).getTime();
  const sorted = [...events].sort((a, b) =>
    sort === "oldest" ? at(a) - at(b) || a.id.localeCompare(b.id) : at(b) - at(a) || a.id.localeCompare(b.id),
  );
  const out: Section<T>[] = [];
  for (const ev of sorted) {
    const iso = whenOf(ev, by);
    const h = headingOf(iso, now);
    const last = out[out.length - 1];
    if (last && last.key === h.key) last.events.push(ev);
    else out.push({ ...h, month: monthKey(iso), events: [ev] });
  }
  return out;
}

/** The button on a heading: "Clear today", "Clear yesterday", else "Clear all". */
export function clearLabel(h: Heading, done: boolean): string {
  if (done) return "Move back";
  if (h.label === "Today") return "Clear today";
  if (h.label === "Yesterday") return "Clear yesterday";
  return "Clear all";
}

const full = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
};
const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** "Email came: Dec 7, 9:14 AM · Found by the app: Dec 7, 9:20 AM (Check
 * email at 9:20 AM)". */
export function foundText(
  ev: Dated,
  check?: { kind: "scan" | "look_back"; started_at: string } | null,
): string {
  const came = ev.email_date ? `Email came: ${full(ev.email_date)}` : "Email came: not known";
  // Forwarded (spec 070): when the forward reached the app.
  if (ev.source === "forward") return `${came} · You forwarded it: received ${full(ev.created_at)}`;
  const how = check
    ? ` (${check.kind === "look_back" ? "Look further back" : "Check email"} at ${clock(check.started_at)})`
    : "";
  return `${came} · Found by the app: ${full(ev.created_at)}${how}`;
}
