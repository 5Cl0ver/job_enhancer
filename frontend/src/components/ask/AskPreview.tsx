/**
 * The Ask bar's preview card (spec 048 B): exactly what a command will do,
 * before it does it. Commands that change something (run or stop a bot,
 * start Apply for me) need a Confirm tap; the rest open the right screen,
 * pre-filled, or answer right here (what needs me, a match, today's finds).
 * Every one runs through the same hooks the buttons use.
 */
import { Link, useNavigate } from "react-router-dom";
import { Check, ChevronRight, Loader2, Square, X, Zap } from "lucide-react";
import { toast } from "sonner";
import { DraftAnswer } from "@/components/answers/DraftAnswer";
import { useApplyForMe } from "@/components/apply/ApplyForMeButton";
import { ConfirmTray } from "@/components/ask/ConfirmTray";
import { NeedsList } from "@/components/ask/NeedsList";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStartBot, useStopBotRun, useToday } from "@/hooks/useBots";
import { useMatch } from "@/hooks/useMatch";
import { jobName, routeFor, type Command } from "@/lib/ask";

/** In words: what will happen. */
export function previewText(c: Command): string {
  switch (c.kind) {
    case "find":
      return `Search for “${c.title}”${c.place ? ` near ${c.place}` : ""} in Find Jobs.`;
    case "run_bot":
      return `Run ${c.bot.name} now. It looks on its sites and brings back the jobs that fit. It never applies.`;
    case "stop_bot":
      return `Stop ${c.bot.name}'s run. What it found so far stays.`;
    case "apply":
      return `Start Apply for me on ${jobName(c.job)}. It gets your résumé and letter ready and waits for you. Nothing is sent without your OK.`;
    case "build_resume":
      return `Open ${jobName(c.job)} and build a résumé for it from your own pieces. Nothing is saved until you approve it.`;
    case "write_letter":
      return `Open ${jobName(c.job)} and write a letter for it from your own blocks. Nothing is saved until you approve it.`;
    case "match":
      return `How well your résumé fits ${jobName(c.job)}.`;
    case "needs_me":
      return "What needs you right now:";
    case "bots_report":
      return "How your bots did today:";
    case "show_applied":
      return "Show the jobs in My Jobs you've applied to.";
    case "draft_answer":
      return `A draft answer to “${c.question}”${c.jobId ? " for this job" : ""}:`;
  }
}

function Actions({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

function CancelButton({ onDone }: { onDone: () => void }) {
  return (
    <Button size="sm" variant="ghost" className="pointer-coarse:h-11" onClick={onDone}>
      <X className="h-4 w-4" aria-hidden /> Cancel
    </Button>
  );
}

function OpenButton({ to, label, onDone }: { to: string; label: string; onDone: () => void }) {
  return (
    <Button asChild size="sm" className="gap-1 pointer-coarse:h-11">
      <Link to={to} onClick={onDone}>
        {label} <ChevronRight className="h-4 w-4" aria-hidden />
      </Link>
    </Button>
  );
}

function RunBot({ botId, onDone }: { botId: string; onDone: () => void }) {
  const start = useStartBot();
  const navigate = useNavigate();
  return (
    <Actions>
      <Button
        size="sm"
        className="gap-1.5 pointer-coarse:h-11"
        disabled={start.isPending}
        onClick={() =>
          start.mutate(botId, {
            onSuccess: (run) => {
              onDone();
              navigate(`/bots/runs/${run.id}`);
            },
            onError: (e) => toast.error(errorText(e, "Couldn't start it. Try again.")),
          })
        }
      >
        {start.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
        Confirm: run it
      </Button>
      <CancelButton onDone={onDone} />
    </Actions>
  );
}

function StopBot({ runId, onDone }: { runId: string | null; onDone: () => void }) {
  const stop = useStopBotRun();
  return (
    <Actions>
      <Button
        size="sm"
        variant="destructive"
        className="gap-1.5 pointer-coarse:h-11"
        disabled={stop.isPending || !runId}
        onClick={() =>
          runId &&
          stop.mutate(runId, {
            onSuccess: () => {
              onDone();
              toast.success("Stopped");
            },
            onError: (e) => toast.error(errorText(e, "Couldn't stop it. Try again.")),
          })
        }
      >
        {stop.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Square className="h-4 w-4" aria-hidden />}
        Confirm: stop it
      </Button>
      <CancelButton onDone={onDone} />
    </Actions>
  );
}

function Apply({ savedJobId, onDone }: { savedJobId: string; onDone: () => void }) {
  const { go, going, pending, failed, dialog } = useApplyForMe(savedJobId);
  return (
    <>
      {going && <p className="text-sm text-muted-foreground">You've already started this one.</p>}
      <Actions>
        <Button
          size="sm"
          className="gap-1.5 pointer-coarse:h-11"
          disabled={pending}
          onClick={() => {
            go();
            if (going) onDone();
          }}
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Zap className="h-4 w-4" aria-hidden />}
          {going ? "Open my application" : "Confirm: start"}
        </Button>
        <CancelButton onDone={onDone} />
      </Actions>
      {failed && (
        <p role="alert" className="text-xs text-destructive">
          Couldn't start. Try again.
        </p>
      )}
      {dialog}
    </>
  );
}

function MatchAnswer({ listingId }: { listingId: string }) {
  const { data, isLoading, isError } = useMatch(listingId);
  if (isLoading) return <Skeleton className="h-10 w-full" />;
  if (isError || !data) return <p className="text-sm text-muted-foreground">Couldn't check the match.</p>;
  if (!data.has_description) return <p className="text-sm text-muted-foreground">This job has no description to match.</p>;
  if (!data.has_resume) return <p className="text-sm text-muted-foreground">Add your résumé first to see a match.</p>;
  return (
    <div className="space-y-1 text-sm">
      <p>
        <span className="text-2xl font-semibold">{data.score}%</span> match · {data.matched.length} of{" "}
        {data.matched.length + data.missing.length} skills
      </p>
      {data.missing.length > 0 && (
        <p className="text-muted-foreground">Missing: {data.missing.slice(0, 6).join(", ")}</p>
      )}
    </div>
  );
}

function BotsAnswer() {
  const { data, isLoading, isError } = useToday();
  if (isLoading) return <Skeleton className="h-10 w-full" />;
  if (isError || !data) return <p className="text-sm text-muted-foreground">Couldn't load today's summary.</p>;
  return (
    <div className="space-y-1 text-sm">
      <p className="font-medium">{data.headline}</p>
      <p className="text-muted-foreground">
        {data.counts.new} new, {data.counts.great} great
        {data.counts.filtered ? `, ${data.counts.filtered} filtered out` : ""}.
      </p>
      {data.top.slice(0, 3).map((j) => (
        <p key={j.id} className="truncate">
          · {j.title} <span className="text-muted-foreground">at {j.company}</span>
        </p>
      ))}
    </div>
  );
}

export function AskPreview({ command, onDone }: { command: Command; onDone: () => void }) {
  const to = routeFor(command);
  let body: React.ReactNode = null;
  let actions: React.ReactNode = null;
  switch (command.kind) {
    case "run_bot":
      actions = <RunBot botId={command.bot.id} onDone={onDone} />;
      break;
    case "stop_bot":
      actions = <StopBot runId={command.bot.runId} onDone={onDone} />;
      break;
    case "apply":
      actions = <Apply savedJobId={command.job.savedJobId} onDone={onDone} />;
      break;
    case "needs_me":
      body = (
        <div className="space-y-3">
          <ConfirmTray quiet />
          <NeedsList onGo={onDone} />
        </div>
      );
      break;
    case "match":
      body = <MatchAnswer listingId={command.job.listingId} />;
      break;
    case "bots_report":
      body = <BotsAnswer />;
      break;
    case "draft_answer":
      body = <DraftAnswer key={command.question} question={command.question} jobId={command.jobId} />;
      actions = (
        <Actions>
          <Button size="sm" variant="ghost" className="pointer-coarse:h-11" onClick={onDone}>
            <X className="h-4 w-4" aria-hidden /> Close
          </Button>
        </Actions>
      );
      break;
  }
  if (!actions && to) {
    const label =
      command.kind === "find"
        ? "Search"
        : command.kind === "match"
          ? "Open job"
          : command.kind === "bots_report"
            ? "Open Bots"
            : command.kind === "show_applied"
              ? "Show"
              : "Open";
    actions = (
      <Actions>
        <OpenButton to={to} label={label} onDone={onDone} />
        <CancelButton onDone={onDone} />
      </Actions>
    );
  }
  return (
    <section
      aria-label="What will happen"
      className="min-w-0 space-y-3 break-words rounded-xl border bg-card p-3 shadow-sm"
    >
      <p className="text-sm">{previewText(command)}</p>
      {body}
      {actions}
    </section>
  );
}
