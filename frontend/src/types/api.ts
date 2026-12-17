/** Auto-generated types from the backend OpenAPI schema.
 *  Source: specs/001-job-search-mvp/contracts/openapi.yml
 *  Regenerate: pnpm run generate-types
 */

export interface JobListing {
  id: string;
  external_id: string;
  source: string;
  title: string;
  company: string;
  location: string;
  is_remote: boolean;
  /** Full text. Present on search results and the job detail view
   *  (`GET /jobs/{id}`); left out of saved-job lists to save bandwidth. */
  description?: string | null;
  /** List views only: the first ~300 characters of the description. */
  description_preview?: string | null;
  /** List views only: whether a full description exists. */
  has_description?: boolean;
  salary_min: number | null;
  salary_max: number | null;
  /** "yearly" (also the meaning of null) or "hourly". */
  salary_period: "yearly" | "hourly" | null;
  currency: string | null;
  job_type: string | null;
  apply_url: string;
  posted_at: string | null;
  is_expired: boolean;
  created_at: string;
  /** A search kept to a country couldn't read this job's place (spec 082). */
  place_unclear?: boolean;
  /** Read from the posting (spec 053): remote | hybrid | onsite | unknown;
   *  null on a listing not read since. */
  workplace?: string | null;
  /** Where the pay comes from: "posting" (its own words) or "listing" (a
   *  job site's number). */
  salary_source?: string | null;
  /** Detail views: every place a multi-city posting names ([] for one). */
  places?: string[];
  /** Detail views: the US states a remote posting is open in. */
  remote_states?: string[];
  /** Detail views: the pay as the posting's own words state it. */
  pay_said?: string | null;
}

export interface PaginatedMeta {
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
}

export interface JobSearchResponse {
  results: JobListing[];
  meta: PaginatedMeta;
  /** False when today's live searches were used up (spec 019): `note` says so. */
  live?: boolean;
  note?: string | null;
  /** The country results are kept to (spec 082 R3): the one asked for, else
   * the profile's when no place was typed; null for anywhere. */
  country?: string | null;
}

export interface Collection {
  id: string;
  name: string;
  is_default: boolean;
  created_at: string;
}

export interface PipelineStage {
  id: string;
  name: string;
  color: string | null;
  sort_order: number;
  is_default: boolean;
}

export interface SavedJob {
  id: string;
  user_id: string;
  job_listing_id: string;
  collection_id: string | null;
  pipeline_stage_id: string | null;
  /** The resume type (Claude Scout track) to apply with, or null. */
  track_id: string | null;
  /** The résumé for this job (spec 020); null = the usual one. */
  resume_id?: string | null;
  /** "Your usual résumé" picked on purpose: the résumé type's isn't used. */
  resume_usual?: boolean;
  /** The cover letter that goes with this job (spec 031); null = none. */
  cover_letter_id?: string | null;
  /** How it got into My Jobs (see lib/origin); null when that isn't known. */
  origin?: string | null;
  /** Claude Scout's fit score and the run that found it, on jobs Scout saved. */
  scout?: { fit_score: number; run_id: string } | null;
  /** Made from an email, and its name may be wrong: ask the user to check. */
  name_doubtful?: boolean;
  /** The user has fixed or confirmed this job's name (shown in place of the
   * posting's own). */
  renamed?: boolean;
  /** Is the posting still open? (spec 070 B) The last check of the link
   * "Open application" opens: "open" | "closed" | "unknown"; null = never
   * checked. Closed only on a strong signal (see lib/postingCheck). */
  posting_status?: "open" | "closed" | "unknown" | null;
  /** When that check ran (ISO, UTC). */
  posting_checked_at?: string | null;
  /** What the check saw: a status code, the site's own words or its job API. */
  posting_closed_reason?: string | null;
  notes: string | null;
  applied_at: string | null;
  last_stage_change: string;
  is_archived: boolean;
  flagged_for_research: boolean;
  /** ISO timestamp of when an outreach email was sent, or null if not emailed. */
  emailed_at: string | null;
  created_at: string;
  updated_at: string;
  job_listing: JobListing;
}

/** What moved a job (spec 070 A). */
export type StageSource =
  | "you"
  | "email"
  | "job_catcher"
  | "apply_for_me"
  | "assistant"
  | "sync"
  | "undo"
  | "bot";

/** One step of a job's "Where it's been" (GET /v1/saved-jobs/{id}/history,
 * newest first). `from_name` null = the first step: the job saved. */
export interface StageChange {
  id: string;
  at: string;
  from_stage_id: string | null;
  to_stage_id: string | null;
  from_name: string | null;
  to_name: string | null;
  source: StageSource;
  /** Why, when there is one: the email's subject, a run's id. */
  detail: string | null;
  /** The step said in full: "Moved to Interview by an email: …" */
  sentence: string;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string | null;
  avatar_url: string | null;
  role: string;
  follow_up_days: number;
  created_at: string;
}

/** A row of the owner's user list (spec 019 part C). */
export interface AdminUserRow extends UserProfile {
  last_active_at: string | null;
  onboarding: Record<
    "welcome_done" | "resume" | "profile" | "job_catcher" | "first_job" | "email" | "claude",
    boolean
  >;
  job_catcher: { version: string; last_seen_at: string; outdated: boolean } | null;
  usage_today: Record<string, number>;
  usage_month: Record<string, number>;
}

/** One rule of Job Catcher's shared rule map (072 D1) and how its fills went. */
export interface FillRuleRow {
  id: string;
  system: string;
  meaning: string;
  label: string;
  kind: string;
  override: boolean;
  disabled: boolean;
  /** Boxes filled from a rule on this system for this meaning, by outcome. */
  stats: Record<string, number>;
}

/** The Admin view of the rule map (072 D1). */
export interface FillRulesView {
  version: string;
  etag: string;
  shipped_enabled: boolean;
  enabled: boolean;
  serving: boolean;
  disabled_ids: string[];
  /** Promoted meaning votes the owner keeps out of the map (072 D4). */
  blocked_votes: string[];
  /** Shared meaning votes: hashes and counts only, never who (072 D4). */
  votes: MeaningVoteRow[];
  rules: FillRuleRow[];
}

/** One day of one hiring system's score (085-D): counts only. */
export interface FillScoreDay {
  day: string;
  applications: number;
  /** Boxes the user had to touch per application (aiming at 0). */
  touched_mean: number;
  touched_median: number;
  /** Boxes the "never" rules keep for the user, per application. */
  kept_for_you_mean: number;
  answer_known: number;
  verified_rate: number | null;
}

export interface FillScoreSystem {
  system: string;
  applications: number;
  touched_mean: number;
  kept_for_you_mean: number;
  verified_rate: number | null;
  /** Fill reports (085 B): today's rate well under the last 7 days'. */
  drop: { today: number; before: number } | null;
  series: FillScoreDay[];
}

/** "Boxes touched per application" (085-D), per hiring system and day. */
export interface FillScoreView {
  days: number;
  since: string;
  applications: number;
  touched_mean: number | null;
  systems: FillScoreSystem[];
}

/** One shared know-how tally (085-D): enums and counts, never who or which site. */
export interface KnowHowRow {
  key: string;
  system: string;
  widget: string;
  driver: string | null;
  held: number;
  typed: number;
  people: number;
  share: number;
  served: boolean;
  why: "" | "blocked" | "too_few" | "set_holds";
}

export interface FillKnowHowView {
  enabled: boolean;
  blocked: string[];
  min_people: number;
  min_share: number;
  days: number;
  hints: KnowHowRow[];
}

/** The answer matcher's switch (spec 084, research D41). */
export type MatcherMode = "off" | "shadow" | "pilot" | "on";

export interface MatcherSetting {
  mode: MatcherMode;
  /** User ids that get the new path in `pilot` (everyone else: shadow). */
  pilot_users: string[];
  ai: "off" | "on";
}

/** One hiring system's shadow reports (084 D42): counts and cleaned wordings, never who. */
export interface ShadowSystem {
  system: string;
  pages: number;
  boxes: number;
  agree: number;
  /** null while nothing was compared. */
  agree_rate: number | null;
  disagreements: { cleaned: string; legacy: string | null; field_key: string | null; count: number }[];
}

export interface ShadowSummary {
  days: number;
  totals: { pages: number; boxes: number; agree: number; agree_rate: number | null };
  systems: ShadowSystem[];
}

/** GET /v1/admin/profile-matcher (contracts/api.md section 6). */
export interface ProfileMatcherView {
  setting: MatcherSetting;
  /** The AI fallback's breaker while open: "auth" = the key was refused, "rate" = too many calls. */
  breaker: { until: string; why: string } | null;
  ai_today: { calls: number };
  data_version: string;
  shadow: ShadowSummary | null;
}

/** One question's meaning as people voted it (072 D4). */
export interface MeaningVoteRow {
  key: string;
  system: string;
  label_sha: string;
  options_sha: string;
  kind: string;
  meaning: string;
  yes: number;
  no: number;
  promoted: boolean;
  /** Why not served: "too_few", "disputed", "changed_too_often", "blocked"; "" when promoted. */
  why: string;
}

export type Allowances = Record<
  | "ai_document"
  | "ai_read"
  | "ai_autofill"
  | "live_search"
  | "jsearch_month_cap"
  | "jsearch_owner_reserve"
  | "jsearch_person_month"
  | "boost_titles"
  | "boost_look"
  | "boost_answer"
  | "boost_reword"
  | "boost_suggest"
  | "boost_letter"
  | "boost_fill"
  | "boost_match"
  | "boost_app_day",
  number
>;

export interface GeneratedDocument {
  id: string;
  document_type: "resume" | "cover_letter";
  content: string;
  edited_content: string | null;
  model_used: string | null;
  generation_ms: number | null;
  created_at: string;
  /** An uploaded cover letter's own file (spec 042); null for a written one. */
  file_name?: string | null;
  file_mime?: string | null;
}

export interface SavedSearch {
  id: string;
  name: string;
  q: string;
  location: string | null;
  remote_only: boolean;
  salary_min: number | null;
  salary_max: number | null;
  experience: string | null;
  job_type: string | null;
  is_active: boolean;
  last_run_at: string | null;
  last_viewed_at: string | null;
  created_at: string;
}

export interface SearchMatches {
  search: SavedSearch;
  new_jobs: JobListing[];
  new_count: number;
}

export interface NewMatchesResponse {
  matches: SearchMatches[];
  total_new: number;
}
