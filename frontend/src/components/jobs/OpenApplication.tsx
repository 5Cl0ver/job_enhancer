/**
 * The job page's one main button (spec 061, US3): "Open application" opens
 * the posting in a new tab, and nothing more: it never starts Job Catcher
 * filling or Apply for me (the owner's call on the mockup). Job Catcher
 * fills only when you press it on the page.
 *
 * The other ways to apply stay one tap away in the page's ⋯ menu: Apply
 * for me, and Apply with my AI once an AI is connected. An application
 * already going turns the button into Continue applying. A job you applied
 * to keeps the button, quieter (spec 060). A job made from an email opens
 * the email; a job with no posting link offers to add one. Under it, one
 * quiet line says whether Job Catcher can fill it here (spec 066).
 */
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowUpRight, Loader2 } from "lucide-react";
import { useAiConnected } from "@/components/apply/ApplyChooser";
import { useApplyForMe } from "@/components/apply/ApplyForMeButton";
import { ApplyWithClaudeDialog } from "@/components/apply/ApplyWithClaudeButton";
import type { ActionMenuItem } from "@/components/kit";
import { ApplyButton, useOpenPosting, webUrl } from "@/components/jobs/ApplyButton";
import { PostingCheckLine } from "@/components/jobs/PostingCheck";
import { AddPostingLink } from "@/components/jobs/RenameJob";
import { Button } from "@/components/ui/button";
import { useJobApplyRuns } from "@/hooks/useApply";
import { useIsPhone } from "@/hooks/useIsPhone";
import { useJobCatcherHere } from "@/hooks/useJobCatcher";
import { signInFirst } from "@/lib/jobCatcher";
import { usePipelineStages } from "@/hooks/useTracker";
import { isOpenApply } from "@/lib/apply";
import { hasApplied } from "@/lib/today";
import type { JobListing, SavedJob } from "@/types/api";

export function useOpenApplication(job: JobListing, savedJob: SavedJob | null | undefined) {
  const navigate = useNavigate();
  const aiConnected = useAiConnected();
  const posting = useOpenPosting(job);
  const forMe = useApplyForMe(savedJob?.id ?? "", { lookup: false });
  const { data: runs = [] } = useJobApplyRuns(savedJob?.id);
  const { data: stages } = usePipelineStages();
  const [myAi, setMyAi] = useState(false);
  const [blocked, setBlocked] = useState(false);
  // Applied, or further on (Interview, Offer): the same test everywhere.
  const applied = hasApplied(savedJob, stages);
  const going = runs.find(isOpenApply);
  const fromEmail = savedJob?.origin === "email";
  const href = webUrl(job.apply_url);

  let main: React.ReactNode;
  if (fromEmail) main = <ApplyButton job={job} fromEmail />;
  else if (going)
    main = <Button onClick={() => navigate(`/apply/${going.id}`)}>Continue applying</Button>;
  else if (!href) main = <AddPostingLink savedJob={savedJob} />;
  else
    main = (
      <Button
        variant={applied ? "outline" : "default"}
        disabled={forMe.pending}
        onClick={() => setBlocked(!posting.open())}
      >
        {forMe.pending && <Loader2 className="animate-spin" aria-hidden />}
        Open application
        <ArrowUpRight aria-hidden />
      </Button>
    );

  const menuItems: ActionMenuItem[] = [];
  if (savedJob && href && !fromEmail && !going) {
    menuItems.push({ label: applied ? "Apply again for me" : "Apply for me", onSelect: forMe.go });
    if (aiConnected) menuItems.push({ label: "Apply with my AI", onSelect: () => setMyAi(true) });
  }

  const extras = (
    <>
      {posting.extras}
      {forMe.failed && (
        <span role="alert" className="text-sm text-problem">
          Couldn&apos;t start. Try again.
        </span>
      )}
      {blocked && href && (
        <a href={href} target="_blank" rel="noopener noreferrer" className="text-sm font-medium underline">
          Your browser stopped the new tab. Open the posting
        </a>
      )}
      {forMe.dialog}
      {savedJob && aiConnected && (
        <ApplyWithClaudeDialog savedJobId={savedJob.id} open={myAi} onOpenChange={setMyAi} />
      )}
    </>
  );
  const hint =
    href && !fromEmail && !going ? (
      <>
        {savedJob && <PostingCheckLine savedJob={savedJob} href={href} applied={applied} />}
        <CatcherHint href={href} />
      </>
    ) : null;
  return { main, menuItems, extras, applied, hint };
}

/** One quiet line: can Job Catcher fill this application here? */
function CatcherHint({ href }: { href: string }) {
  const phone = useIsPhone();
  const { data: here, isLoading } = useJobCatcherHere();
  const quiet = "text-sm text-quiet";
  if (phone) return <p className={quiet}>On a phone, fill it yourself or use Apply for me</p>;
  if (isLoading) return null;
  if (here) {
    const first = signInFirst(href);
    return (
      <p className={quiet}>
        Job Catcher is ready to fill it when you press Fill{first ? `. ${first}` : ""}
      </p>
    );
  }
  return (
    <Link to="/me/job-catcher" className={`${quiet} underline-offset-4 hover:text-foreground hover:underline`}>
      Install Job Catcher to fill forms for you
    </Link>
  );
}
