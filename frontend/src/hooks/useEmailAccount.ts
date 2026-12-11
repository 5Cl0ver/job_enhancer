/**
 * TanStack Query hooks for email auto-status.
 * Powers the "Connect Email" card in Settings: connect an inbox, scan it, and
 * review the pipeline updates the scan detects (approve / dismiss / undo), and
 * resolve the items it couldn't decide (pick the job, or dismiss).
 */
import { useEffect, useRef } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

/** One row of the connect picker (spec 051 US5). The server's
 * services/email_providers.py is the only list. */
export interface ProviderInfo {
  provider: string;
  name: string;
  /** app_password: steps + fields · not_yet / forward: an honest line only ·
   * forward_address: "Forward your job emails" (spec 070), listed only when
   * the server can receive forwarded email. */
  connect_method: "app_password" | "oauth" | "forward" | "not_yet" | "forward_address";
  imap_host: string;
  imap_port: number;
  order: number;
  steps: string[];
  app_password_url?: string | null;
  link_text?: string | null;
  note?: string | null;
  /** What to say when the mail server turns the app password down. */
  login_help?: string | null;
  /** The user types the IMAP server and port ("Other email"). */
  needs_host?: boolean;
}

export interface EmailAccount {
  id: string;
  email_address: string;
  provider: string;
  auth_type: string;
  imap_host: string;
  imap_port: number;
  status: "connected" | "error";
  last_error: string | null;
  last_scan_at: string | null;
  /** Move cards by themselves when a scan is sure which job an email is about. */
  auto_move?: boolean;
  created_at: string;
}

export interface DetectedEvent {
  id: string;
  /** null only for a needs_review item whose job hasn't been chosen yet. */
  saved_job_id: string | null;
  job_listing_id: string | null;
  event_type:
    | "applied"
    | "interview"
    | "assessment"
    | "offer"
    | "rejected"
    | "recruiter"
    /** They need more from you: an application you didn't finish (063). */
    | "action"
    | "unsure";
  target_stage: string | null;
  /** The target stage was deleted: approving can't move the card. */
  stage_missing?: boolean;
  /** How the job was chosen, or why it needs review (stored with it). */
  match_evidence?: MatchEvidence | null;
  /** needs_review only: why ("unsure" = unclear what the email says). */
  review_reason?: ReviewReason | null;
  /** needs_review only: the saved jobs it could be about. */
  candidates?: MatchCandidate[];
  from_addr: string;
  subject: string;
  status:
    | "pending"
    | "needs_review"
    | "hidden"
    | "unsaved"
    | "contact"
    | "applied"
    | "auto_applied"
    | "dismissed"
    /** About a saved job, no move needed: kept on the job (spec 027). */
    | "noted"
    /** Job-looking, not put on a job: "Looked at, not shown" (spec 027). */
    | "skipped";
  /** Where the Email Updates page shows it. */
  category?: EmailCategory;
  /** The chosen job's names, for a plain sentence. */
  company?: string | null;
  title?: string | null;
  /** noted: when you saw it (null = new); skipped: why it isn't on a job (spec 027). */
  seen_at?: string | null;
  skip_reason?: "job_alert" | "digest" | "no_saved_job" | null;
  /** Where the saved job's card is now ("Interested"); null if unsaved. */
  current_stage?: string | null;
  /** Where the card was before this update moved it, and when it moved (062). */
  previous_stage?: string | null;
  applied_at?: string | null;
  /** The email in the user's webmail: the message itself when it can be named,
   * else a search for it. */
  mail_link: string | null;
  /** Always a search, for when the direct link doesn't land on the email. */
  mail_search_link?: string | null;
  /** When the email was sent; null for emails recorded before this was kept. */
  email_date?: string | null;
  /** The email check that found it (spec 058); null for older rows. */
  scan_run_id?: string | null;
  /** When it was cleared from New (null = New). */
  cleared_at?: string | null;
  /** Only on "Not this job" / "Wrong job": what its Undo sends back (066). */
  unlink_undo?: import("@/hooks/useJobLinks").UnlinkUndo | null;
  /** Undo only: the job had moved on since, so it was left where it is. */
  moved_since?: boolean;
  /** "forward": you forwarded it to the app (spec 070); created_at is when
   * it was received. */
  source?: "imap" | "forward";
  /** When a scan found the email (or a forwarded one was received). */
  created_at: string;
}

/** Evidence a match was made on, or why it needs review. */
export type MatchEvidence =
  | "job_url"
  | "job_id"
  | "known_sender"
  | "company_title"
  | "company_date"
  | "title_only"
  | "several_roles"
  | "several_jobs"
  | "fuzzy_company"
  | "company_only"
  | "conflicting_evidence"
  | "template"
  | "template_company"
  | "template_title"
  | "likely_job"
  | "user_link"
  | "not_this_job";

export type ReviewReason = MatchEvidence | "unsure" | "no_match";

/** moved: a card the scan moved by itself (sure match; can be undone) ·
 * important: interview/assessment/offer/rejection with a clear job ·
 * confirmation: application received · question: an important update whose
 * job is unclear · hidden: low-value, kept out of the way. */
export type EmailCategory =
  | "moved"
  | "important"
  | "confirmation"
  | "question"
  | "unsaved"
  | "contact"
  | "hidden";

/** Update types the user can pick for an unsure email (ones that move a card). */
export type ResolvableType =
  "applied" | "interview" | "assessment" | "offer" | "rejected";

export interface MatchCandidate {
  company: string;
  title: string;
  job_listing_id: string | null;
  /** Present on stored review items: what a one-click resolve sends. */
  saved_job_id?: string | null;
}

/** The user's connected inbox, or null when none is connected. */
export function useEmailAccount() {
  return useQuery<EmailAccount | null>({
    queryKey: ["email-account"],
    queryFn: () => api.get<EmailAccount | null>("/v1/email/account"),
    staleTime: 30_000,
  });
}

/** Forward your job emails (spec 070): the user's private address. */
export interface EmailForward {
  enabled: boolean;
  /** null until the user asks for one. */
  address: string | null;
  last_received_at: string | null;
  last_result: "update" | "nothing_new" | "duplicate" | "no_text" | "confirmation" | null;
  received_count: number;
  /** Used only while no inbox is connected (else the inbox's switch decides). */
  auto_move: boolean;
  inbox_connected: boolean;
  /** A mail service asked to confirm the address (Gmail, Yahoo forwarding). */
  confirm_code: string | null;
  confirm_link: string | null;
  confirm_from: string | null;
  confirm_at: string | null;
}

/** Is forwarding set up on the server? (It lists the choice only then.) */
export function useForwardingOn(): boolean {
  const { data } = useEmailProviders();
  return !!data?.some((p) => p.connect_method === "forward_address");
}

/** The forwarding address, or null; asked only while forwarding is on. */
export function useEmailForward() {
  const on = useForwardingOn();
  return useQuery<EmailForward | null>({
    queryKey: ["email-forward"],
    queryFn: () => api.get<EmailForward>("/v1/email/forward"),
    enabled: on,
    staleTime: 15_000,
    // While the user waits for a first email (or a Gmail code), look again.
    refetchInterval: (q) => (q.state.data && !q.state.data.last_received_at ? 10_000 : false),
  });
}

export function useMakeForward() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<EmailForward>("/v1/email/forward", {}),
    onSuccess: (row) => qc.setQueryData(["email-forward"], row),
  });
}

/** A new address; the old one stops working. */
export function useRotateForward() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<EmailForward>("/v1/email/forward/rotate", {}),
    onSuccess: (row) => qc.setQueryData(["email-forward"], row),
  });
}

export function useForwardSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (settings: { auto_move: boolean }) => api.patch<EmailForward>("/v1/email/forward", settings),
    onSuccess: (row) => qc.setQueryData(["email-forward"], row),
  });
}

/** The connect picker: every provider with its own steps, from the server. */
export function useEmailProviders() {
  return useQuery<ProviderInfo[]>({
    queryKey: ["email-providers"],
    queryFn: () => api.get<ProviderInfo[]>("/v1/email/providers"),
    staleTime: 60 * 60_000,
  });
}

export interface ConnectPayload {
  email_address: string;
  app_password: string;
  imap_host?: string;
  imap_port?: number;
  /** The provider picked in the picker, for an address on its own domain. */
  provider?: string;
}

export function useConnectEmail() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: ConnectPayload) =>
      api.post<EmailAccount>("/v1/email/connect", payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["email-account"] }),
  });
}

/** Change Email Updates settings (whether sure updates move cards). */
export function useEmailSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (settings: { auto_move: boolean }) =>
      api.patch<EmailAccount>("/v1/email/account", settings),
    onSuccess: (account) => qc.setQueryData(["email-account"], account),
  });
}

export function useDisconnectEmail() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete("/v1/email/account"),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["email-account"] });
      qc.invalidateQueries({ queryKey: ["email-events"] });
    },
  });
}

/** Pending updates and needs-review items, awaiting the user. */
export function useDetectedEvents() {
  return useQuery<DetectedEvent[]>({
    queryKey: ["email-events"],
    queryFn: () => api.get<DetectedEvent[]>("/v1/email/events"),
    staleTime: 15_000,
  });
}

/** One group on the Email updates page (spec 058 E2): what one check found,
 * what's about one job, what came before checks were kept, or what's on no
 * saved job. `count` leaves out the folded "Other emails". */
export interface UpdatesGroup {
  key: string;
  kind: "scan" | "job" | "earlier" | "no_job" | "forwarded";
  scan: {
    id: string;
    kind: "scan" | "look_back";
    started_at: string;
    /** How the check went (062): its heading in the Inbox. */
    state?: ScanRun["state"] | null;
    finished_at?: string | null;
    read_count?: number;
    found?: number;
    moved?: number;
  } | null;
  job: {
    saved_job_id: string;
    job_listing_id: string | null;
    company: string | null;
    title: string | null;
  } | null;
  count: number;
  events: DetectedEvent[];
}

export type UpdatesState = "new" | "done";
export type UpdatesGrouping = "scan" | "job";

export interface EmailUpdates {
  state: UpdatesState;
  group: UpdatesGrouping;
  /** The one New count: the New tab and the badges. */
  new_count: number;
  groups: UpdatesGroup[];
  /** More emails past this page: "Show more" asks with next_offset. */
  has_more?: boolean;
  next_offset?: number | null;
  /** Months with updates in this tab ("2026-11", newest first; first page). */
  months?: string[];
}

/** Pages loaded so far, as one list: a group split across pages is one
 * group (its rows and counts added up), in the order first seen. */
export function mergePages(pages: EmailUpdates[]): UpdatesGroup[] {
  const out: UpdatesGroup[] = [];
  const at = new Map<string, UpdatesGroup>();
  for (const page of pages) {
    for (const g of page.groups) {
      const have = at.get(g.key);
      if (have) {
        have.events = [...have.events, ...g.events];
        have.count += g.count;
      } else {
        const copy = { ...g, events: [...g.events] };
        at.set(g.key, copy);
        out.push(copy);
      }
    }
  }
  return out;
}

/** New or Done email updates, grouped by check or by job, 200 emails a page
 * ("Show more" loads the next). Under "email-events", so every email action
 * refreshes it. */
export function useEmailUpdates(
  state: UpdatesState,
  group: UpdatesGrouping,
  sort: "newest" | "oldest" = "newest",
  by: "email" | "found" = "email",
) {
  return useInfiniteQuery({
    queryKey: ["email-events", "updates", state, group, sort, by],
    queryFn: ({ pageParam }) =>
      api.get<EmailUpdates>(
        `/v1/email/updates?state=${state}&group=${group}&sort=${sort}&by=${by}${pageParam ? `&offset=${pageParam}` : ""}`,
      ),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.has_more ? (last.next_offset ?? undefined) : undefined),
    staleTime: 15_000,
  });
}

/** Which updates to clear (or move back): ids, one check, the ones from
 * before checks were kept, or one job's. */
export type UpdatesPick =
  | { ids: string[] }
  | { scan_run_id: string }
  | { earlier: true }
  | { saved_job_id: string };

/** Clear updates from New (they move to Done), or move them back. Nothing is
 * deleted, no card moves. */
/** What Clear did: how many moved to Done, and how many it left because they
 * still need you (066). */
export interface ClearResult {
  changed: number;
  new_count: number;
  skipped?: number;
}

/** "2 still need you, so they stay here.", or "" when none were left. */
export function stillNeedText(skipped: number | undefined): string {
  if (!skipped) return "";
  return skipped === 1
    ? "1 still needs you, so it stays here."
    : `${skipped} still need you, so they stay here.`;
}

export function useClearUpdates() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ pick, back }: { pick: UpdatesPick; back?: boolean }) => {
      const path = `/v1/email/updates/${back ? "unclear" : "clear"}`;
      if (!("ids" in pick)) return api.post<ClearResult>(path, pick);
      // A long list goes in parts of 1000 (the server's limit per call).
      let result: ClearResult = { changed: 0, new_count: 0, skipped: 0 };
      for (let i = 0; i < pick.ids.length || i === 0; i += 1000) {
        const r = await api.post<ClearResult>(path, {
          ids: pick.ids.slice(i, i + 1000),
        });
        result = {
          changed: result.changed + r.changed,
          new_count: r.new_count,
          skipped: (result.skipped ?? 0) + (r.skipped ?? 0),
        };
      }
      return result;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["email-events"] });
      qc.invalidateQueries({ queryKey: ["email-new"] });
      qc.invalidateQueries({ queryKey: ["email-unseen"] });
    },
  });
}

/** After a check: every list that shows emails (spec 027). */
function refreshEmailLists(qc: ReturnType<typeof useQueryClient>) {
  for (const key of ["email-events", "job-emails", "email-new", "email-unseen", "email-looked-at"]) {
    qc.invalidateQueries({ queryKey: [key] });
  }
}

/** One email check the server runs by itself (spec 058): "Check email", or
 * "Look further back" (look_back). Leaving the page or a server restart
 * doesn't stop it; the page only asks how it's going. */
export interface ScanRun {
  id: string;
  kind: "scan" | "look_back";
  state: "queued" | "running" | "done" | "stopped" | "failed";
  started_at: string;
  heartbeat_at: string | null;
  finished_at: string | null;
  passes: number;
  read_count: number;
  found: number;
  moved: number;
  stop_reason:
    | "restarting"
    | "rate_limited"
    | "connection_lost"
    | "login_failed"
    | "too_long"
    | "error"
    | null;
  error_text: string | null;
  window_days: number | null;
  /** Waiting for the app to come back from a restart; it carries on by itself. */
  paused: boolean;
  /** The mail server asked us to wait until then. */
  wait_until: string | null;
}

export const runIsActive = (run: ScanRun | null | undefined): boolean =>
  run?.state === "queued" || run?.state === "running";

/** How far back "Look further back" reads. */
export const LOOK_BACK_DAYS = 30;

/** The check going now (or the last one), asked every few seconds while it
 * runs. Each time it finds or moves something, and when it ends, the email
 * lists are read again. */
export function useScanRun() {
  const qc = useQueryClient();
  const query = useQuery<ScanRun | null>({
    queryKey: ["email-scan-run"],
    queryFn: () => api.get<ScanRun | null>("/v1/email/scan-runs/latest"),
    refetchInterval: (q) => (runIsActive(q.state.data) ? 3000 : false),
  });
  const run = query.data;
  const progress = run ? `${run.id}:${run.state}:${run.found}:${run.moved}` : "";
  const last = useRef(progress);
  useEffect(() => {
    if (progress === last.current) return;
    last.current = progress;
    refreshEmailLists(qc);
    if (!runIsActive(run)) qc.invalidateQueries({ queryKey: ["email-account"] });
  }, [progress, run, qc]);

  const start = useMutation({
    mutationFn: (kind: ScanRun["kind"] = "scan") =>
      api.post<ScanRun>(
        "/v1/email/scan",
        kind === "look_back" ? { kind, days: LOOK_BACK_DAYS } : { kind },
      ),
    onSuccess: (r) => qc.setQueryData(["email-scan-run"], r),
  });
  return { run, start, isLoading: query.isLoading };
}

/** The last few checks, newest first (062): each one is listed in the Inbox
 * under its own date and time, even when it found nothing. */
export function useScanRuns(limit: number) {
  return useQuery<ScanRun[]>({
    queryKey: ["email-events", "scan-runs", limit],
    queryFn: () => api.get<ScanRun[]>(`/v1/email/scan-runs?limit=${limit}`),
    staleTime: 15_000,
    placeholderData: (prev) => prev,
  });
}

/** Say which saved job a needs-review item is about (and its type, if unsure).
 * It becomes a pending update; nothing moves until it's approved. */
export function useResolveEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      savedJobId,
      eventType,
    }: {
      id: string;
      savedJobId: string;
      eventType?: ResolvableType;
    }) =>
      api.post<DetectedEvent>(`/v1/email/events/${id}/resolve`, {
        saved_job_id: savedJobId,
        ...(eventType ? { event_type: eventType } : {}),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["email-events"] }),
  });
}

export interface EmailMessage {
  subject: string;
  from_addr: string;
  date: string | null;
  /** Plain text only — the server never sends email HTML. */
  text: string;
  mail_link: string | null;
  mail_search_link?: string | null;
}

/** One detected email, fetched read-only from the mailbox when asked. */
export function useEmailMessage(eventId: string | null) {
  return useQuery<EmailMessage>({
    queryKey: ["email-message", eventId],
    queryFn: () => api.get<EmailMessage>(`/v1/email/events/${eventId}/message`),
    enabled: !!eventId,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** The email that explains where a saved job's card sits. */
export interface JobEmailLatest {
  saved_job_id: string;
  event_id: string;
  event_type: string;
  status: string;
  target_stage: string | null;
  email_date?: string | null;
  created_at: string;
  mail_link?: string | null;
  mail_search_link?: string | null;
  /** How many emails explain the job's stage. */
  count: number;
  /** When the check that found it started (null for older emails). */
  scan_started_at?: string | null;
}

/** For every saved job with emails, the one behind its stage, by saved-job id.
 * One request for the whole board. The key sits under "email-events" so any
 * email action refreshes it. */
export function useJobEmailLatest() {
  return useQuery({
    queryKey: ["email-events", "job-latest"],
    queryFn: () => api.get<JobEmailLatest[]>("/v1/email/job-emails/latest"),
    select: bySavedJob,
    staleTime: 60_000,
  });
}

function bySavedJob(rows: JobEmailLatest[]): Map<string, JobEmailLatest> {
  return new Map(rows.map((r) => [r.saved_job_id, r]));
}

/** The user opened this job: its new emails are seen (spec 027). */
export function useMarkJobEmailsSeen() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobListingId: string) =>
      api.post("/v1/email/job-emails/seen", { job_listing_id: jobListingId }),
    onSuccess: (_r, jobListingId) => {
      // Seen = cleared from New: the page and the badges change too.
      qc.invalidateQueries({ queryKey: ["email-events"] });
      qc.invalidateQueries({ queryKey: ["email-new"] });
      qc.invalidateQueries({ queryKey: ["email-unseen"] });
      qc.invalidateQueries({ queryKey: ["job-emails", jobListingId] });
    },
  });
}

/** New emails on your jobs: kept on a job, not seen yet (spec 027). */
export function useNewOnJobs() {
  return useQuery<DetectedEvent[]>({
    queryKey: ["email-new"],
    queryFn: () => api.get<DetectedEvent[]>("/v1/email/new"),
    staleTime: 60_000,
  });
}

/** Saved jobs with new emails, for the board's dot (spec 027). */
export function useUnseenByJob() {
  return useQuery<{ saved_job_id: string; count: number }[]>({
    queryKey: ["email-unseen"],
    queryFn: () =>
      api.get<{ saved_job_id: string; count: number }[]>(
        "/v1/email/job-emails/unseen",
      ),
    staleTime: 60_000,
  });
}

/** Job-looking emails not put on a job, 30 days (spec 027). */
export function useLookedAt(enabled = true) {
  return useQuery<DetectedEvent[]>({
    queryKey: ["email-looked-at"],
    queryFn: () => api.get<DetectedEvent[]>("/v1/email/looked-at"),
    enabled,
    staleTime: 60_000,
  });
}

/** "This is about my job": a looked-at email goes on that saved job. */
export function useKeepOnJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, savedJobId }: { id: string; savedJobId: string }) =>
      api.post<DetectedEvent>(`/v1/email/events/${id}/keep`, {
        saved_job_id: savedJobId,
      }),
    onSuccess: () => refreshEmailLists(qc),
  });
}

/** Undo "Put it there": the email goes back to Looked at, not shown. */
export function useUnkeep() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<DetectedEvent>(`/v1/email/events/${id}/unkeep`, {}),
    onSuccess: () => refreshEmailLists(qc),
  });
}

/** Detected emails tied to one saved job (by its listing id). */
export function useJobEmails(jobListingId: string) {
  return useQuery<DetectedEvent[]>({
    queryKey: ["job-emails", jobListingId],
    queryFn: () =>
      api.get<DetectedEvent[]>(
        `/v1/email/job-emails?job_listing_id=${encodeURIComponent(jobListingId)}`,
      ),
    enabled: !!jobListingId,
    staleTime: 60_000,
  });
}

/** Answer a question in one click: this email is about that job — update
 * its card. (Resolve, then apply; the click is the user's approval.) */
export function useAnswerQuestion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      savedJobId,
    }: {
      id: string;
      savedJobId: string;
    }) => {
      await api.post<DetectedEvent>(`/v1/email/events/${id}/resolve`, {
        saved_job_id: savedJobId,
      });
      return api.post<DetectedEvent>(`/v1/email/events/${id}/apply`, {});
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["email-events"] });
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
      qc.invalidateQueries({ queryKey: ["tracker"] });
    },
  });
}

/** Add the job an unsaved update is about to My Jobs (the user's click).
 * Dismisses repeats of the same update so the line goes away in one step. */
export function useTrackEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      lead,
      repeats,
      company,
      title,
    }: {
      lead: DetectedEvent;
      repeats: DetectedEvent[];
      company: string;
      title: string;
    }) => {
      const done = await api.post<DetectedEvent>(
        `/v1/email/events/${lead.id}/track`,
        {
          company,
          title,
        },
      );
      for (const r of repeats) {
        await api.post<DetectedEvent>(`/v1/email/events/${r.id}/dismiss`, {});
      }
      return done;
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["email-events"] });
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
      qc.invalidateQueries({ queryKey: ["tracker"] });
    },
  });
}

/** Act on a line that stands for several emails: apply the newest and clear
 * its repeats, or clear them all. One click, one decision. */
export function useGroupAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      lead,
      repeats,
      action,
    }: {
      lead: DetectedEvent;
      repeats: DetectedEvent[];
      action: "apply" | "dismiss";
    }) => {
      const done = await api.post<DetectedEvent>(
        `/v1/email/events/${lead.id}/${action}`,
        {},
      );
      for (const r of repeats) {
        await api.post<DetectedEvent>(`/v1/email/events/${r.id}/dismiss`, {});
      }
      return done;
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["email-events"] });
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
      qc.invalidateQueries({ queryKey: ["tracker"] });
    },
  });
}

type ReviewAction = "apply" | "dismiss" | "undo";

/** What an Undo that left the job alone says: the user moved it on since,
 * so it stays where they put it (spec 066). */
export const MOVED_SINCE = "The job has moved since, so it stays where it is.";

/** The words for an Undo's answer: `putBack` when the job went back. */
export function undoSaid(ev: DetectedEvent | undefined, putBack: string): string {
  return ev?.moved_since ? MOVED_SINCE : putBack;
}

/** Approve / dismiss / undo a detected event; refreshes the board on move. */
export function useReviewEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: ReviewAction }) =>
      api.post<DetectedEvent>(`/v1/email/events/${id}/${action}`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["email-events"] });
      qc.invalidateQueries({ queryKey: ["job-emails"] });
      qc.invalidateQueries({ queryKey: ["saved-jobs"] });
      qc.invalidateQueries({ queryKey: ["tracker"] });
    },
  });
}

/** Emails hidden at once by "Wrong?" while its toast waits for Undo (068).
 * Kept in the query cache, not in a component, so every list (Inbox, the
 * checks, Today, a job's emails) leaves them out however often it remounts. */
export const HIDDEN_EMAILS_KEY = ["emails-hidden"] as const;

/** The ids hidden right now. */
export function useHiddenEmails(): string[] {
  const qc = useQueryClient();
  const { data = [] } = useQuery<string[]>({
    queryKey: HIDDEN_EMAILS_KEY,
    // Never a real fetch: a refetch keeps what is there.
    queryFn: () => qc.getQueryData<string[]>(HIDDEN_EMAILS_KEY) ?? [],
    initialData: [],
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return data;
}

/** Hide an email everywhere (on = true), or show it again. */
export function setEmailHidden(qc: ReturnType<typeof useQueryClient>, id: string, on: boolean) {
  qc.setQueryData<string[]>(HIDDEN_EMAILS_KEY, (ids = []) =>
    on ? [...ids.filter((i) => i !== id), id] : ids.filter((i) => i !== id),
  );
}
