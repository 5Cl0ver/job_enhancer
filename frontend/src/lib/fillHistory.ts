/**
 * Fill history (spec 060): what happened each time Job Catcher filled a page,
 * as counts. A record never holds what was typed, a question or a label —
 * only ids and counts — so there is nothing here but numbers to show.
 * Pure helpers, unit-tested in tests/components/FillHistory.test.tsx.
 */

/** The counts one fill (or a sum of fills) carries, as the API sends them. */
export interface FillCounts {
  /** Boxes that held Job Catcher's answer once the page settled. */
  verified: number;
  /** Filled, then emptied or re-written by the site. */
  did_not_stick: number;
  /** Filled, and the site says it isn't valid. */
  invalid: number;
  /** Left with something to check (the page's own value differs, a suggestion). */
  left_unsure: number;
  /** Left for the user: no answer, or never Job Catcher's to answer. */
  left_for_user: number;
  /** Filled, then changed by the user before leaving the step. */
  changed_by_user: number;
}

export interface FillRecord extends FillCounts {
  id: string;
  created_at: string;
  version: string;
  /** "workday", "greenhouse", … or "generic". */
  system: string;
  /** The site's domain only. */
  host: string;
  step_index: number;
  step_kind: string;
  trigger: string;
  answer_known: number;
  boxes_seen: number;
}

export interface FillRollup extends FillCounts {
  records: number;
  answer_known: number;
  boxes_seen: number;
  /** Verified boxes over boxes Job Catcher had an answer for; null with none. */
  verified_rate: number | null;
}

export interface FillHistory {
  since: string;
  records: FillRecord[];
  summary: {
    totals: FillRollup;
    by_system: (FillRollup & { system: string })[];
    by_version: (FillRollup & { version: string })[];
  };
}

/** The four numbers a person reads: filled, to check, needed you, you changed. */
export function fillTally(c: FillCounts) {
  return {
    filled: c.verified,
    toCheck: c.did_not_stick + c.invalid + c.left_unsure,
    neededYou: c.left_for_user,
    youChanged: c.changed_by_user,
  };
}

/** "23 filled · 2 to check · 4 needed you · 1 you changed" */
export function fillLine(c: FillCounts): string {
  const t = fillTally(c);
  return `${t.filled} filled · ${t.toCheck} to check · ${t.neededYou} needed you · ${t.youChanged} you changed`;
}

/** "Last 30 days: 12 fills · 230 filled · …", or "" when there were none. */
export function totalsLine(totals: FillRollup): string {
  if (!totals.records) return "";
  const fills = totals.records === 1 ? "1 fill" : `${totals.records} fills`;
  return `Last 30 days: ${fills} · ${fillLine(totals)}`;
}

/** "94% of the boxes it had an answer for held it", or "" when it wrote nothing. */
export function rateLine(totals: FillRollup): string {
  if (totals.verified_rate === null || !totals.answer_known) return "";
  return `${Math.round(totals.verified_rate * 100)}% of the boxes it had an answer for held it`;
}

const SYSTEM_NAMES: Record<string, string> = {
  workday: "Workday",
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  icims: "iCIMS",
  adp: "ADP",
  dayforce: "Dayforce",
  smartrecruiters: "SmartRecruiters",
  successfactors: "SuccessFactors",
  ukg: "UKG",
};

/** The applicant system's name ("Workday"), or "" for a site that is none of them. */
export function systemName(system: string): string {
  if (!system || system === "generic") return "";
  return SYSTEM_NAMES[system] ?? system.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}
