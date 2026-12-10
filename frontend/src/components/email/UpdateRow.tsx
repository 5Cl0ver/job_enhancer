/**
 * One email update in Inbox › All updates (spec 058 E2): its kind, the job
 * and the email's date on one line, what it's waiting for under it, and at
 * most three buttons. Tap the line to open it: what the email says, where the
 * job is, why the app decided, the email itself, and the job. Every earlier
 * action is still here (pick the job, add it as a new job, apply the update,
 * got it, undo, wrong job, put it there, view the email); handling an update
 * moves it to Done, with Undo in the note that follows.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import {
  Briefcase,
  CalendarCheck,
  ChevronDown,
  ClipboardList,
  Gift,
  Link2,
  Loader2,
  MailCheck,
  Mail,
  MessageSquare,
  XCircle,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { ApiError } from "@/lib/api";
import {
  useAnswerQuestion,
  useClearUpdates,
  useKeepOnJob,
  useReviewEvent,
  useTrackEvent,
  undoSaid,
  type DetectedEvent,
} from "@/hooks/useEmailAccount";
import { useLinkEvent, useUndoUnlink, useUnlinkEvent } from "@/hooks/useJobLinks";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import {
  doneStatus,
  emailWhen,
  question,
  reason,
  rowState,
  rowStatus,
  rowTitle,
  sentence,
} from "@/lib/emailUpdates";
import { Button } from "@/components/ui/button";
import { JobPicker } from "@/components/jobs/SameJob";
import { EmailViewer } from "@/components/email/EmailViewer";
import { cn } from "@/lib/utils";

const LOOK: Record<string, { icon: LucideIcon; tone: string }> = {
  interview: { icon: CalendarCheck, tone: "bg-done-soft text-done" },
  assessment: { icon: ClipboardList, tone: "bg-needs-soft text-needs" },
  offer: { icon: Gift, tone: "bg-done-soft text-done" },
  rejected: { icon: XCircle, tone: "bg-problem-soft text-problem" },
  applied: { icon: MailCheck, tone: "bg-info-soft text-info" },
  recruiter: { icon: MessageSquare, tone: "bg-boost-soft text-boost" },
};
const FALLBACK = { icon: Briefcase, tone: "bg-muted text-muted-foreground" };

/** Buttons a thumb can hit on a phone (44px). */
const BTN = "max-sm:h-11 pointer-coarse:h-11";

function errorText(e: unknown): string {
  return e instanceof ApiError ? e.message : "That didn't work. Try again.";
}

const LOOKED_AT_WHY: Record<string, string> = {
  job_alert: "It looks like a job alert.",
  digest: "It looks like a list of jobs.",
  no_saved_job: "It isn't about one of your saved jobs.",
};

export function UpdateRow({
  ev,
  done = false,
  when,
  found,
  justFound = false,
}: {
  ev: DetectedEvent;
  done?: boolean;
  /** The time or date on the row ("9:14 AM", "Nov 12"). */
  when?: string;
  /** "Email came: … · Found by the app: …" for the opened row. */
  found?: string;
  /** Found by the latest check: a small dot. */
  justFound?: boolean;
}) {
  const state = rowState(ev);
  const [open, setOpen] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [another, setAnother] = useState(false);
  const [adding, setAdding] = useState(false);
  const [company, setCompany] = useState(ev.company ?? "");
  const [title, setTitle] = useState(ev.title ?? "");

  const clear = useClearUpdates();
  const review = useReviewEvent();
  const answer = useAnswerQuestion();
  const track = useTrackEvent();
  const link = useLinkEvent();
  const unlink = useUnlinkEvent();
  const undoUnlink = useUndoUnlink();
  const keep = useKeepOnJob();
  const all = [clear, review, answer, track, link, unlink, keep];
  const busy = all.some((m) => m.isPending);
  const failed = all.find((m) => m.isError);

  // The app placed it from the company alone: "Wrong job" sends it back to be
  // placed by hand, and it's never put on this job again.
  const guessed = ev.match_evidence === "likely_job";
  const placed = guessed || ev.match_evidence === "user_link";
  const { icon: Icon, tone } = LOOK[ev.event_type] ?? FALLBACK;
  const jobLink = ev.job_listing_id ? `/jobs/${ev.job_listing_id}` : null;

  const undoMove = (id: string) =>
    review.mutate(
      { id, action: "undo" },
      {
        // An update you approved comes back to New; one the scan moved stays
        // under Done. A job moved on since stays where it is.
        onSuccess: (out) =>
          toast(
            undoSaid(
              out,
              out?.status === "dismissed" ? "Put back where it was. It's under Done." : "Put back where it was. It's in New again.",
            ),
          ),
      },
    );

  const doClear = () =>
    clear.mutate(
      { pick: { ids: [ev.id] } },
      {
        onSuccess: (r) =>
          r.changed === 0 && r.skipped
            ? toast("This still needs you, so it stays in New.")
            : toast("Cleared. It's under Done.", {
                action: { label: "Undo", onClick: () => clear.mutate({ pick: { ids: [ev.id] }, back: true }) },
              }),
      },
    );
  const moveBack = () =>
    clear.mutate(
      { pick: { ids: [ev.id] }, back: true },
      { onSuccess: () => toast("Moved back to New.") },
    );
  const apply = () =>
    review.mutate(
      { id: ev.id, action: "apply" },
      {
        onSuccess: () =>
          toast(ev.target_stage ? `Moved to ${ev.target_stage}.` : "Done.", {
            action: { label: "Undo", onClick: () => undoMove(ev.id) },
          }),
      },
    );
  const wrongJob = () =>
    placed
      ? unlink.mutate(
          { lead: ev.id, repeats: [] },
          {
            onSuccess: (r) =>
              toast("Sent back. Pick the right job in New.", {
                action: {
                  label: "Undo",
                  // Exactly as it was (its job, stage and times), not a new link.
                  onClick: () =>
                    undoUnlink.mutate(r.steps, {
                      onError: () => toast.error("Couldn't undo that. Try again."),
                    }),
                },
              }),
          },
        )
      : review.mutate(
          { id: ev.id, action: "dismiss" },
          { onSuccess: () => toast("Set aside. It's under Done.") },
        );
  const linkTo = (savedJobId: string) =>
    link.mutate(
      { lead: ev, repeats: [], savedJobId },
      {
        onSuccess: (r) => {
          setPicking(false);
          toast(`Put on ${r.done.title ?? "your job"}.`, {
            action: {
              label: "Undo",
              onClick: () => unlink.mutate({ lead: r.done.id, repeats: r.repeats }),
            },
          });
        },
      },
    );
  /** "Another job…" on a question: any saved job, like the candidates. */
  const answerWith = (savedJobId: string) =>
    answer.mutate(
      { id: ev.id, savedJobId },
      {
        onSuccess: (d) => {
          setAnother(false);
          toast(`Moved to ${d.target_stage ?? "its stage"}.`, {
            action: { label: "Undo", onClick: () => undoMove(ev.id) },
          });
        },
      },
    );
  const addNew = () => {
    if (!company.trim() || !title.trim()) {
      setOpen(true);
      setAdding(true);
      return;
    }
    track.mutate(
      { lead: ev, repeats: [], company: company.trim(), title: title.trim() },
      { onSuccess: (d) => toast(`Added to My Jobs${d.target_stage ? ` in ${d.target_stage}` : ""}.`) },
    );
  };

  const openJob = jobLink && (
    <Button key="job" size="sm" variant="outline" className={BTN} asChild>
      <Link to={jobLink}>Open job</Link>
    </Button>
  );
  const clearBtn = (
    <Button key="clear" size="sm" variant="ghost" className={BTN} disabled={busy} onClick={doClear}>
      Clear
    </Button>
  );
  const spin = busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />;

  let actions: React.ReactNode[];
  if (done) {
    actions = [
      openJob,
      (ev.status === "applied" || ev.status === "auto_applied") && (
        <Button
          key="undo"
          size="sm"
          variant="outline"
          className={BTN}
          disabled={busy}
          // Put on a job by the app's guess or by your own pick: undoing it
          // is "Wrong job" (it goes back to New to place again).
          onClick={() => (placed ? wrongJob() : undoMove(ev.id))}
        >
          Undo move
        </Button>
      ),
      <Button key="back" size="sm" variant="ghost" className={BTN} disabled={busy} onClick={moveBack}>
        Move back to New
      </Button>,
    ];
  } else if (state === "question") {
    actions = [
      <Button
        key="pick"
        size="sm"
        className={cn("gap-1", BTN)}
        disabled={busy}
        onClick={() => {
          setOpen(true);
          setPicking(true);
        }}
      >
        <Link2 className="h-3.5 w-3.5" aria-hidden /> Pick job
      </Button>,
    ];
  } else if (state === "unsure") {
    actions = [
      <Button
        key="pick"
        size="sm"
        className={cn("gap-1", BTN)}
        disabled={busy}
        onClick={() => {
          link.reset();
          setPicking(true);
        }}
      >
        <Link2 className="h-3.5 w-3.5" aria-hidden /> Pick job
      </Button>,
      <Button key="add" size="sm" variant="outline" className={BTN} disabled={busy} onClick={addNew}>
        Add as new job
      </Button>,
    ];
  } else if (state === "waiting") {
    const label = !ev.target_stage
      ? "Apply update"
      : ev.current_stage === ev.target_stage
        ? "Got it"
        : `Move to ${ev.target_stage}`;
    actions = [
      <Button key="apply" size="sm" className={cn("gap-1", BTN)} disabled={busy || ev.stage_missing} onClick={apply}>
        {review.isPending && spin}
        {label}
      </Button>,
      <Button key="wrong" size="sm" variant="outline" className={BTN} disabled={busy} onClick={wrongJob}>
        Wrong job
      </Button>,
    ];
  } else if (state === "moved") {
    actions = [
      openJob,
      <Button
        key="undo"
        size="sm"
        variant="outline"
        className={BTN}
        disabled={busy}
        onClick={() => (guessed ? wrongJob() : undoMove(ev.id))}
      >
        {guessed ? "Wrong job" : "Undo"}
      </Button>,
      clearBtn,
    ];
  } else if (state === "other" && ev.status === "skipped") {
    actions = [
      <Button
        key="put"
        size="sm"
        variant="outline"
        className={BTN}
        disabled={busy}
        onClick={() => {
          setOpen(true);
          setPicking(true);
        }}
      >
        It's about my job
      </Button>,
      clearBtn,
    ];
  } else {
    actions = [openJob, clearBtn];
  }

  return (
    <li className={cn("rounded-lg border bg-card", state === "question" && !done && "border-needs/40")}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-muted/40 sm:px-4"
      >
        <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full", tone)}>
          <Icon className="h-4 w-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            {justFound && (
              <span
                className="h-2 w-2 shrink-0 rounded-full bg-primary"
                role="img"
                aria-label="Found by the last check"
                title="Found by the last check"
              />
            )}
            <span className="block truncate text-sm font-medium">{rowTitle(ev)}</span>
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {/* Done never says "Waiting…": it says what happened. */}
            {done ? doneStatus(ev) : rowStatus(ev)} · {when ?? emailWhen(ev)}
          </span>
        </span>
        <ChevronDown
          className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
          aria-hidden
        />
      </button>

      {open && (
        <div className="space-y-2.5 border-t px-3 py-3 text-sm [overflow-wrap:anywhere] sm:px-4">
          <p className="leading-snug">
            {state === "question" ? question(ev) : sentence(ev)}
            {ev.target_stage && ev.saved_job_id && (
              <span className="text-muted-foreground">
                {" "}
                Job: {ev.current_stage ?? "no stage yet"} → {ev.target_stage}.
              </span>
            )}
          </p>
          {found && <p className="text-xs text-muted-foreground">{found}</p>}
          {state === "other" && ev.skip_reason && (
            <p className="text-xs text-muted-foreground">{LOOKED_AT_WHY[ev.skip_reason]}</p>
          )}
          {reason(ev) && <p className="text-xs text-muted-foreground">{reason(ev)}</p>}
          {ev.stage_missing && (
            <p className="text-xs text-needs">
              Your “{ev.target_stage}” stage no longer exists, so this can&apos;t be applied.
            </p>
          )}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md bg-muted/40 p-2.5 text-xs">
            <dt className="text-muted-foreground">Email</dt>
            <dd>{ev.subject || "(no subject)"}</dd>
            <dt className="text-muted-foreground">From</dt>
            <dd>{ev.from_addr}</dd>
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className={cn("gap-1.5", BTN)} onClick={() => setViewing(true)}>
              <Mail className="h-3.5 w-3.5" aria-hidden /> View email
            </Button>
            {jobLink && (
              <Button size="sm" variant="outline" className={BTN} asChild>
                <Link to={jobLink}>Open job</Link>
              </Button>
            )}
          </div>

          {state === "question" && picking && !done && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Which job is it?">
              {(ev.candidates ?? []).map((c) =>
                c.saved_job_id ? (
                  <Button
                    key={c.saved_job_id}
                    size="sm"
                    variant="outline"
                    className={cn("h-auto whitespace-normal py-1.5 text-left", BTN)}
                    disabled={busy}
                    onClick={() =>
                      answer.mutate(
                        { id: ev.id, savedJobId: c.saved_job_id! },
                        {
                          onSuccess: (d) =>
                            toast(`Moved to ${d.target_stage ?? "its stage"}.`, {
                              action: { label: "Undo", onClick: () => undoMove(ev.id) },
                            }),
                        },
                      )
                    }
                  >
                    {c.title} · {c.company}
                  </Button>
                ) : null,
              )}
              <Button
                size="sm"
                variant="outline"
                className={BTN}
                disabled={busy}
                onClick={() => {
                  answer.reset();
                  setAnother(true);
                }}
              >
                Another job…
              </Button>
              <Button size="sm" variant="ghost" className={BTN} disabled={busy} onClick={wrongJob}>
                None of these
              </Button>
            </div>
          )}

          {state === "unsure" && adding && !done && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                Check the company and the job title, then save it to My Jobs.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  aria-label="Company"
                  placeholder="Company"
                  className="h-9 rounded-md border bg-background px-2 text-sm pointer-coarse:h-11 pointer-coarse:text-base"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                />
                <input
                  aria-label="Job title"
                  placeholder="Job title"
                  className="h-9 rounded-md border bg-background px-2 text-sm pointer-coarse:h-11 pointer-coarse:text-base"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
              <Button size="sm" className={BTN} disabled={busy} onClick={addNew}>
                Save to My Jobs
              </Button>
            </div>
          )}

          {state === "other" && ev.status === "skipped" && picking && !done && (
            <KeepPicker
              busy={busy}
              onPick={(savedJobId) =>
                keep.mutate(
                  { id: ev.id, savedJobId },
                  { onSuccess: () => toast("Put on your job. It's under Done.") },
                )
              }
            />
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 px-3 pb-2.5 pl-14 max-sm:pl-3 max-sm:*:flex-1 sm:px-4 sm:pl-15">
        {actions}
      </div>
      {failed && <p className="px-3 pb-2 text-xs text-destructive sm:px-4">{errorText(failed.error)}</p>}

      <JobPicker
        source={{ event: ev.id }}
        open={picking && state === "unsure"}
        onOpenChange={setPicking}
        title="Which job is this about?"
        description="Pick the job this email is about. The job moves forward to match the email, and later emails from this sender go there by themselves."
        onPick={(o) => linkTo(o.saved_job_id)}
        busy={busy}
        error={link.isError ? errorText(link.error) : null}
        footer={
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setPicking(false);
              addNew();
            }}
          >
            It&apos;s not saved: add it as a new job
          </Button>
        }
      />
      <JobPicker
        source={{ event: ev.id }}
        open={another && state === "question"}
        onOpenChange={setAnother}
        title="Which job is this about?"
        description="Pick the job this email is about. The job moves forward to match the email."
        onPick={(o) => answerWith(o.saved_job_id)}
        busy={busy}
        error={answer.isError ? errorText(answer.error) : null}
      />
      <EmailViewer
        eventId={viewing ? ev.id : null}
        mailLink={ev.mail_link}
        searchLink={ev.mail_search_link}
        onClose={() => setViewing(false)}
      />
    </li>
  );
}

/** "It's about my job": put a looked-at email on the saved job you pick. */
export function KeepPicker({ busy, onPick }: { busy: boolean; onPick: (savedJobId: string) => void }) {
  const { data: saved = [] } = useSavedJobs();
  const [jobId, setJobId] = useState("");
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <select
        aria-label="Which saved job is this email about?"
        className="h-9 min-w-0 flex-1 rounded-md border border-input bg-transparent px-3 text-sm pointer-coarse:h-11 pointer-coarse:text-base"
        value={jobId}
        onChange={(e) => setJobId(e.target.value)}
      >
        <option value="">Pick the job…</option>
        {saved
          .filter((sj) => !sj.is_archived)
          .map((sj) => (
            <option key={sj.id} value={sj.id}>
              {sj.job_listing.title} · {sj.job_listing.company}
            </option>
          ))}
      </select>
      <Button size="sm" className={BTN} disabled={!jobId || busy} onClick={() => onPick(jobId)}>
        Put it there
      </Button>
    </div>
  );
}
