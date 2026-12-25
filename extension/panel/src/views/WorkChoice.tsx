// Which job's résumé fills this application (spec 085 part C), only while
// the work_experience switch is on. On a page tied to a saved job (its own
// posting, or an Apply press on its listing), nothing from any résumé goes
// in until the user says: that job's résumé is pre-selected, and ONE tap
// ("Fill with <job>'s résumé") confirms it for this application and fills.
// With no strong tie the card asks which job (one of the saved jobs, or my
// usual résumé), nothing pre-selected, and nothing goes in before. Never silent (spec 040's lesson): once confirmed, a line says whose résumé
// fills, with Change. The background holds the choice
// (src/background/workChoice.js); the panel only shows and asks.
import * as React from "react";
import { Zap } from "lucide-react";
import { Button, Card, Muted } from "@/ui";
import { send } from "@/lib/chrome";
import { usePanel } from "@/lib/store";
import { JobPick, PICK_SAYS } from "./JobPick";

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
  /** Nothing from any résumé until the user says (tied or not). */
  asking: boolean;
  /** Confirmed for this application: `jobId` null = the usual résumé. */
  confirmed: { jobId: string | null; title: string } | null;
  /** The background has answered for this tab (091 FR-601: until then nobody asks a job question). */
  loaded?: boolean;
}

const OFF: WorkState = { on: false, tie: null, asking: false, confirmed: null };

// 091 FR-604: what changing means the answer may have changed. The first
// four are 085's; the rest are a job saved or linked from this page, a
// "Not this job", and this tab's own confirm.
const RELOAD_SESSION = ["je_work_ok", "je_tab_press", "je_page_confirm", "je_not_this"];
const RELOAD_LOCAL = ["je_autofill", "je_page_job", "je_saved_cache"];

/** Does a storage change mean the work choice should be asked for again? */
export function workChoiceChanged(changes: Record<string, unknown>, area: string, tabId: number | null | undefined): boolean {
  const keys = Object.keys(changes || {});
  if (area === "session") return keys.some((k) => RELOAD_SESSION.includes(k) || (tabId != null && k === `je_confirm_tab:${tabId}`));
  if (area === "local") return keys.some((k) => RELOAD_LOCAL.includes(k));
  return false;
}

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
      if (live) setState(r?.on ? { on: true, tie: r.tie || null, asking: !!r.asking, confirmed: r.confirmed || null, loaded: true } : { ...OFF, loaded: true });
    };
    // Another page: what was known is the last page's until the answer comes.
    setState((was) => (was.loaded ? { ...was, loaded: false } : was));
    load();
    // A tap, a press on a listing, the switch, the saved jobs or the page's own job changing.
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (workChoiceChanged(changes, area, tabId)) load();
    };
    chrome.storage.onChanged.addListener(onChanged);
    // The page's fill session started over (a new step, a reload).
    const onMessage = (msg: { type?: string; tabId?: number }) => {
      if (msg?.type === "sessionChanged" && (msg.tabId == null || msg.tabId === tabId)) load();
    };
    chrome.runtime?.onMessage?.addListener?.(onMessage);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(onChanged);
      chrome.runtime?.onMessage?.removeListener?.(onMessage);
    };
  }, [tabId, url, n]);
  return { ...state, refresh: () => setN((x) => x + 1) };
}

const whose = (j: WorkJob) => (j.hasResume ? `${j.title}'s résumé` : `${j.title} (your usual résumé: it has none of its own)`);

type ChoiceProps = { work: WorkState & { refresh: () => void }; onFill: () => void; filling: boolean; disabled: boolean };

/** The card while nothing from any résumé has gone in: tied, the job pre-selected; else which job. */
export function WorkChoice(props: ChoiceProps) {
  return props.work.tie ? <TiedChoice {...props} /> : <PickChoice {...props} />;
}

/**
 * The one tap: the tied job's résumé pre-selected, or my usual résumé; the
 * button confirms it for this application and fills.
 */
function TiedChoice({ work, onFill, filling, disabled }: ChoiceProps) {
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
    if (!r?.ok) return setNote(PICK_SAYS.failed);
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

/**
 * No strong tie (spec 085: "the panel asks which job"): the one job
 * question (090 FR-501, `JobPick`): one of the saved jobs or my usual
 * résumé, nothing pre-selected; "Fill this page" confirms the pick for this
 * application and fills.
 */
function PickChoice({ work, onFill, filling, disabled }: ChoiceProps) {
  return (
    <Card className="flex flex-col gap-2" data-testid="work-choice">
      <JobPick
        busy={filling || disabled}
        hint="Its résumé and your past jobs go in for this application only."
        onDone={() => {
          work.refresh();
          onFill();
        }}
      />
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
      Filling for <b className="text-foreground">{work.confirmed.jobId ? work.confirmed.title || "this job" : "your usual résumé"}</b>
      {" · "}
      <button type="button" className="cursor-pointer text-primary underline underline-offset-2" onClick={change}>
        Change
      </button>
    </p>
  );
}
