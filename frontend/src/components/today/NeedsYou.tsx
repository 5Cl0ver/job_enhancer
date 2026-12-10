/**
 * Today's "Needs you" (spec 061, US2): one list, each row one sentence and
 * one button, built only from what the app already knows:
 *   • email updates waiting in Inbox that would move a job (Move to … here);
 *   • the application waiting on you, sites that stopped a bot, found jobs
 *     (when New for you isn't showing them), the rest of Inbox (needs_you);
 *   • follow-ups due (lib/checkIn);
 *   • requests from your AI waiting for your OK (ConfirmTray).
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, Clock, Inbox, Loader2, Mail, PenLine, Search, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { ConfirmTray, usePendingCount } from "@/components/ask/ConfirmTray";
import { RowList, Row, Section } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { NEEDS_YOU_KEY, useNeedsYou, type NeedsYouItem } from "@/hooks/useAssistant";
import { useToday } from "@/hooks/useBots";
import { MOVED_SINCE, useDetectedEvents, useReviewEvent, type DetectedEvent } from "@/hooks/useEmailAccount";
import { useProfile } from "@/hooks/useProfile";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import { usePipelineStages } from "@/hooks/useTracker";
import { DEFAULT_FOLLOW_UP_DAYS, followUpsDue, type FollowUp } from "@/lib/checkIn";
import { FIND } from "@/lib/find";
import { emailSentence } from "@/lib/today";
import { api, ApiError } from "@/lib/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { EmailViewer } from "@/components/email/EmailViewer";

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

/** Emails "Not right" is setting aside (waiting for Undo): kept in the query
 * cache so they stay hidden however often the page or its rows remount. */
const ASIDE_KEY = ["today-setting-aside"] as const;

function useSettingAside(): string[] {
  const { data = [] } = useQuery<string[]>({
    queryKey: ASIDE_KEY,
    queryFn: () => [],
    initialData: [],
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return data;
}

/** Every row Needs you shows, and how many things need you in all. */
export function useTodayNeeds() {
  const { data: needs, isLoading } = useNeedsYou();
  const { data: allEvents = [] } = useDetectedEvents();
  const aside = useSettingAside();
  const events = useMemo(() => allEvents.filter((e) => !aside.includes(e.id)), [allEvents, aside]);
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
      if (item.kind === "email" && (moves.length || aside.length)) {
        // The ones above (and any being set aside) are part of this count:
        // only the rest gets a row.
        const rest = (item.count ?? 0) - moves.length - aside.length;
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
  }, [events, aside.length, needs, today, saved, stages, profile?.follow_up_days]);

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

/** How long "Not right" waits for Undo before it sets the email aside. */
const UNDO_MS = 6_000;

function MoveRow({ event, first }: { event: DetectedEvent; first: boolean }) {
  const review = useReviewEvent();
  const qc = useQueryClient();
  const [viewing, setViewing] = useState(false);
  const { title, detail } = emailSentence(event);
  const stage = event.target_stage ?? "";
  const aside = (on: boolean) =>
    qc.setQueryData<string[]>(ASIDE_KEY, (ids = []) =>
      on ? [...ids.filter((i) => i !== event.id), event.id] : ids.filter((i) => i !== event.id),
    );
  // Not right (the app misread it, or it isn't this job): nothing moves. The
  // toast decides: when it closes without Undo the email is sent, so a
  // paused toast (hovered, or the tab hidden) never sends it early. One the
  // app (or you) put on this job goes back to be placed again, as "Not this
  // job" does in Inbox; anything else is set aside.
  const placed = event.match_evidence === "likely_job" || event.match_evidence === "user_link";
  const notRight = () => {
    aside(true);
    let done = false;
    const refresh = () =>
      Promise.all(
        [["email-events"], ["email-new"], ["email-unseen"], ["job-emails"], NEEDS_YOU_KEY, ["notify-today"]].map(
          (key) => qc.invalidateQueries({ queryKey: key }),
        ),
      );
    const send = () => {
      if (done) return;
      done = true;
      void api
        .post(`/v1/email/events/${event.id}/${placed ? "unlink" : "dismiss"}`, {})
        // Once the lists know, it's no longer "being set aside": the count
        // of what's left must not take it off twice.
        .then(() => refresh().finally(() => aside(false)))
        .catch(() => {
          aside(false);
          void refresh();
          toast.error(placed ? "Couldn't send it back. Try again." : "Couldn't set it aside. Try again.");
        });
    };
    toast.success(placed ? "Taken off that job. Inbox will ask which job it is" : "Set aside, no job moved. It's under Inbox › All updates › Done", {
      duration: UNDO_MS,
      onAutoClose: send,
      onDismiss: send,
      action: {
        label: "Undo",
        onClick: () => {
          done = true;
          aside(false);
        },
      },
    });
  };
  const act = (action: "apply") =>
    review.mutate(
      { id: event.id, action },
      {
        onSuccess: () => {
          toast.success(`Moved to ${stage}`, {
            action: {
              label: "Undo",
              onClick: () =>
                review.mutate(
                  { id: event.id, action: "undo" },
                  {
                    onSuccess: (out) => void (out?.moved_since && toast(MOVED_SINCE)),
                    onError: () => toast.error("Couldn't undo that. Try again."),
                  },
                ),
            },
          });
        },
        // The server's own words ("already at or past that stage").
        onError: (e) => toast.error(e instanceof ApiError && e.message ? e.message : "Couldn't do that. Try again."),
      },
    );
  return (
    <Row
      icon={<NeedsIcon>{event.event_type === "interview" ? <CalendarDays aria-hidden /> : <Mail aria-hidden />}</NeedsIcon>}
      title={<span className="whitespace-normal">{title}</span>}
      detail={
        <>
          {detail}{" "}
          <button
            type="button"
            onClick={() => setViewing(true)}
            className="font-medium text-foreground underline underline-offset-2"
          >
            Show email
          </button>
          <EmailViewer
            eventId={viewing ? event.id : null}
            mailLink={event.mail_link}
            searchLink={event.mail_search_link}
            onClose={() => setViewing(false)}
          />
        </>
      }
      trailing={
        <>
          <Button variant="ghost" disabled={review.isPending} onClick={notRight}>
            Not right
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
