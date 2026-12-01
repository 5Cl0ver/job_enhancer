import { useState } from "react";
import { Loader2, Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ChoiceInput } from "@/components/apply/AppBoxes";
import { useStepFixes } from "@/hooks/useApply";
import { useBoostAnswer } from "@/hooks/useBoost";
import type { ApplyRun, NeedItem } from "@/lib/apply";
import { needFixes, needKey } from "@/lib/applyForMe";

/**
 * Needs you (spec 045): the required boxes Job Catcher couldn't fill, each
 * with the site's own choices as one-tap buttons. The answers go back to Job
 * Catcher as fixes; "Save for next time" (on) keeps them for every site.
 * With Smart boost on (049 J), a question your answers don't cover gets a
 * draft "Suggested by AI": Use it, Edit or No.
 */
export function AppNeeds({ run }: { run: ApplyRun }) {
  const send = useStepFixes();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [keep, setKeep] = useState(true);
  const needs = run.needs ?? [];
  if (run.status !== "needs_you" || !needs.length) return null;
  const fixes = needFixes(needs, answers, keep);
  return (
    <div className="space-y-4">
      {run.help?.what && <p className="text-sm">{run.help.what}</p>}
      <ul className="space-y-4">
        {needs.map((n) => {
          const key = needKey(n);
          return (
            <li key={key} className="space-y-2 rounded-lg border bg-background p-3">
              <p className="text-sm font-medium">{n.q}</p>
              {n.why && (
                <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
                  {n.why}
                </p>
              )}
              <AiDraft
                runId={run.id}
                need={n}
                busy={send.isPending}
                onUse={(to) => send.mutate({ runId: run.id, fixes: needFixes([n], { [key]: to }, keep) })}
                onEdit={(to) => setAnswers((a) => ({ ...a, [key]: to }))}
              />
              <ChoiceInput
                label={n.q}
                options={n.options}
                free={n.free}
                value={answers[key] ?? ""}
                onChange={(v) => setAnswers((a) => ({ ...a, [key]: v }))}
              />
            </li>
          );
        })}
      </ul>
      <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
        <span>
          Save for next time
          <span className="block text-xs text-muted-foreground">Job Catcher answers it by itself on any site.</span>
        </span>
        <Switch checked={keep} onCheckedChange={setKeep} aria-label="Save for next time" />
      </label>
      <Button
        className="w-full gap-1.5"
        disabled={!fixes.length || send.isPending}
        onClick={() => send.mutate({ runId: run.id, fixes }, { onSuccess: () => setAnswers({}) })}
      >
        {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
        {fixes.length > 1 ? `Put in ${fixes.length} answers` : "Put it in"}
      </Button>
      {fixes.length > 0 && fixes.length < needs.length && (
        <p className="text-center text-xs text-muted-foreground">
          You can answer the rest on the page, or here after this.
        </p>
      )}
      {send.isError && <p className="text-sm text-destructive">Couldn't send. Try again.</p>}
    </div>
  );
}

/**
 * Smart boost's draft for one question (049 J). Nothing with Smart boost off,
 * for a private question (self-ID, consent, legal, age, pay — unless your
 * profile answers it), for one your answers already cover, or when the AI has
 * none. Use it puts it in now; Edit puts it in the box to change first.
 */
function AiDraft({
  runId,
  need,
  busy,
  onUse,
  onEdit,
}: {
  runId: string;
  need: NeedItem;
  busy: boolean;
  onUse: (to: string) => void;
  onEdit: (to: string) => void;
}) {
  const [gone, setGone] = useState(false);
  const { data } = useBoostAnswer({ question: need.q, choices: need.options, runId }, !gone);
  if (gone || !data?.available || !data.draft) return null;
  const done = (fn: (to: string) => void) => () => {
    fn(data.draft);
    setGone(true);
  };
  return (
    <div className="space-y-1.5 rounded-md border border-dashed bg-muted/40 p-2.5" aria-label="Suggested answer">
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        <Sparkles className="h-3.5 w-3.5" aria-hidden />
        {data.from_profile ? "From your profile" : "Suggested by AI"}
      </p>
      <p className="whitespace-pre-wrap break-words text-sm">{data.draft}</p>
      {data.why && !data.from_profile && <p className="text-xs text-muted-foreground">{data.why}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="pointer-coarse:min-h-11" disabled={busy} onClick={done(onUse)}>
          Use it
        </Button>
        <Button size="sm" variant="outline" className="pointer-coarse:min-h-11" onClick={done(onEdit)}>
          Edit
        </Button>
        <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" onClick={() => setGone(true)}>
          No
        </Button>
      </div>
    </div>
  );
}
