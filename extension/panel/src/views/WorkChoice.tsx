// Which job's résumé fills this application (spec 085 part C), only while
// the work_experience switch is on. On a page tied to a saved job (its own
// posting, or an Apply press on its listing), nothing from any résumé goes
// in until the user says: that job's résumé is pre-selected, and ONE tap
// ("Fill with <job>'s résumé") confirms it for this application and fills.
// Never silent (spec 040's lesson): once confirmed, a line says whose résumé
// fills, with Change. The background holds the choice
// (src/background/workChoice.js); the panel only shows and asks.
import * as React from "react";
import { Zap } from "lucide-react";
import { Button, Card, Muted } from "@/ui";
import { send } from "@/lib/chrome";
import { usePanel } from "@/lib/store";

export interface WorkJob {
  jobId: string;
  title: string;
  company: string;
  hasResume: boolean;
  hasLetter: boolean;
}

export interface WorkState {
  /** The work_experience switch is on for this account. */
  on: boolean;
  /** The saved job this page is tied to, if any. */
  tie: WorkJob | null;
  /** Confirmed for this application: `jobId` null = the usual résumé. */
  confirmed: { jobId: string | null; title: string } | null;
}

const OFF: WorkState = { on: false, tie: null, confirmed: null };

/** The background's word on this tab; `refresh` after a fill or a tap. */
export function useWorkChoice(): WorkState & { refresh: () => void } {
  const { tab } = usePanel();
  const [state, setState] = React.useState<WorkState>(OFF);
  const [n, setN] = React.useState(0);
  const tabId = tab.id;
  const url = tab.url;
  React.useEffect(() => {
    let live = true;
    const load = async () => {
      if (tabId == null) return setState(OFF);
      const r = (await send({ type: "getWorkChoice", tabId })) as Partial<WorkState> | null;
      if (live) setState(r?.on ? { on: true, tie: r.tie || null, confirmed: r.confirmed || null } : OFF);
    };
    load();
    // A tap, a press on a listing, the switch or the saved jobs changing.
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if ((area === "session" && (changes.je_work_ok || changes.je_tab_press)) || (area === "local" && (changes.je_autofill || changes.je_page_job))) load();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, [tabId, url, n]);
  return { ...state, refresh: () => setN((x) => x + 1) };
}

const whose = (j: WorkJob) => (j.hasResume ? `${j.title}'s résumé` : `${j.title} (your usual résumé: it has none of its own)`);

/**
 * The one tap: the tied job's résumé pre-selected, or my usual résumé; the
 * button confirms it for this application and fills.
 */
export function WorkChoice({ work, onFill, filling, disabled }: { work: WorkState & { refresh: () => void }; onFill: () => void; filling: boolean; disabled: boolean }) {
  const { tab } = usePanel();
  const tie = work.tie;
  const [pick, setPick] = React.useState<"job" | "usual">("job");
  const [note, setNote] = React.useState("");
  React.useEffect(() => setPick("job"), [tie?.jobId, tab.url]);
  if (!tie) return null;
  const go = async () => {
    if (tab.id == null) return;
    setNote("");
    const r = (await send({ type: "confirmWorkChoice", tabId: tab.id, jobId: pick === "job" ? tie.jobId : null })) as { ok?: boolean } | null;
    if (!r?.ok) return setNote("The page changed. Choose again.");
    work.refresh();
    onFill();
  };
  const label = pick === "job" ? `Fill with ${tie.title}'s résumé` : "Fill with my usual résumé";
  return (
    <Card className="flex flex-col gap-2" data-testid="work-choice">
      <span className="text-[13px] text-quiet">Which résumé for this application?</span>
      <div role="radiogroup" aria-label="Résumé for this application" className="flex flex-col gap-1.5 text-sm">
        <label className="flex cursor-pointer items-start gap-2">
          <input type="radio" name="work-choice" className="mt-1" checked={pick === "job"} onChange={() => setPick("job")} />
          <span className="min-w-0 break-words">
            {whose(tie)}
            {tie.company && <span className="text-quiet"> · {tie.company}</span>}
            {tie.hasLetter && <span className="text-quiet">, with its cover letter</span>}
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-2">
          <input type="radio" name="work-choice" className="mt-1" checked={pick === "usual"} onChange={() => setPick("usual")} />
          <span>My usual résumé</span>
        </label>
      </div>
      <Muted>Its file and your past jobs go in for this application only. Nothing goes in until you press.</Muted>
      <Button onClick={go} busy={filling} disabled={filling || disabled} className="h-auto w-full whitespace-normal py-2" data-testid="work-choice-fill">
        {!filling && <Zap />}
        {filling ? "Filling…" : label}
      </Button>
      {note && <span className="text-xs text-destructive">{note}</span>}
    </Card>
  );
}

/** Once confirmed: whose résumé fills this application, and Change. */
export function WorkChoiceLine({ work }: { work: WorkState & { refresh: () => void } }) {
  const { tab } = usePanel();
  if (!work.confirmed) return null;
  const change = async () => {
    if (tab.id == null) return;
    await send({ type: "clearWorkChoice", tabId: tab.id });
    work.refresh();
  };
  return (
    <p className="text-xs text-muted-foreground" data-testid="work-choice-line">
      This application: <b className="text-foreground">{work.confirmed.jobId ? `${work.confirmed.title}'s résumé` : "your usual résumé"}</b>
      {" · "}
      <button type="button" className="cursor-pointer text-primary underline underline-offset-2" onClick={change}>
        Change
      </button>
    </p>
  );
}
