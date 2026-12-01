import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useSetSmartBoost, useSmartBoost } from "@/hooks/useSmartBoost";

/**
 * Smart boost (spec 049 US9), under Me → My AI: small AI suggestions the
 * person taps to accept. Off until they turn it on, with plain words on what
 * is sent and to whom. Everything works the same with it off.
 */
export function SmartBoostCard() {
  const { data } = useSmartBoost();
  const set = useSetSmartBoost();
  if (!data) return null;
  return (
    <Card>
      <CardContent className="flex items-start justify-between gap-3 py-4">
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor="smart-boost" className="text-sm font-medium">
            Smart boost
          </Label>
          <p className="text-xs text-muted-foreground">
            Small AI suggestions you tap to accept. Your résumé and the job text are sent to
            NVIDIA to do this, without your name, email, phone or address.
          </p>
          {!data.available && (
            <p className="text-xs text-muted-foreground">Not set up on this server yet.</p>
          )}
          {set.isError && <p className="text-xs text-destructive">Couldn't save that. Try again.</p>}
        </div>
        <Switch
          id="smart-boost"
          className="shrink-0"
          checked={data.on}
          disabled={set.isPending || (!data.available && !data.on)}
          onCheckedChange={(on) => set.mutate(on)}
        />
      </CardContent>
    </Card>
  );
}
