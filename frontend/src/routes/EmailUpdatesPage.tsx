/**
 * Inbox (spec 051 US2, 061 US8): what your email says about your jobs, the
 * part that needs you first.
 *
 *   Inbox                                  [Check now ⋯]
 *   Yahoo · last checked Today, 9:14 AM
 *   How this works ˅   what a check does, and Move jobs automatically
 *   NEEDS YOU · 2      one card per update: who, which job, one sentence,
 *                      one main + one quiet action, Show email
 *   Moved Platform Engineer to Interview · Undo   (for 8 seconds)
 *   YOUR EMAIL CHECKS  every check under its date and time (spec 062): what
 *                      it read, each email it found with when it came and
 *                      what happened to its job, Move to… and Undo move
 *   All updates by date ›   the full list (New / Done, by job, sort, filter)
 *
 * Nothing needs you: "All caught up · checked 9:14 AM". The route stays
 * /email-updates; `?view=all` opens All updates.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import {
  mergePages,
  useEmailAccount,
  useEmailProviders,
  useEmailUpdates,
  useScanRun,
  type DetectedEvent,
  type EmailAccount,
  type UpdatesGroup,
} from "@/hooks/useEmailAccount";
import { mailServerName } from "@/lib/emailUpdates";
import { foundText } from "@/lib/emailDays";
import { inboxSections } from "@/lib/inboxSections";
import { dateTimeText } from "@/lib/inboxChecks";
import { Page, Section } from "@/components/kit";
import { InboxRow, type InboxResult } from "@/components/email/InboxRow";
import { InboxHistory } from "@/components/email/InboxHistory";
import { InboxChecks } from "@/components/email/InboxChecks";
import {
  AutoMoveSwitch,
  CheckNowButton,
  EmailConnectCard,
  LoginHelp,
  ScanStatus,
} from "@/components/settings/EmailConnectCard";
import { ErrorState } from "@/components/common/ErrorState";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getAccessToken, sendOnExit } from "@/lib/api";
import { cn } from "@/lib/utils";

/** How long a result line (with Undo) stands in for the row. */
const RESULT_MS = 8_000;

export default function EmailUpdatesPage() {
  const [params, setParams] = useSearchParams();
  const all = params.get("view") === "all";
  const { data: account, isLoading: accountLoading } = useEmailAccount();
  const { data: providers } = useEmailProviders();
  const check = useScanRun();

  const lastRun = check.run?.state === "done" ? (check.run.finished_at ?? check.run.started_at) : null;
  const checkedAt = account?.last_scan_at ?? lastRun;
  // "Yahoo", "Gmail"; an Other email says its address.
  const known = account ? mailServerName(account.provider) : null;
  const server = account
    ? known && known !== mailServerName(null)
      ? known
      : (providers?.find((p) => p.provider === account.provider && p.provider !== "imap")?.name ??
        account.email_address)
    : null;
  const subtitle = account
    ? `${server} · ${checkedAt ? `last checked ${dateTimeText(checkedAt)}` : "not checked yet"}`
    : "Connect your email and updates about your jobs show up here.";

  const setAll = (on: boolean) =>
    setParams(
      (p) => {
        if (on) p.set("view", "all");
        else p.delete("view");
        return p;
      },
      { replace: false },
    );

  return (
    <Page
      title="Inbox"
      subtitle={subtitle}
      width="read"
      action={account ? <CheckNowButton check={check} /> : undefined}
      // The phone's top bar already says Inbox.
      barTitle
    >
      {account && (account.status === "error" || check.run) && (
        <div className="-mt-4 space-y-2 md:-mt-6">
          {account.status === "error" && (
            <p className="rounded-lg bg-problem-soft px-3 py-2 text-sm text-problem">
              <LoginHelp account={account} />{" "}
              <Link to="/me/email" className="font-medium underline">
                Reconnect
              </Link>
            </p>
          )}
          <ScanStatus check={check} provider={account.provider} />
        </div>
      )}
      {!accountLoading && !account && <EmailConnectCard />}

      {all ? (
        <div className="flex flex-col gap-4">
          <button
            type="button"
            onClick={() => setAll(false)}
            className="-ml-1 inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden /> Back to Inbox
          </button>
          <InboxHistory />
        </div>
      ) : (
        <>
          {account && <HowItWorks account={account} />}
          <InboxNow checkedAt={checkedAt} connected={!!account} onAll={() => setAll(true)} />
        </>
      )}
    </Page>
  );
}

/** What a check does, in four lines, with the switch that decides whether
 * the app moves jobs by itself. Folded after the first look. */
function HowItWorks({ account }: { account: EmailAccount }) {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem("inbox-how-seen") !== "1";
    } catch {
      return true;
    }
  });
  const toggle = () =>
    setOpen((o) => {
      try {
        if (o) localStorage.setItem("inbox-how-seen", "1");
      } catch {
        /* private window: it just opens again next time */
      }
      return !o;
    });
  const auto = account.auto_move ?? true;
  return (
    <section aria-label="How this works" className="-mt-2 rounded-card border bg-card">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="flex min-h-12 w-full items-center gap-3 rounded-card px-4 text-left text-sm"
      >
        <span className="flex-1">
          <span className="font-medium">How this works</span>
          <span className="text-muted-foreground"> · moving jobs by itself is {auto ? "on" : "off"}</span>
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-quiet transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="flex flex-col gap-3 border-t border-divider px-4 py-3 text-sm">
          <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-muted-foreground">
            <li>Each email check reads the emails that came since the last one. Every check is listed below with its date and time.</li>
            <li>When the app is sure which job an email is about, it moves that job by itself and shows it under the check: “Moved by itself: Applied → Interview”.</li>
            <li>When it isn&apos;t sure, nothing moves. It asks you under Needs you.</li>
            <li>Wrong? Press Undo move, or Move to… to put the job in any stage yourself.</li>
          </ol>
          <AutoMoveSwitch account={account} />
        </div>
      )}
    </section>
  );
}

/** Needs you, then every check by date and time. */
function InboxNow({
  checkedAt,
  connected,
  onAll,
}: {
  checkedAt: string | null | undefined;
  connected: boolean;
  onAll: () => void;
}) {
  const { data, isLoading, isError, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useEmailUpdates("new", "scan");
  const groups = useMemo(() => mergePages(data?.pages ?? []), [data]);
  const { rows, checkOf } = useMemo(() => {
    const checkOf = new Map<string, UpdatesGroup["scan"]>();
    const rows: DetectedEvent[] = [];
    for (const g of groups)
      for (const ev of g.events) {
        rows.push(ev);
        checkOf.set(ev.id, g.scan);
      }
    return { rows, checkOf };
  }, [groups]);

  const { results, add, undo } = useResults();
  const folded = new Set(results.map((r) => r.id));
  const { needs } = inboxSections(rows.filter((ev) => !folded.has(ev.id)));

  const row = (ev: DetectedEvent, quiet = false) => (
    <InboxRow
      key={ev.id}
      ev={ev}
      quiet={quiet}
      onResult={add}
      found={foundText(ev, checkOf.get(ev.id))}
      checkAt={checkOf.get(ev.id)?.finished_at ?? checkOf.get(ev.id)?.started_at ?? null}
    />
  );

  if (isLoading)
    return (
      <div className="space-y-3" aria-busy aria-label="Loading your Inbox">
        {[0, 1].map((i) => (
          <Skeleton key={i} className="h-44 w-full rounded-card" />
        ))}
      </div>
    );
  if (isError && !data)
    return (
      <ErrorState title="Couldn't load your Inbox" onRetry={() => refetch()}>
        The server didn&apos;t answer. Nothing was lost.
      </ErrorState>
    );

  return (
    <div className="flex flex-col gap-8">
      {needs.length > 0 ? (
        <Section label={`Needs you · ${needs.length}`}>
          <ul className="flex flex-col gap-3" aria-label="Needs you">
            {needs.map((ev) => row(ev))}
          </ul>
          <Results results={results} onUndo={undo} />
        </Section>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="flex min-h-14 items-center gap-3 rounded-card border bg-card px-4 py-3 text-base md:px-6">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-done" aria-hidden />
            <span>
              All caught up
              {connected && checkedAt && (
                <span className="text-muted-foreground"> · last checked {dateTimeText(checkedAt)}</span>
              )}
            </span>
          </p>
          <Results results={results} onUndo={undo} />
        </div>
      )}

      <InboxChecks />

      <div className="flex flex-col gap-2.5">
        {hasNextPage && (
          <Button
            variant="outline"
            className="h-11 w-full"
            disabled={isFetchingNextPage}
            onClick={() => fetchNextPage()}
          >
            {isFetchingNextPage && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            Show more
          </Button>
        )}
        <button
          type="button"
          onClick={onAll}
          className="flex min-h-12 items-center justify-between gap-3 rounded-card px-4 text-left text-sm font-medium text-muted-foreground hover:bg-accent/60 hover:text-foreground"
        >
          All updates by date, and what you cleared
          <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** Result lines with Undo, each for RESULT_MS. A waiting action happens when
 * its line goes, or when the page closes; Undo means it never happens. A tab
 * closed (or put away on a phone) inside the Undo time still sends it, as a
 * keepalive request (as useUndoRemove does). */
interface Pending {
  commit: () => void;
  exitPath?: string;
  token: string | null;
}

function useResults() {
  const [results, setResults] = useState<InboxResult[]>([]);
  const timers = useRef(new Map<string, number>());
  const pending = useRef(new Map<string, Pending>());

  const finish = useCallback((id: string, run: boolean) => {
    const t = timers.current.get(id);
    if (t) window.clearTimeout(t);
    timers.current.delete(id);
    const p = pending.current.get(id);
    pending.current.delete(id);
    if (run) p?.commit();
    setResults((rs) => rs.filter((r) => r.id !== id));
  }, []);

  const add = useCallback(
    (r: InboxResult) => {
      if (r.commit) {
        const p: Pending = { commit: r.commit, exitPath: r.exitPath, token: null };
        pending.current.set(r.id, p);
        // Read now: a closing tab has no time to wait for it.
        void Promise.resolve()
          .then(() => getAccessToken())
          .then((t) => {
            p.token = t;
          })
          .catch(() => {});
      }
      setResults((rs) => [...rs.filter((x) => x.id !== r.id), r]);
      const old = timers.current.get(r.id);
      if (old) window.clearTimeout(old);
      timers.current.set(
        r.id,
        window.setTimeout(() => finish(r.id, true), RESULT_MS),
      );
    },
    [finish],
  );

  const undo = useCallback(
    (r: InboxResult) => {
      r.undo?.();
      finish(r.id, false);
    },
    [finish],
  );

  useEffect(() => {
    const t = timers.current;
    const p = pending.current;
    // The tab is going away: send what's waiting now, once.
    const onExit = () => {
      const gone = [...p.keys()];
      for (const id of gone) {
        const w = p.get(id)!;
        p.delete(id);
        window.clearTimeout(t.get(id));
        t.delete(id);
        if (w.exitPath) sendOnExit(w.exitPath, "POST", w.token);
        else w.commit();
      }
      if (gone.length) setResults((rs) => rs.filter((r) => !gone.includes(r.id)));
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") onExit();
    };
    window.addEventListener("pagehide", onExit);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", onExit);
      document.removeEventListener("visibilitychange", onHidden);
      // Leaving the page (not the tab) doesn't lose a waiting "Not this job".
      for (const id of t.keys()) window.clearTimeout(t.get(id));
      for (const w of p.values()) w.commit();
      p.clear();
    };
  }, []);

  return { results, add, undo };
}

function Results({ results, onUndo }: { results: InboxResult[]; onUndo: (r: InboxResult) => void }) {
  if (results.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2" aria-label="Just done" aria-live="polite">
      {results.map((r) => (
        <li
          key={r.id}
          className="flex min-h-13 items-center gap-3 rounded-xl bg-primary px-4 py-2 text-[15px] text-primary-foreground"
        >
          <span className="min-w-0 flex-1">{r.text}</span>
          {(r.undo || r.commit) && (
            <button
              type="button"
              onClick={() => onUndo(r)}
              className="-mr-2 min-h-11 shrink-0 rounded-md px-2 font-semibold text-new hover:underline"
            >
              Undo
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
