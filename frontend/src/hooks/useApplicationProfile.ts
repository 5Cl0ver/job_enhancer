/**
 * The "profile vault": the user's one-time application answers (contact,
 * links, work authorization, preferences). Filled in Settings; consumed by
 * the extension's ATS autofill.
 */

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

/** One language (spec 020): fluent/native, and levels 1 (beginner) to 5 (fluent). */
export interface LanguageEntry {
  language: string;
  native: boolean;
  overall: number | null;
  comprehension: number | null;
  reading: number | null;
  speaking: number | null;
  writing: number | null;
}

/** The sensitive questions Job Catcher can answer once turned on (spec 044). */
export const SENSITIVE_KINDS = ["gender", "hispanic", "race", "veteran", "disability", "sms_consent"] as const;
export type SensitiveKind = (typeof SENSITIVE_KINDS)[number];

/** One sensitive question: off until turned on; choices in order of preference. */
export interface SensitiveAnswer {
  on: boolean;
  choices: string[];
}

export interface ApplicationProfile {
  first_name: string | null;
  last_name: string | null;
  // One name rule (spec 044): legal first / middle / last, and the preferred ones.
  middle_name?: string | null;
  preferred_name?: string | null;
  preferred_last_name?: string | null;
  /** The email applications get; empty = the account's email. */
  email?: string | null;
  phone: string | null;
  /** The phone's country, as a two-letter code ("US"). */
  phone_country?: string | null;
  /** Mobile, home or work (spec 056); empty = mobile. */
  phone_type?: "mobile" | "home" | "work" | null;
  /** A date ("2026-12-15") or words ("2 weeks after an offer"). */
  start_date?: string | null;
  how_heard?: string | null;
  over_18?: boolean | null;
  sensitive_answers?: Partial<Record<SensitiveKind, SensitiveAnswer>> | null;
  address_line1: string | null;
  address_line2: string | null;
  postal_code: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  linkedin_url: string | null;
  github_url: string | null;
  portfolio_url: string | null;
  authorized_to_work: boolean | null;
  requires_sponsorship: boolean | null;
  willing_to_relocate: boolean | null;
  /** A citizen of the profile's country (spec 057). */
  citizen?: boolean | null;
  /** Lives in the profile's country; unanswered = the address's country says so. */
  based_in_country?: boolean | null;
  desired_salary: number | null;
  notice_period: string | null;
  languages?: LanguageEntry[] | null;
}

export function useApplicationProfile() {
  return useQuery<ApplicationProfile>({
    queryKey: ["application-profile"],
    queryFn: () => api.get<ApplicationProfile>("/v1/users/me/application-profile"),
    staleTime: 5 * 60_000,
  });
}

export function useUpdateApplicationProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<ApplicationProfile>) =>
      api.put<ApplicationProfile>("/v1/users/me/application-profile", data),
    onSuccess: (profile) => qc.setQueryData(["application-profile"], profile),
  });
}

export interface ProfileFillResult {
  profile: ApplicationProfile;
  /** Which fields the resume filled (empty ones only). */
  filled: string[];
}

/** Fill empty vault fields from the uploaded resume (regex + LLM hybrid). */
/** A sleeping server wakes in about a minute; past that, it isn't coming. */
const FILL_TIMEOUT_MS = 75_000;

export function useFillProfileFromResume() {
  const qc = useQueryClient();
  return useMutation({
    // Never "Reading your résumé…" forever (spec 070 C): one that never
    // answers ends in the plain "couldn't read it" the Welcome shows.
    mutationFn: () =>
      api.post<ProfileFillResult>(
        "/v1/users/me/application-profile/from-resume",
        {},
        { signal: AbortSignal.timeout(FILL_TIMEOUT_MS) },
      ),
    onSuccess: (result) => qc.setQueryData(["application-profile"], result.profile),
  });
}
