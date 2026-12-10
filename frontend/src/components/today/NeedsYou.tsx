/**
 * Today's "Needs you" (spec 061, US2): one list, each row one sentence and
 * one button, built only from what the app already knows:
 *   • email updates waiting in Inbox that would move a job (Move to … here);
 *   • the application waiting on you, sites that stopped a bot, found jobs
 *     (when New for you isn't showing them), the rest of Inbox (needs_you);
 *   • follow-ups due (lib/checkIn);
 *   • requests from your AI waiting for your OK (ConfirmTray).
 */
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, Clock, Inbox, Loader2, Mail, PenLine, Search, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { ConfirmTray, usePendingCount } from "@/components/ask/ConfirmTray";
import { RowList, Row, Section } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { useNeedsYou, type NeedsYouItem } from "@/hooks/useAssistant";
import { useToday } from "@/hooks/useBots";
import { useDetectedEvents, useReviewEvent, type DetectedEvent } from "@/hooks/useEmailAccount";
import { useProfile } from "@/hooks/useProfile";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import { usePipelineStages } from "@/hooks/useTracker";
import { DEFAULT_FOLLOW_UP_DAYS, followUpsDue, type FollowUp } from "@/lib/checkIn";
import { FIND } from "@/lib/find";
import { emailSentence } from "@/lib/today";

/** Email updates shown as their own rows (the rest: one row to Inbox). */
const MOVE_ROWS = 3;

export type NeedRow =
  | { key: string; kind: "move"; event: DetectedEvent }
  | { key: string; kind: "need"; item: NeedsYouItem; title: string; detail: string }
  | { key: string; kind: "follow"; follow: FollowUp };

/** An email update that, once OK'd, moves a saved job. */
export function isMoveUpdate(ev: DetectedEvent): boolean {
  return ev.status === "pending" && !!ev.saved_job_id && !!ev.target_stage && !ev.stage_missing && !ev.cleared_at;
}

/** Every row Needs you shows, and how many things need you in all. */
export function useTodayNeeds() {
  const { data: needs, isLoading } = useNeedsYou();
  const { data: events = [] } = useDetectedEvents();
  const { data: today } = useToday();
  const { data: saved = [] } = useSavedJobs();
  const { data: stages = [] } = usePipelineStages();
  const { data: profile } = useProfile();
  const pending = usePendingCount();

  const rows = useMemo(() => {
    const out: NeedRow[] = [];
    const moves = events.filter(isMoveUpdate).slice(0, MOVE_ROWS);
    for (const ev of moves) out.push({ key: `move-${ev.id}`, kind: "move", event: ev });
    // New for you lists the found jobs: not said twice.
    const findsShown = (today?.top?.length ?? 0) > 0;
    for (const [i, item] of (needs?.items ?? []).entries()) {
      if (item.kind === "confirm") continue;
      if (item.kind === "results" && findsShown) continue;
      let title = item.title;
      if (item.kind === "email" && moves.length) {
        // The ones above are part of this count: only the rest gets a row.
        const rest = (item.count ?? 0) - moves.length;
        if (rest <= 0) continue;
        title = `${rest} more email ${rest === 1 ? "update" : "updates"}`;
      }
      out.push({ key: `need-${item.kind}-${item.run_id ?? item.site ?? i}`, kind: "need", item, title, detail: item.detail });
    }
    const follows = followUpsDue(
      saved,
      new Map(stages.map((s) => [s.id, s.name])),
      profile?.follow_up_days ?? DEFAULT_FOLLOW_UP_DAYS,
    );
    for (const f of follows) out.push({ key: `follow-${f.job.id}`, kind: "follow", follow: f });
    return out;
  }, [events, needs, today, saved, stages, profile?.follow_up_days]);

  return { rows, count: rows.length + pending, pending, loading: isLoading };
}

/** Where a needs_you item's one button goes, and its words. */
export function needButton(item: NeedsYouItem): { to: string; label: string } {
  switch (item.kind) {
    case "apply":
      return { to: item.run_id ? `/apply/${item.run_id}` : "/jobs", label: "Continue" };
    case "site_check":
      return { to: FIND.bots, label: "Open Find" };
    case "results":
      return { to: `${FIND.results}?status=new`, label: "Look at them" };
    case "email":
      return { to: "/email-updates", label: "Open Inbox" };
    default:
      return { to: "/", label: "Open" };
  }
}

const NEED_ICON: Record<string, React.ReactNode> = {
  apply: <PenLine aria-hidden />,
  site_check: <ShieldAlert aria-hidden />,
  results: <Search aria-hidden />,
  email: <Inbox aria-hidden />,
};

/** The amber tile on the left: this needs you. */
function NeedsIcon({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex size-full items-center justify-center rounded-lg bg-needs-soft text-needs [&_svg]:size-5">
      {children}
    </span>
  );
}

function MoveRow({ event, first }: { event: DetectedEvent; first: boolean }) {
  const review = useReviewEvent();
  const { title, detail } = emailSentence(event);
  const stage = event.target_stage ?? "";
  const act = (action: "apply" | "dismiss") =>
    review.mutate(
      { id: event.id, action },
      {
        onSuccess: () => {
          // The server undoes a move only; Ignore is final, as in Inbox.
          if (action === "dismiss") {
            toast.success("Left as it is");
            return;
          }
          toast.success(`Moved to ${stage}`, {
            action: {
              label: "Undo",
              onClick: () =>
                review.mutate(
                  { id: event.id, action: "undo" },
                  { onError: () => toast.error("Couldn't undo that. Try again.") },
                ),
            },
          });
        },
        onError: () => toast.error("Couldn't do that. Try again."),
      },
    );
  return (
    <Row
      icon={<NeedsIcon>{event.event_type === "interview" ? <CalendarDays aria-hidden /> : <Mail aria-hidden />}</NeedsIcon>}
      title={<span className="whitespace-normal">{title}</span>}
      detail={detail}
      trailing={
        <>
          <Button variant="ghost" disabled={review.isPending} onClick={() => act("dismiss")}>
            Ignore
          </Button>
          <Button variant={first ? "default" : "outline"} disabled={review.isPending} onClick={() => act("apply")}>
            {review.isPending && <Loader2 className="animate-spin" aria-hidden />}
            Move to {stage}
          </Button>
        </>
      }
    />
  );
}

export function NeedsYou({ rows, pending }: { rows: NeedRow[]; pending: number }) {
  return (
    <Section label="Needs you">
      {pending > 0 && <ConfirmTray quiet />}
      {rows.length === 0 ? (
        pending === 0 && <p className="text-base text-muted-foreground">Nothing needs you right now.</p>
      ) : (
        <RowList>
          {rows.map((row, i) => {
            const first = i === 0;
            if (row.kind === "move") return <MoveRow key={row.key} event={row.event} first={first} />;
            if (row.kind === "follow") {
              const l = row.follow.job.job_listing;
              return (
                <Row
                  key={row.key}
                  icon={
                    <NeedsIcon>
                      <Clock aria-hidden />
                    </NeedsIcon>
                  }
                  title={<span className="whitespace-normal">{`Follow up with ${l?.company || "the company"}`}</span>}
                  detail={`${l?.title ?? "A job"} · ${row.follow.label}`}
                  trailing={
                    <Button asChild variant={first ? "default" : "outline"}>
                      <Link to={`/jobs/${row.follow.job.job_listing_id}`}>Open the job</Link>
                    </Button>
                  }
                />
              );
            }
            const go = needButton(row.item);
            return (
              <Row
                key={row.key}
                icon={<NeedsIcon>{NEED_ICON[row.item.kind] ?? <Inbox aria-hidden />}</NeedsIcon>}
                title={<span className="whitespace-normal">{row.title}</span>}
                detail={row.detail}
                trailing={
                  <Button asChild variant={first ? "default" : "outline"}>
                    <Link to={go.to}>{go.label}</Link>
                  </Button>
                }
              />
            );
          })}
        </RowList>
      )}
    </Section>
  );
}
