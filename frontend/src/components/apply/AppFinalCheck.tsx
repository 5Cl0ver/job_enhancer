import { useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useFinalOk } from "@/hooks/useApply";
import type { ApplyRun, CheckItem } from "@/lib/apply";
import { openChecks } from "@/lib/applyForMe";
import { cn } from "@/lib/utils";

function Item({ item }: { item: CheckItem }) {
  const boxes = item.boxes ?? [];
  const fixes = item.fixes ?? [];
  return (
    <li className={cn("rounded-lg border p-3", !item.ok && "border-amber-500/50 bg-amber-500/5")}>
      <p className="flex items-center gap-2 text-sm font-medium">
        {item.ok ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-label="OK" />
        ) : (
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-label="Look at this" />
        )}
        {item.label}
      </p>
      {!item.ok && item.detail && <p className="mt-1 text-sm">{item.detail}</p>}
      {!item.ok && (boxes.length > 0 || fixes.length > 0) && (
        <ul className="mt-2 space-y-1 text-sm">
          {boxes.map((b, i) => (
            <li key={`b${i}`} className="break-words">
              <span className="text-muted-foreground">{b.title ? `${b.title}: ` : ""}</span>
              {b.q} <span className="text-muted-foreground">→</span> {b.a?.trim() || <em>empty</em>}
              {b.want && <span className="text-muted-foreground"> (should be {b.want})</span>}
            </li>
          ))}
          {fixes.map((f, i) => (
            <li key={`f${i}`} className="break-words">
              {f.q} <span className="text-muted-foreground">→ {f.a} (not in yet)</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * The final check (spec 045), before the site's last Submit: files attached,
 * every required box filled, names right, personal answers as set, nothing
 * left to check. The Submit stays locked until "OK — I'll press Submit";
 * then the user presses the site's Submit themselves.
 */
export function AppFinalCheck({ run }: { run: ApplyRun }) {
  if (run.status !== "final_check") return null;
  // A new set of open items is a new look: the tick starts over.
  const openKeys = openChecks(run.checklist).map((i) => i.key);
  return <FinalCheckBody key={openKeys.join(",")} run={run} />;
}

function FinalCheckBody({ run }: { run: ApplyRun }) {
  const ok = useFinalOk();
  const [anyway, setAnyway] = useState(false);
  const items = run.checklist ?? [];
  const open = openChecks(items);
  return (
    <div className="space-y-3">
      {items.length ? (
        <ul className="space-y-2">
          {items.map((i) => (
            <Item key={i.key} item={i} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Getting the checklist…</p>
      )}
      <p className="text-sm text-muted-foreground">
        Fix anything on the page itself: Job Catcher reads the step again. Then come back here.
      </p>
      {open.length > 0 && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4"
            checked={anyway}
            onChange={(e) => setAnyway(e.target.checked)}
          />
          <span>
            I looked at {open.length === 1 ? "it" : `these ${open.length}`} on the page, and it's fine. (Job Catcher
            can't read every box.)
          </span>
        </label>
      )}
      <Button
        className="w-full gap-1.5"
        size="lg"
        disabled={ok.isPending || (open.length > 0 && !anyway)}
        onClick={() => ok.mutate({ runId: run.id, acceptOpen: open.map((i) => i.key) })}
      >
        {ok.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ShieldCheck className="h-4 w-4" aria-hidden />}
        OK — I'll press Submit
      </Button>
      <p className="text-xs text-muted-foreground">
        Nothing is sent by the app or Job Catcher. After your OK, you press the site's own Submit button.
      </p>
      {ok.isError && <p className="text-sm text-destructive">{(ok.error as Error).message || "Couldn't save that. Try again."}</p>}
    </div>
  );
}
