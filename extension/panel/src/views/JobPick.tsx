// The one "Which job is this for?" (spec 090 FR-501): the work-choice card,
// "Use AI" and "Write a draft" with no job, and a row held for the job's
// files all ask it the same way. A short list (the saved jobs, and "None of
// these: my usual résumé"), and ONE button. A press with nothing picked
// says "Pick a job in the list first." (091 FR-602: never silently dead).
//
// Every answer is the user's confirm for this application
// (`confirmWorkChoice`, `jobId` null for the usual résumé), awaited: on a
// failure the card says "Couldn't use that job's résumé. Pick again." and
// stays. With the work switch off, a job pick is "It's this one" for the
// page (`confirmPageJob`). Nothing goes in before the press.
import * as React from "react";
import { Zap } from "lucide-react";
import { Button, Select } from "@/ui";
import { send } from "@/lib/chrome";
import { usePanel } from "@/lib/store";

export const USUAL = "usual";

export const PICK_SAYS = {
  ask: "Which job is this for?",
  failed: "Couldn't use that job's résumé. Pick again.",
  none: "Pick a job in the list first.",
};

/** Confirm the pick for this application (090 FR-501). True when it held. */
export async function confirmPick(tabId: number, pick: string): Promise<boolean> {
  const jobId = pick === USUAL ? null : pick;
  const r = (await send({ type: "confirmWorkChoice", tabId, jobId })) as { ok?: boolean; on?: boolean } | null;
  if (r?.ok) return true;
  // The work switch is off for this account: the page's own "It's this one".
  if (r && r.on === false && jobId) {
    const p = (await send({ type: "confirmPageJob", tabId, jobId })) as { ok?: boolean } | null;
    return !!p?.ok;
  }
  return false;
}

export function JobPick({
  onDone,
  action = "Fill this page",
  busy = false,
  usual = true,
  hint,
}: {
  /** After the pick held: fill, ask the AI again… */
  onDone: (pick: { jobId: string | null }) => void | Promise<void>;
  /** The one button's words ("Fill this page", "Write it", "Fill my jobs here"). */
  action?: string;
  busy?: boolean;
  /** Offer "None of these: my usual résumé" (not for a draft: it needs a job). */
  usual?: boolean;
  /** One plain line under the question. */
  hint?: string;
}) {
  const { tab, saved } = usePanel();
  const [pick, setPick] = React.useState("");
  const [working, setWorking] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [none, setNone] = React.useState(false);
  // 091 FR-602: the list as the page shows it. A pick that reached the list
  // but not its change event (seen live: the list said one job, the panel
  // knew another, and the button did nothing) still counts: the list's own
  // value is read at the press, and followed on pointer, key and blur.
  const list = React.useRef<HTMLSelectElement>(null);
  const shown = () => list.current?.value ?? pick;
  const follow = () => {
    const v = shown();
    if (v !== pick) setPick(v);
    if (v) setNone(false);
  };
  React.useEffect(() => {
    setPick("");
    setNone(false);
    setFailed(false);
    if (list.current) list.current.value = "";
  }, [tab.url]);
  const go = async () => {
    if (tab.id == null) return;
    const chosen = shown();
    if (chosen !== pick) setPick(chosen);
    // Never a silent press: nothing picked says so.
    if (!chosen) return setNone(true);
    setNone(false);
    setWorking(true);
    setFailed(false);
    const ok = await confirmPick(tab.id, chosen);
    setWorking(false);
    if (!ok) return setFailed(true);
    await onDone({ jobId: chosen === USUAL ? null : chosen });
  };
  return (
    <div className="flex flex-col gap-1.5" data-testid="job-pick">
      <span className="text-[13px] text-quiet">{PICK_SAYS.ask}</span>
      <Select
        ref={list}
        aria-label={PICK_SAYS.ask}
        value={pick}
        onChange={(e) => {
          setPick(e.target.value);
          setFailed(false);
          setNone(false);
        }}
        onInput={(e) => setPick((e.target as HTMLSelectElement).value)}
        onPointerUp={follow}
        onKeyUp={follow}
        onBlur={follow}
      >
        <option value="" disabled>
          {PICK_SAYS.ask}
        </option>
        {usual && <option value={USUAL}>None of these: my usual résumé</option>}
        {saved.jobs.map((j) => (
          <option key={j.id} value={j.id}>
            {`${j.title}${j.company ? ` · ${j.company}` : ""}`}
          </option>
        ))}
      </Select>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      <Button onClick={go} busy={working || busy} disabled={working || busy} className="h-auto w-full whitespace-normal py-2" data-testid="job-pick-go">
        {!(working || busy) && <Zap />}
        {action}
      </Button>
      {none && (
        <span className="text-xs text-destructive" data-testid="job-pick-none">
          {PICK_SAYS.none}
        </span>
      )}
      {failed && (
        <span className="text-xs text-destructive" data-testid="job-pick-failed">
          {PICK_SAYS.failed}
        </span>
      )}
    </div>
  );
}
