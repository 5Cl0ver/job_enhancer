/**
 * One update in the Inbox (spec 051 US2, 061 US8): who it's from and which
 * job, then one sentence ("They want to schedule an interview. Move this job
 * to Interview?"), one main and one quiet action, and Show email. Rarer things
 * (details, open the job, clear it) sit in its ⋯ menu.
 *
 * Acting hands the page a one-line result ("Moved Platform Engineer to
 * Interview · Undo") that stands in for the row for a few seconds. "Not this
 * job" and "None of these" wait those seconds before they happen, so Undo
 * simply doesn't send them.
 */
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/api";
import {
  useAnswerQuestion,
  useClearUpdates,
  useKeepOnJob,
  useReviewEvent,
  useTrackEvent,
  useUnkeep,
  MOVED_SINCE,
  undoSaid,
  type DetectedEvent,
} from "@/hooks/useEmailAccount";
import { useLinkEvent, useUndoUnlink, useUnlinkEvent } from "@/hooks/useJobLinks";
import { reason, rowState } from "@/lib/emailUpdates";
import { askOf, jobName, mainLabel, saidOf, whoOf } from "@/lib/inboxSections";
import { dateTimeText } from "@/lib/inboxChecks";
import { ActionMenu, type ActionMenuItem } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { JobPicker } from "@/components/jobs/SameJob";
import { EmailViewer } from "@/components/email/EmailViewer";
import { KeepPicker } from "@/components/email/UpdateRow";
import { ChangeJob } from "@/components/email/InboxChecks";
import { cn } from "@/lib/utils";

/** What an action left behind: one line with Undo, standing in for the row. */
export interface InboxResult {
  id: string;
  text: string;
  undo?: () => void;
  /** Done only once Undo has gone (or the page closes). */
  commit?: () => void;
  /** The POST that does `commit`, sent as a keepalive if the tab closes first. */
  exitPath?: string;
}

const BTN = "h-11 md:h-10";

const LOOKED_AT_WHY: Record<string, string> = {
  job_alert: "It looks like a job alert.",
  digest: "It looks like a list of jobs.",
  no_saved_job: "It isn't about one of your saved jobs.",
};

function errorText(e: unknown): string {
  return e instanceof ApiError ? e.message : "That didn't work. Try again.";
}

export function InboxRow({
  ev,
  onResult,
  found,
  checkAt,
  quiet = false,
}: {
  ev: DetectedEvent;
  onResult: (r: InboxResult) => void;
  /** "Email came: … · Found by the app: …" under details. */
  found?: string;
  /** When the email check that found it ran (062/063): "Found by the check on …". */
  checkAt?: string | null;
  /** In a folded section: smaller, no main button. */
  quiet?: boolean;
}) {
  const state = rowState(ev);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [details, setDetails] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const [changing, setChanging] = useState(false);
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
  const unkeep = useUnkeep();
  const all = [clear, review, answer, track, link, unlink, keep];
  const busy = all.some((m) => m.isPending);
  const failed = all.find((m) => m.isError);

  const guessed = ev.match_evidence === "likely_job";
  const placed = guessed || ev.match_evidence === "user_link";
  const jobLink = ev.job_listing_id ? `/jobs/${ev.job_listing_id}` : null;
  const name = jobName(ev);
  // A job moved on since stays where it is, and says so.
  const undoMove = () =>
    review.mutate(
      { id: ev.id, action: "undo" },
      { onSuccess: (out) => void (out?.moved_since && toast(MOVED_SINCE)) },
    );

  const doClear = () =>
    clear.mutate(
      { pick: { ids: [ev.id] } },
      {
        onSuccess: (r) =>
          r.changed === 0 && r.skipped
            ? toast("This still needs you, so it stays here.")
            : onResult({
                id: ev.id,
                text: "Cleared from your Inbox",
                undo: () => clear.mutate({ pick: { ids: [ev.id] }, back: true }),
              }),
      },
    );
  // A stage that's gone: nothing can move, so "Got it" sets it aside.
  const gotItGone = () =>
    review.mutate(
      { id: ev.id, action: "dismiss" },
      { onSuccess: () => onResult({ id: ev.id, text: "Set aside, no job moved. It's under All updates › Done" }) },
    );
  const apply = () =>
    review.mutate(
      { id: ev.id, action: "apply" },
      {
        onSuccess: () =>
          onResult({
            id: ev.id,
            text:
              ev.target_stage && ev.current_stage !== ev.target_stage
                ? `Moved ${name} to ${ev.target_stage}`
                : `Noted on ${name}`,
            undo: undoMove,
          }),
      },
    );
  /** Not this job: an app or hand placement goes back to be placed again;
   * anything else is set aside once Undo has gone. */
  const notThisJob = () => {
    if (placed && ev.saved_job_id) {
      unlink.mutate(
        { lead: ev.id, repeats: [] },
        {
          onSuccess: (r) =>
            onResult({
              id: ev.id,
              text: "Taken off that job. It's under Needs you, asking which job",
              // Exactly as it was (its job, stage and times), not a new link.
              undo: () =>
                undoUnlink.mutate(r.steps, {
                  onError: () => toast.error("Couldn't undo that. Try again."),
                }),
            }),
        },
      );
      return;
    }
    onResult({
      id: ev.id,
      text: "Set aside, no job moved. It's under All updates › Done",
      exitPath: `/v1/email/events/${ev.id}/dismiss`,
      // Straight to the server: by then this row (and its hooks) is gone.
      commit: () =>
        void api
          .post(`/v1/email/events/${ev.id}/dismiss`, {})
          .catch(() => toast.error("Couldn't set it aside. Try again."))
          .finally(() => {
            // As useReviewEvent does, so the Inbox badge follows.
            for (const key of ["email-events", "email-new", "email-unseen", "job-emails"])
              qc.invalidateQueries({ queryKey: [key] });
          }),
    });
  };
  const wrongReading = () =>
    onResult({
      id: ev.id,
      text: "Set aside, no job moved. It's under All updates › Done",
      exitPath: `/v1/email/events/${ev.id}/dismiss`,
      commit: () =>
        void api
          .post(`/v1/email/events/${ev.id}/dismiss`, {})
          .catch(() => toast.error("Couldn't set it aside. Try again."))
          .finally(() => {
            for (const key of ["email-events", "email-new", "email-unseen", "job-emails"])
              qc.invalidateQueries({ queryKey: [key] });
          }),
    });
  const linkTo = (savedJobId: string) =>
    link.mutate(
      { lead: ev, repeats: [], savedJobId },
      {
        onSuccess: (r) => {
          setPicking(false);
          onResult({
            id: ev.id,
            text: `Put on ${r.done.title ?? "your job"}`,
            undo: () => unlink.mutate({ lead: r.done.id, repeats: r.repeats }),
          });
        },
      },
    );
  /** "Another job…" on a question: any saved job, like the candidates. */
  const answerWith = (o: { saved_job_id: string; title: string }) =>
    answer.mutate(
      { id: ev.id, savedJobId: o.saved_job_id },
      {
        onSuccess: (d) => {
          setPicking(false);
          onResult({
            id: ev.id,
            text: `Moved ${o.title} to ${d.target_stage ?? "its stage"}`,
            undo: undoMove,
          });
        },
      },
    );
  const addNew = () => {
    if (!company.trim() || !title.trim()) {
      setAdding(true);
      return;
    }
    track.mutate(
      { lead: ev, repeats: [], company: company.trim(), title: title.trim() },
      {
        onSuccess: (d) =>
          onResult({
            id: ev.id,
            text: `Added ${title.trim()} to My Jobs${d.target_stage ? ` in ${d.target_stage}` : ""}`,
          }),
      },
    );
  };
  const putOn = (savedJobId: string) =>
    keep.mutate(
      { id: ev.id, savedJobId },
      {
        onSuccess: () =>
          onResult({ id: ev.id, text: "Put on your job", undo: () => unkeep.mutate(ev.id) }),
      },
    );

  // One main and one quiet action, by what the update waits for.
  let main: React.ReactNode = null;
  let second: React.ReactNode = null;
  const spin = busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />;
  if (state === "waiting") {
    main = ev.stage_missing ? (
      <Button className={BTN} disabled={busy} onClick={gotItGone}>
        Got it
      </Button>
    ) : (
      <Button className={BTN} disabled={busy} onClick={apply}>
        {review.isPending && spin}
        {mainLabel(ev)}
      </Button>
    );
    second = (
      <Button variant="secondary" className={BTN} disabled={busy} onClick={notThisJob}>
        Not this job
      </Button>
    );
  } else if (state === "question") {
    const options = (ev.candidates ?? []).filter((c) => c.saved_job_id).slice(0, 4);
    main = options.map((c) => (
      <Button
        key={c.saved_job_id}
        variant="secondary"
        className="h-auto min-h-11 max-w-full justify-start whitespace-normal text-left max-sm:w-full md:min-h-10"
        disabled={busy}
        onClick={() =>
          answer.mutate(
            { id: ev.id, savedJobId: c.saved_job_id! },
            {
              onSuccess: (d) =>
                onResult({
                  id: ev.id,
                  text: `Moved ${c.title} to ${d.target_stage ?? "its stage"}`,
                  undo: undoMove,
                }),
            },
          )
        }
      >
        {c.title} · {c.company}
      </Button>
    ));
    second = (
      <>
        <Button
          variant="secondary"
          className={BTN}
          disabled={busy}
          onClick={() => {
            answer.reset();
            setPicking(true);
          }}
        >
          Another job…
        </Button>
        <Button variant="ghost" className={BTN} disabled={busy} onClick={notThisJob}>
          None of these
        </Button>
      </>
    );
  } else if (state === "unsure") {
    main = (
      <Button
        className={BTN}
        disabled={busy}
        onClick={() => {
          link.reset();
          setPicking(true);
        }}
      >
        Pick the job
      </Button>
    );
    second = (
      <Button variant="secondary" className={BTN} disabled={busy} onClick={addNew}>
        Add as new job
      </Button>
    );
  } else if (state === "noted") {
    main = (
      <Button className={BTN} disabled={busy} onClick={doClear}>
        Got it
      </Button>
    );
    second = jobLink && (
      <Button asChild variant="secondary" className={BTN}>
        <Link to={jobLink}>Open job</Link>
      </Button>
    );
  } else if (state === "moved") {
    second = (
      <Button
        variant="secondary"
        className={BTN}
        disabled={busy}
        onClick={() =>
          guessed
            ? notThisJob()
            : review.mutate(
                { id: ev.id, action: "undo" },
                { onSuccess: (out) => onResult({ id: ev.id, text: undoSaid(out, `Put ${name} back where it was`) }) },
              )
        }
      >
        {guessed ? "Wrong job" : "Undo"}
      </Button>
    );
  } else if (ev.status === "skipped") {
    second = (
      <Button variant="secondary" className={BTN} disabled={busy} onClick={() => setKeeping((k) => !k)}>
        It&apos;s about my job
      </Button>
    );
  } else {
    second = (
      <Button variant="secondary" className={BTN} disabled={busy} onClick={doClear}>
        Got it
      </Button>
    );
  }

  const menu: ActionMenuItem[] = [
    { label: details ? "Hide details" : "Show details", onSelect: () => setDetails((d) => !d) },
  ];
  // The app read the email wrong ("it's not a rejection"): set it aside, nothing moves.
  if (state === "waiting" || state === "question" || state === "unsure")
    menu.push({ label: "It says something else", onSelect: wrongReading, disabled: busy });
  // On the wrong job: put it on the right one, or none (064).
  if (state === "noted") menu.push({ label: "Wrong job? Change", onSelect: () => setChanging(true) });
  if (jobLink && state !== "noted") menu.push({ label: "Open job", onSelect: () => navigate(jobLink) });
  // What still waits for your answer can't be cleared: answer it, or set it aside.
  const waits = state === "waiting" || state === "question" || state === "unsure";
  if (state !== "noted" && !waits && !(state === "other" && ev.status !== "skipped"))
    menu.push({ label: "Clear from Inbox", onSelect: doClear, disabled: busy });

  const question = state === "question" || state === "unsure";
  // Always a day and a time: when the email came (or, for an old row, when it was found).
  const time = ev.email_date ? `came ${dateTimeText(ev.email_date)}` : `found ${dateTimeText(ev.created_at)}`;

  return (
    <li
      className={cn(
        "flex flex-col rounded-card border bg-card [overflow-wrap:anywhere]",
        quiet ? "gap-2.5 p-4" : "gap-3.5 p-4 md:p-5",
      )}
      aria-label={`${whoOf(ev)}${ev.title ? `, ${ev.title}` : ""}`}
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold",
            question ? "bg-secondary text-muted-foreground" : "bg-primary text-primary-foreground",
          )}
        >
          {question ? "?" : whoOf(ev).charAt(0).toUpperCase()}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[15px] font-semibold">{whoOf(ev)}</span>
          {ev.title && <span className="truncate text-[13px] text-muted-foreground">{ev.title}</span>}
          <span className="text-[13px] text-quiet">Email {time}</span>
          <span className="text-[13px] text-quiet">
            {checkAt ? `Found by the check on ${dateTimeText(checkAt)}` : `Found ${dateTimeText(ev.created_at)}`}
          </span>
        </span>
        <ActionMenu label={`More for ${whoOf(ev)}`} items={menu} className="-mr-2" />
      </div>

      <p className={cn("leading-snug", quiet ? "text-base" : "text-[17px] md:text-lg")}>
        {saidOf(ev)} <span className="font-semibold">{askOf(ev)}</span>
      </p>

      {(main || second) && (
        <div
          className={cn(
            "flex flex-wrap gap-2",
            // Two actions share a phone's width; a list of jobs stacks.
            !quiet && state !== "question" && "max-sm:[&>*:first-child]:flex-1",
          )}
        >
          {main}
          {second}
        </div>
      )}

      {keeping && ev.status === "skipped" && <KeepPicker busy={busy} onPick={putOn} />}
      {changing && state === "noted" && <ChangeJob ev={ev} onDone={() => setChanging(false)} />}

      {adding && state === "unsure" && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">Check the company and the job title, then save it to My Jobs.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              aria-label="Company"
              placeholder="Company"
              className="h-11 rounded-md border bg-background px-3 text-base md:h-9 md:text-sm"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
            />
            <input
              aria-label="Job title"
              placeholder="Job title"
              className="h-11 rounded-md border bg-background px-3 text-base md:h-9 md:text-sm"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <Button className={BTN} disabled={busy} onClick={addNew}>
            Save to My Jobs
          </Button>
        </div>
      )}

      {details && (
        <div className="space-y-1.5 rounded-lg bg-secondary px-3 py-2.5 text-sm">
          {found && <p className="text-muted-foreground">{found}</p>}
          {reason(ev) && <p className="text-muted-foreground">{reason(ev)}</p>}
          {ev.skip_reason && <p className="text-muted-foreground">{LOOKED_AT_WHY[ev.skip_reason]}</p>}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="text-muted-foreground">Email</dt>
            <dd>{ev.subject || "(no subject)"}</dd>
            <dt className="text-muted-foreground">From</dt>
            <dd>{ev.from_addr}</dd>
          </dl>
        </div>
      )}

      <button
        type="button"
        onClick={() => setViewing(true)}
        className="self-start text-sm text-quiet underline-offset-2 hover:text-foreground hover:underline"
      >
        Show email
      </button>
      {failed && <p className="text-sm text-problem">{errorText(failed.error)}</p>}

      <JobPicker
        source={{ event: ev.id }}
        open={picking && (state === "unsure" || state === "question")}
        onOpenChange={setPicking}
        title="Which job is this about?"
        description="Pick the job this email is about. The job moves forward to match the email, and later emails from this sender go there by themselves."
        onPick={(o) => (state === "question" ? answerWith(o) : linkTo(o.saved_job_id))}
        busy={busy}
        error={
          link.isError ? errorText(link.error) : answer.isError ? errorText(answer.error) : null
        }
        footer={
          state === "unsure" && (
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
          )
        }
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
