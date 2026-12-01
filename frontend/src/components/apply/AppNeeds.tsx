import { useState } from "react";
import { Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ChoiceInput } from "@/components/apply/AppBoxes";
import { useStepFixes } from "@/hooks/useApply";
import type { ApplyRun } from "@/lib/apply";
import { needFixes, needKey } from "@/lib/applyForMe";

/**
 * Needs you (spec 045): the required boxes Job Catcher couldn't fill, each
 * with the site's own choices as one-tap buttons. The answers go back to Job
 * Catcher as fixes; "Save for next time" (on) keeps them for every site.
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
