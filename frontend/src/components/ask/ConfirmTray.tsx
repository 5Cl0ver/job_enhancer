/**
 * "Waiting for your OK" (spec 048 B): what a connected AI (Claude, Grok…)
 * asked to do that needs your tap first — "Mark Acme — Help Desk Analyst as
 * applied". Confirm runs it once; Decline drops it. Ones that waited too long
 * stay greyed until cleared. The same cards on a computer and a phone.
 */
import { useEffect, useRef, useState } from "react";
import { Check, Clock, Loader2, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { CountBadge } from "@/components/layout/PhoneNav";
import { errorText } from "@/components/scout/errorText";
import {
  useConfirmAction,
  useDeclineAction,
  usePending,
  useVia,
  type PendingCard,
} from "@/hooks/useAssistant";
import { ApiError } from "@/lib/api";
import { answeredElsewhere, asQuestion, timeLeft, trayCards } from "@/lib/confirmTray";
import { cn } from "@/lib/utils";

/** The clock the cards read, ticking every 15 seconds. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

/** The cards to show, keeping ones that timed out while shown. */
function useTray() {
  const { data: current = [], isError, refetch } = usePending();
  const seen = useRef(new Map<string, PendingCard>());
  const [done, setDone] = useState<Set<string>>(new Set());
  const [timedOut, setTimedOut] = useState<Set<string>>(new Set());
  const now = useNow();
  // Answered elsewhere (gone from the server before its time ran out): done
  // for good, never "Timed out" later.
  const gone = useRef(new Set<string>());
  for (const c of current) seen.current.set(c.confirm_id, c);
  for (const id of answeredElsewhere(current, seen.current, timedOut, Date.now())) {
    gone.current.add(id);
    seen.current.delete(id);
  }
  const cards = trayCards(current, seen.current, new Set([...done, ...gone.current]), timedOut, now);
  return {
    cards,
    now,
    isError,
    refetch,
    finish: (id: string) => setDone((s) => new Set(s).add(id)),
    expire: (id: string) => setTimedOut((s) => new Set(s).add(id)),
  };
}

/** How many are waiting (live ones only): for the nav badges. */
export function usePendingCount(): number {
  const { data = [] } = usePending();
  const now = Date.now();
  return data.filter((c) => Date.parse(c.expires_at) > now).length;
}

function OkCard({
  card,
  expired,
  now,
  onDone,
  onExpired,
}: {
  card: PendingCard;
  expired: boolean;
  now: number;
  onDone: () => void;
  onExpired: () => void;
}) {
  const via = useVia();
  const confirm = useConfirmAction();
  const decline = useDeclineAction();
  const busy = confirm.isPending || decline.isPending;

  const answer = (yes: boolean) => {
    const m = yes ? confirm : decline;
    m.mutate(
      { id: card.confirm_id, via },
      {
        onSuccess: () => {
          onDone();
          toast.success(yes ? "Done" : "Declined — nothing changed");
        },
        onError: (e) => {
          if (e instanceof ApiError && e.status === 410) onExpired();
          else if (e instanceof ApiError && e.status === 409 && !yes) onDone();
          else toast.error(errorText(e, yes ? "Couldn't do that. Try again." : "Couldn't decline. Try again."));
        },
      },
    );
  };

  return (
    <li
      className={cn(
        "rounded-lg border bg-card p-3",
        expired && "border-dashed bg-muted/40 text-muted-foreground",
      )}
      aria-label={expired ? `Timed out: ${card.summary}` : card.summary}
    >
      <p className={cn("break-words text-sm font-medium", expired && "line-through decoration-muted-foreground/40")}>
        {asQuestion(card.summary)}
      </p>
      {expired ? (
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-xs">
            <Clock className="h-3.5 w-3.5" aria-hidden /> Timed out. Ask your AI again.
          </span>
          <Button size="sm" variant="ghost" onClick={onDone}>
            Clear
          </Button>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" className="gap-1.5 pointer-coarse:h-11" disabled={busy} onClick={() => answer(true)}>
            {confirm.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Check className="h-4 w-4" aria-hidden />
            )}
            Confirm
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5 pointer-coarse:h-11"
            disabled={busy}
            onClick={() => answer(false)}
          >
            <X className="h-4 w-4" aria-hidden /> Decline
          </Button>
          <span className="ml-auto text-xs text-muted-foreground">{timeLeft(card.expires_at, now)}</span>
        </div>
      )}
    </li>
  );
}

/** The list itself. `quiet`: show nothing when nothing waits. */
export function ConfirmTray({ quiet = false }: { quiet?: boolean }) {
  const { cards, now, isError, refetch, finish, expire } = useTray();
  if (isError && !quiet) {
    return (
      <p className="text-sm text-muted-foreground">
        Couldn't check what's waiting.{" "}
        <button type="button" className="font-medium text-primary underline" onClick={() => void refetch()}>
          Try again
        </button>
      </p>
    );
  }
  if (cards.length === 0) {
    return quiet ? null : (
      <p className="text-sm text-muted-foreground">Nothing is waiting for your OK.</p>
    );
  }
  return (
    <section aria-label="Waiting for your OK" className="min-w-0 space-y-2">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold">
        <ShieldCheck className="h-4 w-4 text-primary" aria-hidden /> Waiting for your OK
      </h2>
      <ul className="space-y-2">
        {cards.map(({ card, expired }) => (
          <OkCard
            key={card.confirm_id}
            card={card}
            expired={expired}
            now={now}
            onDone={() => finish(card.confirm_id)}
            onExpired={() => expire(card.confirm_id)}
          />
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        Your AI asked for these. Nothing happens until you tap Confirm.
      </p>
    </section>
  );
}

/** The computer's button beside the Ask bar: a shield with the count. Hidden
 * when nothing waits. */
export function ConfirmTrayButton() {
  const count = usePendingCount();
  const [open, setOpen] = useState(false);
  if (count === 0 && !open) return null;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="relative gap-1.5"
        onClick={() => setOpen(true)}
        aria-label={`Waiting for your OK: ${count}`}
      >
        <ShieldCheck className="h-4 w-4" aria-hidden />
        Waiting for your OK
        <CountBadge count={count} />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogTitle className="sr-only">Waiting for your OK</DialogTitle>
          <DialogDescription className="sr-only">
            Requests from your AI that need your tap
          </DialogDescription>
          <ConfirmTray />
        </DialogContent>
      </Dialog>
    </>
  );
}
