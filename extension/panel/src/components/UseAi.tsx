// "Use AI" on any question row (spec 087 US8) and the résumé help (US9).
//
// UseAi: on a question row (not an essay's: that one has "Write a draft"),
// the AI suggests a short answer or one of the box's own choices, from the
// job picked for this fill, the résumé confirmed for that job and the saved
// answers the app lets it see. The user reads it, can edit it, and taps
// "Use it": only then does it go in the box (the frame's own `useText`,
// origin "ai_answer" or "ai_answer_edited"). Never by itself, Keep going
// included.
//
// HistoryHelp: on an "enter your résumé" page the rules couldn't fill, the AI
// says which part of the confirmed résumé goes in each left box; the app
// builds every value from the résumé itself. Each is shown with where it came
// from, and goes in only on "Use" (or "Use all"), origin "ai_history".
import * as React from "react";
import { Sparkles } from "lucide-react";
import { Button, Input, Muted, Textarea } from "@/ui";
import { send } from "@/lib/chrome";
import { CHOICE_KINDS, historyNeeds } from "@/lib/quickCards";
import type { FillNeed } from "@/lib/store";
import { useEssayOn } from "@/components/EssayDraft";
import { AI_WAIT, AiSaidLine, aiReply, aiSaid } from "@/components/AiSaid";

type Status = "ok" | "no_job" | "needs_tap" | "refused" | "off" | "ai_failed" | "limit" | "no_history";

interface Offer {
  resume_id: string;
  resume_name: string;
}

interface AnswerReply {
  status?: Status;
  pick?: string | null;
  text?: string;
  flags?: string[];
  offer?: Offer | null;
  why?: string | null;
  topic?: string | null;
}

interface Proposal {
  handle: string;
  value: string;
  entry: string;
}

interface HelpReply {
  status?: Status;
  proposals?: Proposal[];
  offer?: Offer | null;
}

/** What each outcome says (exported for its test; 090: one line, one button, `AiSaid`). */
export const AI_SAYS: Record<Exclude<Status, "ok" | "needs_tap">, string> = {
  no_job: aiSaid({ status: "no_job" }).text,
  refused: aiSaid({ status: "refused" }).text,
  off: aiSaid({ status: "off" }).text,
  ai_failed: aiSaid({ status: "ai_failed" }).text,
  limit: aiSaid({ status: "limit" }).text,
  no_history: aiSaid({ status: "no_history" }).text,
};

/** The default limit of a typed answer when the box has none of its own. */
export const DEFAULT_MAX = 300;

function said(status: Status | undefined): string {
  return AI_SAYS[status as keyof typeof AI_SAYS] || AI_SAYS.ai_failed;
}

function TapResume({ offer, busy, onUse, onCancel, what }: { offer?: Offer | null; busy: boolean; onUse: (o: Offer) => void; onCancel: () => void; what: string }) {
  if (!offer) return <Muted>Add a résumé first: {what} comes from it.</Muted>;
  return (
    <div className="flex flex-col gap-1.5" data-testid="ai-tap">
      <p className="text-xs">Write it from {offer.resume_name}?</p>
      <div className="flex gap-1.5">
        <Button size="sm" busy={busy} onClick={() => onUse(offer)}>
          Use {offer.resume_name}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function UseAi({ need, tabId }: { need: FillNeed; tabId: number }) {
  const [busy, setBusy] = React.useState(false);
  const [reply, setReply] = React.useState<AnswerReply | null>(null);
  const [text, setText] = React.useState("");
  const [original, setOriginal] = React.useState("");
  const [tapped, setTapped] = React.useState<string | null>(null);
  const [error, setError] = React.useState("");
  const [used, setUsed] = React.useState(false);
  const choices = CHOICE_KINDS.has(need.kind) ? need.options || [] : [];
  const max = need.max && need.max > 0 ? need.max : DEFAULT_MAX;

  async function ask(extra: { again?: boolean; resume_id?: string } = {}) {
    setBusy(true);
    setError("");
    const rid = extra.resume_id || tapped;
    const r = aiReply<AnswerReply>(
      await send({
        type: "aiAnswer",
        tabId,
        question: need.label,
        ...(choices.length ? { options: choices } : { max }),
        ...(rid ? { resume_id: rid, resume_tapped: true } : {}),
        ...(extra.again ? { again: true } : {}),
      }),
    );
    setBusy(false);
    setReply(r);
    if (r.status === "ok" && !r.pick) {
      const t = (r.text || "").slice(0, max);
      setText(t);
      setOriginal(t);
    }
  }

  async function useIt() {
    const value = reply?.pick || text;
    if (!value.trim()) return;
    setBusy(true);
    const origin = reply?.pick || text.trim() === original.trim() ? "ai_answer" : "ai_answer_edited";
    const r = await send({ type: "fillAction", tabId, frameId: need.frameId, action: "useText", id: need.id, value, origin });
    setBusy(false);
    if (!r?.ok) {
      setError("This box didn't take it. Put it in the box on the page.");
      return;
    }
    setUsed(true);
  }

  if (used) {
    return (
      <p className="pt-1.5 text-xs text-done" data-testid="ai-used">
        It's in the box. Check it on the page.
      </p>
    );
  }
  if (!reply || (reply.status !== "ok" && reply.status !== "needs_tap")) {
    return (
      <div className="flex flex-col gap-1 pt-1.5">
        {!reply?.status && (
          <button type="button" className="inline-flex cursor-pointer items-center gap-1 self-start text-xs text-primary underline underline-offset-2 disabled:opacity-60" disabled={busy} onClick={() => ask()} data-testid="ai-ask">
            <Sparkles aria-hidden className="size-3" /> Use AI
          </button>
        )}
        {busy && <Muted data-testid="ai-wait">{AI_WAIT}</Muted>}
        {reply?.status && !busy && <AiSaidLine outcome={reply} need={need} tabId={tabId} onAgain={() => ask({ again: true })} />}
      </div>
    );
  }
  if (reply.status === "needs_tap") {
    return (
      <div className="pt-1.5">
        <TapResume
          offer={reply.offer}
          busy={busy}
          what="this answer"
          onCancel={() => setReply(null)}
          onUse={(o) => {
            setTapped(o.resume_id);
            void ask({ resume_id: o.resume_id });
          }}
        />
        {busy && <Muted data-testid="ai-wait">{AI_WAIT}</Muted>}
      </div>
    );
  }
  const flags = reply.flags || [];
  return (
    <div className="flex flex-col gap-1.5 pt-1.5" data-testid="ai-suggestion">
      {reply.pick ? (
        <p className="text-sm">
          <span className="text-muted-foreground">AI suggests:</span> <span className="font-medium" data-testid="ai-pick">{reply.pick}</span>
        </p>
      ) : max > 120 ? (
        <Textarea aria-label={`AI answer for ${need.label}`} value={text} maxLength={max} rows={3} onChange={(e) => setText(e.target.value)} />
      ) : (
        <Input aria-label={`AI answer for ${need.label}`} value={text} maxLength={max} onChange={(e) => setText(e.target.value)} />
      )}
      {flags.length > 0 && (
        <p className="text-xs" data-testid="ai-flags">
          Check these, your résumé and the posting don't say them:{" "}
          {flags.map((f, i) => (
            <React.Fragment key={f}>
              {i > 0 && ", "}
              <span className="underline decoration-problem decoration-wavy">{f}</span>
            </React.Fragment>
          ))}
        </p>
      )}
      <div className="flex gap-1.5">
        <Button size="sm" busy={busy} disabled={!(reply.pick || text.trim())} onClick={useIt}>
          Use it
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => ask({ again: true })}>
          Try again
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setReply(null)}>
          Close
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** "Place my résumé with AI" (087 US9): one row above the left boxes of a work history or education page. */
export function HistoryHelp({ needs, tabId }: { needs: readonly FillNeed[]; tabId: number | undefined }) {
  const on = useEssayOn();
  const boxes = React.useMemo(() => historyNeeds(needs), [needs]);
  const [busy, setBusy] = React.useState(false);
  const [reply, setReply] = React.useState<HelpReply | null>(null);
  const [tapped, setTapped] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<Record<string, "in" | "failed">>({});
  if (!on || tabId == null || !boxes.length) return null;
  const byId = new Map(boxes.map((n) => [n.id, n]));

  async function ask(resumeId?: string) {
    setBusy(true);
    const rid = resumeId || tapped;
    // Only what the outline needs: never what a box holds.
    const sent = boxes.map((n) => ({ id: n.id, label: n.label, kind: n.kind, options: n.options, section: n.section, block: n.block, max: n.max }));
    const r = aiReply<HelpReply>(await send({ type: "historyHelp", tabId, needs: sent, ...(rid ? { resume_id: rid, resume_tapped: true } : {}) }));
    setBusy(false);
    setReply(r);
    setDone({});
  }

  async function use(p: Proposal): Promise<boolean> {
    const n = byId.get(p.handle);
    if (!n) return false;
    const r = await send({ type: "fillAction", tabId, frameId: n.frameId, action: "useText", id: n.id, value: p.value, origin: "ai_history" });
    setDone((d) => ({ ...d, [p.handle]: r?.ok ? "in" : "failed" }));
    return !!r?.ok;
  }

  async function useAll(list: Proposal[]) {
    setBusy(true);
    for (const p of list) if (!done[p.handle]) await use(p);
    setBusy(false);
  }

  const proposals = (reply?.status === "ok" && reply.proposals) || [];
  const open = proposals.filter((p) => byId.has(p.handle) && done[p.handle] !== "in");
  return (
    <li className="px-4 py-2.5" data-testid="history-help">
      <p className="font-medium">Your résumé's jobs and schools</p>
      {!reply || (reply.status !== "ok" && reply.status !== "needs_tap") ? (
        <div className="flex flex-col gap-1 pt-1">
          <Muted>Job Catcher couldn't place them on this page. AI can say which part goes in which box; you check each one.</Muted>
          <Button variant="outline" size="sm" className="self-start" busy={busy} onClick={() => ask()} data-testid="history-ask">
            <Sparkles aria-hidden /> Place my résumé with AI
          </Button>
          {busy && <Muted data-testid="history-wait">{AI_WAIT}</Muted>}
          {reply?.status && !busy && <Muted data-testid="history-said">{said(reply.status)}</Muted>}
        </div>
      ) : reply.status === "needs_tap" ? (
        <div className="pt-1">
          <TapResume
            offer={reply.offer}
            busy={busy}
            what="these boxes"
            onCancel={() => setReply(null)}
            onUse={(o) => {
              setTapped(o.resume_id);
              void ask(o.resume_id);
            }}
          />
        </div>
      ) : !proposals.length ? (
        <Muted className="pt-1" data-testid="history-none">
          AI couldn't place your résumé here with confidence. Fill these yourself.
        </Muted>
      ) : (
        <div className="flex flex-col gap-1.5 pt-1">
          <ul className="flex flex-col gap-1.5" data-testid="history-proposals">
            {proposals.map((p) => (
              <li key={p.handle} className="flex items-start gap-2 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-muted-foreground">{byId.get(p.handle)?.label}</p>
                  <p className="whitespace-pre-line break-words text-sm font-medium">{p.value}</p>
                  <p className="text-muted-foreground">From {p.entry}</p>
                </div>
                {done[p.handle] === "in" ? (
                  <span className="text-done">In</span>
                ) : (
                  <Button size="sm" variant="outline" aria-label={`Use for ${byId.get(p.handle)?.label}`} onClick={() => void use(p)}>
                    Use
                  </Button>
                )}
                {done[p.handle] === "failed" && <span className="text-destructive">Didn't take</span>}
              </li>
            ))}
          </ul>
          <div className="flex gap-1.5">
            {open.length > 1 && (
              <Button size="sm" busy={busy} onClick={() => void useAll(open)}>
                Use all
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setReply(null)}>
              Close
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
