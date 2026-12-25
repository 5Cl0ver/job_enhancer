// "Write it for me" (spec 086 B): on an essay box's row, a draft written by
// the AI from the job picked for this fill and the résumé confirmed for that
// job. The user reads it, edits it if they like, and taps "Use it": only
// then does it go in the box (the frame's own `useText`, origin "ai_draft"
// or "ai_draft_edited"). It is never put in by itself, Keep going included.
// The words the posting and the résumé don't hold are listed to check.
import * as React from "react";
import { PenLine } from "lucide-react";
import { Button, Muted, Textarea } from "@/ui";
import { send } from "@/lib/chrome";
import type { FillNeed } from "@/lib/store";
import { AI_WAIT, AiSaidLine, aiReply, aiSaid } from "@/components/AiSaid";

type Status = "ok" | "no_job" | "needs_tap" | "refused" | "off" | "ai_failed" | "limit";

interface Reply {
  status?: Status;
  draft?: string;
  flags?: string[];
  used?: { job_title?: string; company?: string; resume_name?: string } | null;
  offer?: { resume_id: string; resume_name: string } | null;
  why?: string | null;
  topic?: string | null;
}

/** What each outcome says (exported for its test; 090: one line, one button, `AiSaid`). */
export const ESSAY_SAYS: Record<Exclude<Status, "ok" | "needs_tap">, string> = {
  no_job: aiSaid({ status: "no_job" }).text,
  refused: aiSaid({ status: "refused" }).text,
  off: aiSaid({ status: "off" }).text,
  ai_failed: aiSaid({ status: "ai_failed" }).text,
  limit: "That's today's drafts. Try again tomorrow.",
};

/** The default limit when the box has none of its own. */
export const DEFAULT_MAX = 1500;

/** "From: Logistics Coordinator at Fabrikam posting + fabrikam-cv.pdf". */
export function fromLine(used: Reply["used"]): string {
  if (!used) return "";
  const job = [used.job_title, used.company].filter(Boolean).join(" at ");
  return `From: ${job || "this job"} posting + ${used.resume_name || "your résumé"}`;
}

let switchOn: Promise<boolean> | null = null;

/** Does this person have "Write it for me"? Asked once a panel (the background keeps it too). */
export function useEssayOn(): boolean {
  const [on, setOn] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    switchOn ??= send({ type: "essaySwitch" }).then((r) => {
      const yes = r?.on === true;
      if (!yes) switchOn = null; // asked again next time (signed in later, the server woke)
      return yes;
    });
    void switchOn.then((yes) => live && setOn(yes));
    return () => {
      live = false;
    };
  }, []);
  return on;
}

/** For tests: forget the switch's answer. */
export function forgetEssaySwitch() {
  switchOn = null;
}

export function EssayDraft({ need, tabId }: { need: FillNeed; tabId: number }) {
  const [busy, setBusy] = React.useState(false);
  const [reply, setReply] = React.useState<Reply | null>(null);
  const [text, setText] = React.useState("");
  const [original, setOriginal] = React.useState("");
  const [tapped, setTapped] = React.useState<{ resume_id: string } | null>(null);
  const [said, setSaid] = React.useState("");
  const [used, setUsed] = React.useState(false);
  const max = need.max && need.max > 0 ? need.max : DEFAULT_MAX;

  async function write(extra: { again?: boolean; resume_id?: string; resume_tapped?: boolean } = {}) {
    setBusy(true);
    setSaid("");
    const pick = extra.resume_id ? { resume_id: extra.resume_id, resume_tapped: true } : tapped ? { ...tapped, resume_tapped: true } : {};
    const r = aiReply<Reply>(await send({ type: "essayDraft", tabId, question: need.label, max, ...pick, ...(extra.again ? { again: true } : {}) }));
    setBusy(false);
    setReply(r);
    if (r.status === "ok") {
      const d = (r.draft || "").slice(0, max);
      setText(d);
      setOriginal(d);
    }
  }

  async function useIt() {
    setBusy(true);
    const edited = text.trim() !== original.trim();
    const r = await send({ type: "fillAction", tabId, frameId: need.frameId, action: "useText", id: need.id, value: text, origin: edited ? "ai_draft_edited" : "ai_draft" });
    setBusy(false);
    if (!r?.ok) {
      setSaid("This box didn't take the draft. Copy it into the box on the page.");
      return;
    }
    setUsed(true);
    // Kept for this job only (never offered on another job).
    void send({ type: "essayUsed", tabId, question: need.label, text, edited });
  }

  if (used) {
    return (
      <p className="pt-1.5 text-xs text-done" data-testid="essay-used">
        Your draft is in the box. Read it once more on the page.
      </p>
    );
  }
  if (!reply || (reply.status !== "ok" && reply.status !== "needs_tap")) {
    return (
      <div className="flex flex-col gap-1 pt-1.5">
        {!reply?.status && (
          <Button variant="outline" size="sm" className="self-start" busy={busy} onClick={() => write()} data-testid="essay-write">
            <PenLine aria-hidden /> Write a draft
          </Button>
        )}
        {busy && <Muted data-testid="essay-wait">{AI_WAIT}</Muted>}
        {reply?.status && reply.status !== "ok" && !busy && (
          reply.status === "limit" ? <Muted data-testid="essay-said">{ESSAY_SAYS.limit}</Muted> : <AiSaidLine outcome={reply} need={need} tabId={tabId} onAgain={() => write({ again: true })} testId="essay-said" />
        )}
      </div>
    );
  }
  if (reply.status === "needs_tap") {
    const offer = reply.offer;
    return (
      <div className="flex flex-col gap-1.5 pt-1.5" data-testid="essay-tap">
        {offer ? (
          <>
            <p className="text-xs">Write it from {offer.resume_name}?</p>
            <div className="flex gap-1.5">
              <Button
                size="sm"
                busy={busy}
                onClick={() => {
                  setTapped({ resume_id: offer.resume_id });
                  void write({ resume_id: offer.resume_id, resume_tapped: true });
                }}
              >
                Use {offer.resume_name}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setReply(null)}>
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <Muted>Add a résumé first: the draft is written from it.</Muted>
        )}
      </div>
    );
  }
  const flags = reply.flags || [];
  return (
    <div className="flex flex-col gap-1.5 pt-1.5" data-testid="essay-draft">
      <Textarea aria-label={`Draft for ${need.label}`} value={text} maxLength={max} rows={6} onChange={(e) => setText(e.target.value)} />
      <div className="flex justify-between gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 truncate" data-testid="essay-from">
          {fromLine(reply.used)}
        </span>
        <span className="tabular-nums" data-testid="essay-count">
          {text.length}/{max}
        </span>
      </div>
      {flags.length > 0 && (
        <p className="text-xs" data-testid="essay-flags">
          Check these, your résumé and the posting don't say them:{" "}
          {flags.map((f, i) => (
            <React.Fragment key={f}>
              {i > 0 && ", "}
              <span className="underline decoration-problem decoration-wavy">{f}</span>
            </React.Fragment>
          ))}
        </p>
      )}
      {text.includes("[add your example]") && <Muted>Replace each [add your example] with one of your own.</Muted>}
      <div className="flex gap-1.5">
        <Button size="sm" busy={busy} disabled={!text.trim()} onClick={useIt}>
          Use it
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => write({ again: true })}>
          Try again
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setReply(null)}>
          Close
        </Button>
      </div>
      {said && <p className="text-xs text-destructive">{said}</p>}
    </div>
  );
}
