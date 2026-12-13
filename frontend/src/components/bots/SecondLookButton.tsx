/**
 * "Second look" (spec 050 F; spec 082 R6): with Smart boost on, one press
 * asks the AI to look again at the top results on screen — any run, Claude's
 * searches too, and ones the run's own look missed. Each gets an "AI says…"
 * note; the score never changes. It spends one of today's looks, so it's an
 * action card that says so ("Uses 1 of your 10 today"), never a chip among
 * the filters. Nothing at all with Smart boost off, or when every top result
 * already has a note.
 */
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { useBoostLook, useBoostOn } from "@/hooks/useBoost";
import { useSmartBoost } from "@/hooks/useSmartBoost";
import { lookText } from "@/lib/boostWords";

/** "Uses 1 of your 10 today." — or that today's are used up. The owner is
 * never stopped, so isn't told a count. */
export function lookCost(
  boost:
    | {
        exempt?: boolean;
        caps_left?: { look?: number };
        caps?: { look?: number };
      }
    | undefined,
): { text: string; none: boolean } {
  const cap = boost?.caps?.look;
  const left = boost?.caps_left?.look;
  if (boost?.exempt || cap == null) return { text: "", none: false };
  if (left === 0)
    return { text: `You've used today's ${cap}; more tomorrow.`, none: true };
  return { text: `Uses 1 of your ${cap} today.`, none: false };
}

export function SecondLookCard({ ids }: { ids: string[] }) {
  const on = useBoostOn();
  const { data: boost } = useSmartBoost();
  const look = useBoostLook();
  if (!on || ids.length === 0) return null;
  const cost = lookCost(boost);
  const n = `${ids.length} job${ids.length === 1 ? "" : "s"}`;
  return (
    <div
      data-testid="second-look"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card border border-dashed bg-card/60 p-4 md:p-5"
    >
      <Sparkles className="h-5 w-5 shrink-0 text-boost" aria-hidden />
      <div className="min-w-0 flex-1 basis-52 space-y-0.5">
        <p className="font-medium">Ask AI to look again at {n}</p>
        <p className="text-sm text-muted-foreground">
          {cost.text && `${cost.text} `}
          {"Adds a note; scores don't change."}
        </p>
      </div>
      <Button
        variant="outline"
        className="min-h-11 gap-1.5 max-md:w-full md:min-h-9"
        disabled={look.isPending || cost.none}
        onClick={() =>
          look.mutate(ids, {
            onSuccess: (out) => {
              const said = lookText(out);
              if (said.ok) toast.success(said.text);
              else toast.error(said.text);
            },
            onError: (e) =>
              toast.error(
                errorText(e, "Couldn't take a second look. Try again."),
              ),
          })
        }
      >
        {look.isPending && (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        )}
        {look.isPending ? "Asking…" : "Ask"}
      </Button>
    </div>
  );
}
