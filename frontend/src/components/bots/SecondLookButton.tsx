/**
 * "Second look" (spec 050 F): with Smart boost on, one press asks the AI to
 * look again at the top results on screen — any run, Claude's searches too,
 * and ones the run's own look missed. Each gets an "AI says…" note; the
 * score never changes. Bounded by the same daily allowance. Nothing at all
 * with Smart boost off, or when every top result already has a note.
 */
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { useBoostLook, useBoostOn } from "@/hooks/useBoost";
import { lookText } from "@/lib/boostWords";

export function SecondLookButton({
  ids,
  className,
}: {
  ids: string[];
  className?: string;
}) {
  const on = useBoostOn();
  const look = useBoostLook();
  if (!on || ids.length === 0) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      className={className ?? "min-h-11 gap-1.5"}
      disabled={look.isPending}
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
      {look.isPending ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      ) : (
        <Sparkles className="h-4 w-4" aria-hidden />
      )}
      {look.isPending ? "Taking a second look…" : `Second look (${ids.length})`}
    </Button>
  );
}
