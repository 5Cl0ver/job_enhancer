// Apply for me (spec 045): while the app is applying for you, the side panel
// says where it is in one line — "Filling step 2…", "Step 2 needs you",
// "Waiting for your OK in Job Enhancer" — with Open (the run in the app) and
// Stop. The Needs-you cards below are the usual one-tap answers.
import * as React from "react";
import { CheckCircle2, ExternalLink, Hand, Loader2, Square } from "lucide-react";
import { Button, Card } from "@/ui";
import { cn } from "@/lib/utils";
import { appUrl, send } from "@/lib/chrome";
import { usePanel } from "@/lib/store";

export interface AppRunState {
  runId: string;
  status: string;
  onTab: boolean;
  tone: "work" | "you" | "app" | "done";
  text: string;
  open: boolean;
  stop: boolean;
}

const POLL_MS = 2000;

/** The open app run, as the background sees it for the tab beside the panel. */
export function useAppRun(): { run: AppRunState | null; reload: () => void } {
  const { tab } = usePanel();
  const [run, setRun] = React.useState<AppRunState | null>(null);
  const [n, setN] = React.useState(0);
  const tabId = tab.id;
  React.useEffect(() => {
    let live = true;
    const load = async () => {
      const r = await send({ type: "getAppRun", tabId: tabId ?? null });
      if (live) setRun((r?.run as AppRunState | null) || null);
    };
    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [tabId, tab.url, n]);
  return { run, reload: () => setN((x) => x + 1) };
}

const TONE: Record<AppRunState["tone"], string> = {
  work: "border-primary/30 bg-primary/5",
  you: "border-amber-500/40 bg-amber-500/10",
  app: "border-sky-500/30 bg-sky-500/5",
  done: "border-emerald-500/30 bg-emerald-500/10",
};

export function AppRunCard() {
  const { run, reload } = useAppRun();
  const [stopping, setStopping] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);
  if (!run) return null;
  const Icon = run.tone === "work" ? Loader2 : run.tone === "done" ? CheckCircle2 : run.tone === "you" ? Hand : ExternalLink;
  const stop = async () => {
    setStopping(true);
    try {
      await send({ type: "stopAppRun", runId: run.runId });
    } finally {
      setStopping(false);
      setConfirm(false);
      reload();
    }
  };
  return (
    <Card role="status" aria-label="Apply for me" data-testid="app-run" className={cn("flex flex-col gap-2 p-3", TONE[run.tone])}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Apply for me</p>
      <div className="flex items-start gap-2">
        <Icon className={cn("mt-0.5 size-4 shrink-0", run.tone === "work" && "animate-spin")} aria-hidden />
        <p className="text-sm font-medium" data-testid="app-run-text">
          {run.text}
        </p>
      </div>
      {(run.open || run.stop) && (
        <div className="flex gap-2">
          {run.open && (
            <Button size="sm" className="flex-1" onClick={() => chrome.tabs.create({ url: `${appUrl()}/apply/${run.runId}` }).catch(() => {})}>
              <ExternalLink />
              Open
            </Button>
          )}
          {run.stop &&
            (confirm ? (
              <>
                <Button size="sm" variant="destructive" busy={stopping} onClick={stop}>
                  Stop it
                </Button>
                <Button size="sm" variant="outline" onClick={() => setConfirm(false)}>
                  Keep going
                </Button>
              </>
            ) : (
              <Button size="sm" variant="outline" className={run.open ? "" : "flex-1"} onClick={() => setConfirm(true)}>
                <Square />
                Stop
              </Button>
            ))}
        </div>
      )}
    </Card>
  );
}
