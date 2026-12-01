// The job bot's card (spec 046 C): shown on top of every view while a bot run
// reads a board in this browser, or while a site waits for the user. What it
// is doing ("Reading Indeed — page 2 of 3 · 14 rows"), Needs you for a site
// check (open the tab, do it, Continue), and Stop. The promise next to Stop.
import * as React from "react";
import { Bot as BotIcon, ExternalLink, Square } from "lucide-react";
import { Alert, Button, Muted } from "@/ui";
import { send } from "@/lib/chrome";

type Run = { run_id: string; site: string; label: string; page: number; pages: number; rows: number; postings: number; phase: "reading" | "waiting" };
type Site = { site: string; label: string; message?: string; tabId?: number | null };
type State = { run: Run | null; needsYou: Site[]; limited: Site[]; notReading: Site[] };

const EMPTY: State = { run: null, needsYou: [], limited: [], notReading: [] };

export function runLine(run: Run): string {
  const rows = `${run.rows} ${run.rows === 1 ? "row" : "rows"}`;
  const opened = run.postings ? ` · ${run.postings} opened` : "";
  return `Reading ${run.label} — page ${Math.max(1, run.page)} of ${run.pages} · ${rows}${opened}`;
}

function useBot(): [State, () => void] {
  const [state, setState] = React.useState<State>(EMPTY);
  const load = React.useCallback(() => {
    send({ type: "botState" }).then((r) => {
      if (r?.ok) setState({ run: r.run || null, needsYou: r.needsYou || [], limited: r.limited || [], notReading: r.notReading || [] });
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
  // While the card shows, look again now and then (a worker Chrome stopped
  // sends nothing). When idle the panel only listens: no messages at all.
  const shown = !!state.run || state.needsYou.length > 0;
  React.useEffect(() => {
    if (!shown) return;
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [shown, load]);
  return [state, load];
}

export function BotCard() {
  const [state, reload] = useBot();
  const [busy, setBusy] = React.useState("");
  const [error, setError] = React.useState("");
  const { run, needsYou, limited, notReading } = state;
  if (!run && !needsYou.length) return null;

  const act = async (key: string, msg: Record<string, unknown>) => {
    setBusy(key);
    setError("");
    const r = await send(msg);
    setBusy("");
    if (!r?.ok) setError(r?.error || "Couldn't do that. Try again.");
    reload();
  };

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
          {run.phase === "waiting" && <span className="text-muted-foreground"> · next in a moment</span>}
        </p>
      )}
      {needsYou.map((s) => (
        <Alert key={s.site} tone="warning">
          <p data-testid="bot-needs-you">{s.message || `${s.label} wants you to confirm it's you — open the tab, do it, then press Continue.`}</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" busy={busy === `open-${s.site}`} onClick={() => act(`open-${s.site}`, { type: "botOpenTab", site: s.site })}>
              <ExternalLink />
              Open the tab
            </Button>
            <Button size="sm" busy={busy === `go-${s.site}`} onClick={() => act(`go-${s.site}`, { type: "botContinue", site: s.site })}>
              Continue
            </Button>
          </div>
        </Alert>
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
