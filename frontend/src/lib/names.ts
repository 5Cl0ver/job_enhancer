/**
 * One name per thing (spec 061, US7): the words the user sees for the app's
 * main pieces. Pages, help, empty states, Job Catcher and the MCP tool
 * descriptions all use these. API paths and code names don't change (an API
 * "collection" is still a Folder on screen).
 *
 * tests/lib/names.test.ts fails when a retired name shows up in what the
 * user sees.
 */
export const NAMES = {
  /** The résumé everything starts from. Not "master résumé". */
  mainResume: "Main résumé",
  /** The optional AI help. Not "AI booster", not "My AI" as the switch. */
  smartBoost: "Smart boost",
  /** Where you group jobs. Not "collection", not "save into". */
  folder: "Folder",
  folders: "Folders",
  /** One saved job. Not "card", not "tracker". */
  job: "Job",
  /** Updates from your email. Not "Email updates" as a page name. */
  inbox: "Inbox",
  /** The browser extension. Not "the extension". */
  jobCatcher: "Job Catcher",
} as const;

/** The names that are retired, and what replaces each one. */
export const RETIRED_NAMES: { pattern: RegExp; use: string }[] = [
  // No \b after "é": it isn't a word character to a regex.
  { pattern: /\bmaster r[ée]sum[ée]/i, use: NAMES.mainResume },
  { pattern: /\bAI booster\b/i, use: NAMES.smartBoost },
  // The switch and its page in Me ("Apply with my AI" is a way to apply: fine).
  { pattern: /\bMy AI\b/, use: NAMES.smartBoost },
  // The page name; "2 email updates" as a count is fine.
  { pattern: /\bEmail [Uu]pdates\b/, use: NAMES.inbox },
  { pattern: /\bcollections?\b/i, use: NAMES.folder },
];
