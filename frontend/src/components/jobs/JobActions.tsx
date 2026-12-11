/**
 * What you can do with a saved job, the same wherever the job is opened: the
 * board's pop-up, the list's pop-up and the job's full page. Write to the
 * company, research it with Claude, put it on Reach out (once "Contact Further"), never this
 * site again (spec 024).
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Ban,
  Check,
  ExternalLink,
  Mail,
  MailCheck,
  Maximize2,
  Search,
  Sparkles,
} from "lucide-react";
import { format } from "date-fns";
import { ApplyChooser } from "@/components/apply/ApplyChooser";
import { webUrl } from "@/components/jobs/ApplyButton";
import { PostingCheckLine } from "@/components/jobs/PostingCheck";
import { AddPostingLink } from "@/components/jobs/RenameJob";
import { Button } from "@/components/ui/button";
import { errorText } from "@/components/scout/errorText";
import { useProfile } from "@/hooks/useProfile";
import {
  NeedsConfirm,
  onApplicationSystem,
  onSite,
  siteOf,
  useAddSkippedSite,
  useSkippedSites,
} from "@/hooks/useSkippedSites";
import { useToggleEmailed, useToggleResearchFlag } from "@/hooks/useTracker";
import { buildResearchPrompt } from "@/lib/researchPrompt";
import type { JobListing, SavedJob } from "@/types/api";

export function JobActions({
  savedJob,
  listing,
  page = false,
  descriptionReady = true,
}: {
  savedJob: SavedJob;
  /** The listing with its full description when it has loaded. */
  listing: JobListing;
  /** On the job's own page, which already has Apply and is the full page. */
  page?: boolean;
  /** False while the full description is still loading (the research prompt
   * quotes it). */
  descriptionReady?: boolean;
}) {
  const toggleFlag = useToggleResearchFlag();
  const toggleEmailed = useToggleEmailed();
  const { data: profile } = useProfile();
  const [copied, setCopied] = useState(false);
  const fromEmail = savedJob.origin === "email";

  // Open the user's mail client pre-filled with a subject, and auto-mark the
  // job "Emailed" — that's the seamless loop (research gives the address + draft,
  // this opens compose so they paste + send, tracking fills itself in).
  const composeEmail = () => {
    const subject = `Application for ${listing.title} at ${listing.company}`;
    window.location.href = `mailto:?subject=${encodeURIComponent(subject)}`;
    if (!savedJob.emailed_at) {
      toggleEmailed.mutate({ savedJobId: savedJob.id, emailedAt: new Date().toISOString() });
    }
  };

  const researchWithClaude = async () => {
    try {
      await navigator.clipboard.writeText(buildResearchPrompt(listing));
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* clipboard blocked — the Claude tab still opens */
    }
    // Open the user's linked Claude Project (shared with the extension) if set,
    // otherwise a fresh Claude chat. Set it in Settings → Claude Project.
    const url = profile?.claude_project_url?.trim();
    window.open(
      url && /^https:\/\/claude\.ai\//i.test(url) ? url : "https://claude.ai/new",
      "_blank",
      "noopener",
    );
  };

  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Actions
      </h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {/* The one Apply, the same chooser as the job's page (spec 050); the
            posting itself is a small link beside it. */}
        {!page && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 sm:col-span-2">
            <ApplyChooser
              job={listing}
              savedJob={savedJob}
              className="min-w-40 max-sm:w-full"
              noLink={<AddPostingLink savedJob={savedJob} className="max-sm:w-full" />}
            />
            {!fromEmail && webUrl(listing.apply_url) && (
              <a
                href={webUrl(listing.apply_url) ?? undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                Open job posting <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
            )}
            {!fromEmail && webUrl(listing.apply_url) && (
              <PostingCheckLine
                savedJob={savedJob}
                href={webUrl(listing.apply_url)!}
                applied={!!savedJob.applied_at}
                className="basis-full"
              />
            )}
          </div>
        )}
        {savedJob.emailed_at ? (
          <div className="flex min-h-9 items-center justify-between gap-2 rounded-md border px-3 text-sm">
            <span className="flex items-center gap-1.5">
              <MailCheck className="h-4 w-4 text-done" aria-hidden />
              Emailed {format(new Date(savedJob.emailed_at), "MMM d")}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => toggleEmailed.mutate({ savedJobId: savedJob.id, emailedAt: null })}
            >
              Undo
            </Button>
          </div>
        ) : (
          <Button variant="outline" className="justify-start gap-2" onClick={composeEmail}>
            <Mail className="h-4 w-4" aria-hidden /> Write to the company
          </Button>
        )}
        <Button
          variant="outline"
          className="justify-start gap-2"
          onClick={researchWithClaude}
          disabled={!descriptionReady}
        >
          {copied ? (
            <Check className="h-4 w-4" aria-hidden />
          ) : (
            <Sparkles className="h-4 w-4" aria-hidden />
          )}
          {copied ? "Copied. Paste it in Claude" : "Research it with Claude"}
        </Button>
        <Button
          variant="outline"
          className="justify-start gap-2"
          aria-pressed={savedJob.flagged_for_research}
          onClick={() =>
            toggleFlag.mutate({
              savedJobId: savedJob.id,
              flagged: !savedJob.flagged_for_research,
            })
          }
        >
          <Search className="h-4 w-4" aria-hidden />
          {savedJob.flagged_for_research ? "Remove from Reach out" : "Add to Reach out"}
        </Button>
        {/* A job made from an email has no site of its own (its link is the email). */}
        {!fromEmail && <NeverThisSite url={listing.apply_url} />}
        {!page && (
          <Button asChild variant="outline" className="justify-start gap-2">
            <Link to={`/jobs/${savedJob.job_listing_id}`}>
              <Maximize2 className="h-4 w-4" aria-hidden /> Open the full page
            </Link>
          </Button>
        )}
        {!savedJob.emailed_at && (
          <button
            type="button"
            onClick={() =>
              toggleEmailed.mutate({ savedJobId: savedJob.id, emailedAt: new Date().toISOString() })
            }
            className="justify-self-start text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground pointer-coarse:min-h-11 sm:col-span-2"
          >
            I already emailed them
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * Adds the job's site to Sites to skip, so Claude Scout never brings jobs from
 * it and Apply with Claude never applies through it. The job itself stays.
 */
function NeverThisSite({ url }: { url: string | null | undefined }) {
  const host = siteOf(url);
  const { data: sites } = useSkippedSites();
  const add = useAddSkippedSite();
  // A site Scout searches asks first (`ask`); anything else just says so.
  const [note, setNote] = useState<{ text: string; ask: boolean } | null>(null);
  // An application system (Greenhouse, Workday…) is many companies' site.
  if (!host || onApplicationSystem(host)) return null;

  const listed = Array.isArray(sites) && sites.some((s) => onSite(host, s.host));
  if (listed)
    return (
      <p className="flex min-h-9 items-center gap-1.5 text-sm text-muted-foreground sm:col-span-2">
        <Ban className="h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {host} is on your{" "}
          <Link
            to="/find/claude?view=rules#sites-to-skip"
            className="font-medium text-primary underline underline-offset-2"
          >
            Sites to skip
          </Link>
          .
        </span>
      </p>
    );

  const skip = (confirm = false) =>
    add.mutate(
      { site: url ?? "", confirm },
      {
        onSuccess: () => setNote(null),
        onError: (e) =>
          setNote(
            e instanceof NeedsConfirm
              ? { text: e.why, ask: true }
              : { text: errorText(e, "Couldn't add it. Try again."), ask: false },
          ),
      },
    );
  return (
    <>
      <Button
        variant="outline"
        className="min-w-0 justify-start gap-2"
        disabled={add.isPending}
        onClick={() => skip()}
      >
        <Ban className="h-4 w-4 shrink-0" aria-hidden />
        Never this site
        <span className="min-w-0 truncate text-xs font-normal text-muted-foreground">{host}</span>
      </Button>
      {note && (
        <div
          role="alert"
          className="space-y-2 rounded-md border border-needs/40 bg-needs-soft p-2 text-sm sm:col-span-2"
        >
          <p>{note.text}</p>
          {note.ask && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={add.isPending} onClick={() => skip(true)}>
                Skip it anyway
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setNote(null)}>
                Cancel
              </Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
