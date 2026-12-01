/**
 * Learning from skips (spec 046 E, FR-029): "You skipped 3 contract jobs —
 * stop showing those?" The rule is made only on Yes; No is remembered.
 */
import { Lightbulb } from "lucide-react";
import { toast } from "sonner";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { useOffers, useRuleChange } from "@/hooks/useBots";

export function OfferBanner({ botId }: { botId: string }) {
  const { data: offers } = useOffers(botId);
  const change = useRuleChange();
  const offer = offers?.[0];
  if (!offer) return null;

  const answer = (yes: boolean) =>
    change.mutate(
      yes
        ? { botId, kind: offer.kind, value: offer.value }
        : { botId, kind: "dismiss", value: offer.key },
      {
        onSuccess: () => {
          if (yes) toast.success("Done — the bot leaves those out from now on");
        },
        onError: (e) => toast.error(errorText(e, "Couldn't change that")),
      },
    );

  return (
    <div
      role="group"
      aria-label="Suggested rule"
      className="flex flex-col gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm sm:flex-row sm:items-center"
    >
      <p className="flex flex-1 items-start gap-2">
        <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
        {offer.text}
      </p>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => answer(true)} disabled={change.isPending}>
          Yes, stop
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => answer(false)}
          disabled={change.isPending}
        >
          No thanks
        </Button>
      </div>
    </div>
  );
}
