// The job bot's card (spec 046 C, 050 D): shown on top of every view while a
// bot run reads a board in this browser, while a site waits for the user, or
// while a board is left out today (its limit, a page it can't read, or a run
// that skipped it). What it is doing ("Reading Indeed — page 2 of 3 · 14 rows
// · opening job 3 of 7", a countdown during waits), Needs you for a site check
// (open the tab, do it, Continue — or Stop run / Dismiss), boards left out
// with why and "Try it again" where that's safe, and Stop. The promise next
// to Stop. 082 D: a check the app still waits on (an earlier run's) shows here
// too, so the panel's home always has "1 · Open Indeed", "2 · Continue".
import * as React from "react";
import { Bot as BotIcon, ExternalLink, RotateCw, Square, X } from "lucide-react";
import { Alert, Button, Muted } from "@/ui";
import { send } from "@/lib/chrome";

type Run = {
  run_id: string;
  site: string;
  label: string;
  page: number;
  pages: number;
  rows: number;
  postings: number;
  job?: number;
  jobs?: number;
  phase: "reading" | "waiting";
  until?: number | null;
};
type Site = { site: string; label: string; message?: string; tabId?: number | null; runId?: string | null };
type Skipped = { site: string; label: string; why: string; retry: boolean; runId?: string | null };
type State = { run: Run | null; needsYou: Site[]; limited: Site[]; notReading: Site[]; skipped: Skipped[] };

const EMPTY: State = { run: null, needsYou: [], limited: [], notReading: [], skipped: [] };

/** What the bot is doing, in one line. */
export function runLine(run: Run): string {
  const rows = `${run.rows} ${run.rows === 1 ? "row" : "rows"}`;
  let doing = "";
  if (run.jobs) doing = ` · opening job ${Math.max(1, run.job || 1)} of ${run.jobs}`;
  else if (run.postings) doing = ` · ${run.postings} opened`;
  return `Reading ${run.label} — page ${Math.max(1, run.page)} of ${run.pages} · ${rows}${doing}`;
}

/** "next in 7 s" during a wait (never below 1 s), or "next in a moment". */
export function waitLine(run: Run, now: number = Date.now()): string {
  if (!run.until) return "next in a moment";
  const s = Math.ceil((run.until - now) / 1000);
  return s > 0 ? `next in ${s} s` : "next in a moment";
}

function useBot(): [State, () => void] {
  const [state, setState] = React.useState<State>(EMPTY);
  const load = React.useCallback(() => {
    send({ type: "botState" }).then((r) => {
      if (r?.ok)
        setState({
          run: r.run || null,
          needsYou: r.needsYou || [],
          limited: r.limited || [],
          notReading: r.notReading || [],
          skipped: r.skipped || [],
        });
    });
  }, []);
  React.useEffect(() => {
    load();
    const onMsg = (m: { type?: string }) => {
      if (m?.type === "botChanged") load();
    };
    chrome.runtime.onMessage.addListener(onMsg);
    return () => chrome.runtime.onMessage.removeListener(onMsg);
  }, [load]);
  // While a run or a check shows, look again now and then (a worker Chrome
  // stopped sends nothing). Otherwise the panel only listens.
  const live = !!state.run || state.needsYou.length > 0;
  React.useEffect(() => {
    if (!live) return;
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [live, load]);
  return [state, load];
}

/** A clock that ticks each second while `on` (the wait's countdown). */
function useTick(on: boolean): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

export function BotCard() {
  const [state, reload] = useBot();
  const [busy, setBusy] = React.useState("");
  const [error, setError] = React.useState("");
  const { run, needsYou, limited, notReading, skipped } = state;
  const now = useTick(run?.phase === "waiting" && !!run.until);
  if (!run && !needsYou.length && !limited.length && !notReading.length && !skipped.length) return null;

  const act = async (key: string, msg: Record<string, unknown>) => {
    setBusy(key);
    setError("");
    const r = await send(msg);
    setBusy("");
    if (!r?.ok) setError(r?.error || "Couldn't do that. Try again.");
    reload();
  };
  // Stop on the card while a run reads here; on a check's own card otherwise.
  const stopOnCheck = (s: Site) => !run && !!s.runId;

  return (
    <section aria-label="Job bot" data-testid="bot-card" className="flex flex-col gap-2 border-b bg-primary/5 px-3 py-2.5 text-sm">
      <div className="flex items-center gap-2">
        <BotIcon className="size-4 shrink-0 text-primary" aria-hidden />
        <p className="min-w-0 flex-1 font-semibold">Job bot</p>
        {run && (
          <Button size="sm" variant="outline" busy={busy === "stop"} onClick={() => act("stop", { type: "botStop", runId: run.run_id })}>
            <Square />
            Stop
          </Button>
        )}
      </div>
      {run && (
        <p role="status" data-testid="bot-line" className="text-xs">
          {runLine(run)}
          {run.phase === "waiting" && (
            <span data-testid="bot-wait" className="text-muted-foreground">
              {" "}
              · {waitLine(run, now)}
            </span>
          )}
        </p>
      )}
      {needsYou.map((s) => (
        <Alert key={s.site} tone="warning">
          {/* 082 D: one row, two numbered steps (also for a check the app still waits on). */}
          <p data-testid="bot-needs-you" className="font-medium">
            {s.label} wants you to confirm it's you
          </p>
          <Muted>Do it on {s.label}, then press Continue.</Muted>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" busy={busy === `open-${s.site}`} onClick={() => act(`open-${s.site}`, { type: "botOpenTab", site: s.site })}>
              <ExternalLink />1 · Open {s.label}
            </Button>
            <Button size="sm" busy={busy === `go-${s.site}`} onClick={() => act(`go-${s.site}`, { type: "botContinue", site: s.site })}>
              2 · Continue
            </Button>
            {stopOnCheck(s) && (
              <Button size="sm" variant="outline" busy={busy === `stop-${s.site}`} onClick={() => act(`stop-${s.site}`, { type: "botStop", runId: s.runId })}>
                <Square />
                Stop run
              </Button>
            )}
            <Button size="sm" variant="ghost" busy={busy === `dismiss-${s.site}`} onClick={() => act(`dismiss-${s.site}`, { type: "botDismiss", site: s.site })}>
              <X />
              Dismiss
            </Button>
          </div>
        </Alert>
      ))}
      {skipped.map((s) => (
        <div key={`s-${s.site}`} data-testid="bot-skipped" className="flex flex-wrap items-center gap-2">
          <Muted className="min-w-0 flex-1">
            {s.label} was left out of this run: {s.why}.
          </Muted>
          {s.retry && (
            <Button size="sm" variant="outline" busy={busy === `retry-${s.site}`} onClick={() => act(`retry-${s.site}`, { type: "botContinue", site: s.site })}>
              <RotateCw />
              Try it again
            </Button>
          )}
        </div>
      ))}
      {limited.map((s) => (
        <Muted key={`l-${s.site}`}>{s.label}: today's limit is reached. It carries on tomorrow.</Muted>
      ))}
      {notReading.map((s) => (
        <Muted key={`n-${s.site}`}>{s.label} changed its page; I skipped it and reported it.</Muted>
      ))}
      {error && <Alert tone="error">{error}</Alert>}
      <Muted>I never apply and never sneak past a site.</Muted>
    </section>
  );
}
