/**
 * The right-hand side of a job's page (spec 061, US3): the Job Catcher card
 * (only when Job Catcher filled lately on a site that can only be this job's employer's) and "What
 * happened": the job's own story, newest first, then where it's been (every
 * stage move, spec 070 A) and its emails.
 */
import { Link } from "react-router-dom";
import { JobEmails } from "@/components/email/JobEmails";
import { StageHistory } from "@/components/jobs/StageHistory";
import { useJobApplyRuns } from "@/hooks/useApply";
import { useFillHistory } from "@/hooks/useJobCatcher";
import { usePipelineStages } from "@/hooks/useTracker";
import { isOpenApply } from "@/lib/apply";
import { localDay, serverTime } from "@/lib/dates";
import { fillTally, type FillCounts, type FillRecord } from "@/lib/fillHistory";
import { ORIGIN_LABEL, originOf } from "@/lib/origin";
import { stageBucket } from "@/lib/today";
import { cn } from "@/lib/utils";
import type { JobListing, SavedJob } from "@/types/api";

/** How recent a fill must be to speak for this job. */
const RECENT_MS = 14 * 86_400_000;
/** Fills this close to the newest one are the same sitting (one application's steps). */
const SITTING_MS = 2 * 3_600_000;

/** Job sites and application systems many employers share: a fill there
 * may have been another company's application, so it never speaks for this
 * job. */
const SHARED = [
  "greenhouse.io",
  "lever.co",
  "ashbyhq.com",
  "workable.com",
  "smartrecruiters.com",
  "linkedin.com",
  "indeed.com",
  "glassdoor.com",
  "ziprecruiter.com",
  "monster.com",
  "dice.com",
  "jobvite.com",
  "paylocity.com",
  "ultipro.com",
  "ukg.com",
  "adp.com",
  "oraclecloud.com",
  "successfactors.com",
  "successfactors.eu",
  "dayforcehcm.com",
  "rippling.com",
  "wellfound.com",
  "builtin.com",
  "simplyhired.com",
  "careerbuilder.com",
  "google.com",
  "teamtailor.com",
  "personio.de",
  "personio.com",
];
/** Systems that give each employer its own subdomain ("acme.wd5.myworkdayjobs.com"). */
const PER_EMPLOYER = ["myworkdayjobs.com", "icims.com", "bamboohr.com", "taleo.net", "breezy.hr", "recruitee.com", "applytojob.com"];
/** Subdomains that name nobody. */
const GENERIC = /^(www|jobs|careers|apply|boards|job-boards|wd\d+)$/i;

const onDomain = (host: string, base: string) => host === base || host.endsWith(`.${base}`);

/** The posting's host when it can only be this employer's (its own site, or
 * its own subdomain of an application system); null when unsure. */
export function employerHost(url: string | null | undefined): string | null {
  let host: string;
  try {
    host = url ? new URL(url).hostname.toLowerCase().replace(/^www\./, "") : "";
  } catch {
    return null;
  }
  if (!host) return null;
  if (SHARED.some((b) => onDomain(host, b))) return null;
  const system = PER_EMPLOYER.find((b) => onDomain(host, b));
  if (system) {
    const labels = host.slice(0, -(system.length + 1)).split(".").filter(Boolean);
    if (!labels.some((l) => !GENERIC.test(l))) return null;
  }
  return host;
}

/** The newest sitting of fills on this job's employer's site, added up;
 * null with none lately, or when the site is shared by many employers. */
export function latestSitting(
  records: FillRecord[],
  applyUrl: string | null | undefined,
  now = Date.now(),
): { counts: FillCounts; at: string; host: string } | null {
  const host = employerHost(applyUrl);
  if (!host) return null;
  const mine = records
    .filter((r) => r.host.replace(/^www\./, "") === host && now - serverTime(r.created_at) < RECENT_MS)
    .sort((a, b) => serverTime(b.created_at) - serverTime(a.created_at));
  if (!mine.length) return null;
  const newest = serverTime(mine[0].created_at);
  const sitting = mine.filter((r) => newest - serverTime(r.created_at) < SITTING_MS);
  const counts: FillCounts = {
    verified: 0,
    did_not_stick: 0,
    invalid: 0,
    left_unsure: 0,
    left_for_user: 0,
    changed_by_user: 0,
  };
  for (const r of sitting) for (const k of Object.keys(counts) as (keyof FillCounts)[]) counts[k] += r[k];
  return { counts, at: mine[0].created_at, host };
}

export function JobCatcherCard({ job }: { job: JobListing }) {
  const { data } = useFillHistory();
  const sitting = Array.isArray(data?.records) ? latestSitting(data.records, job.apply_url) : null;
  if (!sitting) return null;
  const t = fillTally(sitting.counts);
  const total = t.filled + t.toCheck + t.neededYou;
  const line =
    t.neededYou > 0
      ? `${t.neededYou} ${t.neededYou === 1 ? "question was" : "questions were"} new to it. Answer them once and it won't ask again.`
      : t.toCheck > 0
        ? `${t.toCheck} to check before you send it.`
        : "Everything it knew went in.";
  return (
    <section
      aria-label="Job Catcher"
      className="flex flex-col gap-3.5 rounded-card bg-foreground p-6 text-background"
    >
      <p className="flex items-center gap-2 text-[13px] text-background/70">
        <span aria-hidden className="h-2 w-2 rounded-full bg-new" />
        <span className="min-w-0 break-words">
          Job Catcher on {sitting.host} · {localDay(sitting.at)}
        </span>
      </p>
      <p className="font-display text-[32px] leading-tight">
        {t.filled} of {total} filled
      </p>
      <p className="text-[15px] leading-relaxed text-background/80">{line}</p>
      <Link
        to="/me/job-catcher"
        className="inline-flex h-10 items-center justify-center rounded-lg bg-new px-4 text-sm font-semibold text-new-foreground"
      >
        See what it filled
      </Link>
    </section>
  );
}

interface Moment {
  key: string;
  title: string;
  when: string;
  at: number;
  tone: "needs" | "ink" | "quiet";
  to?: string;
}

export function WhatHappened({ savedJob }: { savedJob: SavedJob }) {
  const { data: runs = [] } = useJobApplyRuns(savedJob.id);
  const { data: stages = [] } = usePipelineStages();
  const stage = stages.find((s) => s.id === savedJob.pipeline_stage_id)?.name;
  const moments: Moment[] = [];
  for (const r of runs) {
    if (isOpenApply(r))
      moments.push({
        key: `run-${r.id}`,
        title: "Application started",
        when: `${localDay(r.created_at)} · ${r.driver === "app" ? "Apply for me" : "Claude"}`,
        at: serverTime(r.created_at),
        tone: "needs",
        to: `/apply/${r.id}`,
      });
    else if (r.status === "sent")
      moments.push({
        key: `run-${r.id}`,
        title: `Sent ${r.driver === "app" ? "with Apply for me" : "with Claude"}`,
        when: `${localDay(r.finished_at ?? r.created_at)} · see what you sent`,
        at: serverTime(r.finished_at ?? r.created_at),
        tone: "ink",
        to: `/apply/${r.id}`,
      });
  }
  if (savedJob.applied_at)
    moments.push({ key: "applied", title: "Applied", when: localDay(savedJob.applied_at), at: serverTime(savedJob.applied_at), tone: "ink" });
  if (savedJob.emailed_at)
    moments.push({
      key: "emailed",
      title: "Wrote to the company",
      when: localDay(savedJob.emailed_at),
      at: serverTime(savedJob.emailed_at),
      tone: "ink",
    });
  const moved = serverTime(savedJob.last_stage_change);
  if (stage && stage !== "Applied" && stageBucket(stage) !== "saved" && moved - serverTime(savedJob.created_at) > 60_000)
    moments.push({ key: "stage", title: `Moved to ${stage}`, when: localDay(savedJob.last_stage_change), at: moved, tone: "ink" });
  const origin = originOf(savedJob);
  moments.push({
    key: "saved",
    title: "Saved",
    when: [localDay(savedJob.created_at), origin ? ORIGIN_LABEL[origin] : null].filter(Boolean).join(" · "),
    at: serverTime(savedJob.created_at),
    tone: "quiet",
  });
  moments.sort((a, b) => (b.at || 0) - (a.at || 0));

  return (
    <section aria-label="What happened" className="flex flex-col gap-4 rounded-card border bg-card p-5 md:p-6">
      <h2 className="text-lg font-semibold">What happened</h2>
      <ol className="flex flex-col gap-3.5 text-sm">
        {moments.map((m) => (
          <li key={m.key} className="flex gap-3">
            <span
              aria-hidden
              className={cn(
                "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                m.tone === "needs" ? "bg-needs" : m.tone === "ink" ? "bg-foreground" : "bg-input",
              )}
            />
            <div className="min-w-0">
              {m.to ? (
                <Link to={m.to} className="font-semibold underline-offset-4 hover:underline">
                  {m.title}
                </Link>
              ) : (
                <p className="font-semibold">{m.title}</p>
              )}
              <p className="text-quiet">{m.when}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="border-t border-divider pt-3.5">
        <StageHistory savedJobId={savedJob.id} />
      </div>
      <div className="border-t border-divider pt-3.5">
        <JobEmails jobListingId={savedJob.job_listing_id} sayWhenNone flat />
      </div>
    </section>
  );
}
