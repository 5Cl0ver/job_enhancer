/**
 * Morning summary settings (spec 046 E): the time (in the user's own time
 * zone), and whether it also comes by push on this device or by email. The
 * in-app Today card is always on. A channel the server hasn't set up says
 * "Coming soon" instead of showing a switch that can't move (spec 082).
 */
import { useState } from "react";
import { toast } from "sonner";
import { errorText } from "@/components/scout/errorText";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useNotifyPrefs, useSaveNotifyPrefs } from "@/hooks/useBots";
import { localZone } from "@/lib/bots";
import { disablePush, enablePush, pushSupported } from "@/lib/push";

export function SummarySettings() {
  const { data: prefs } = useNotifyPrefs();
  const save = useSaveNotifyPrefs();
  const [busy, setBusy] = useState(false);
  if (!prefs) return null;

  const fail = (e: unknown) => toast.error(errorText(e, (e as Error)?.message || "Couldn't save"));

  const setTime = (time: string) => {
    if (!/^\d\d:\d\d$/.test(time)) return;
    save.mutate({ time, tz: localZone() }, { onError: fail });
  };

  const setPush = async (on: boolean) => {
    setBusy(true);
    try {
      if (on) await enablePush(prefs.vapid_key ?? "");
      else await disablePush();
      await save.mutateAsync({ push_on: on, tz: localZone() });
      toast.success(on ? "Push is on for this device" : "Push is off");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const canPush = prefs.push_ready && !!prefs.vapid_key && pushSupported();

  return (
    <section aria-label="Morning summary" className="space-y-3 rounded-card border bg-card p-4 md:p-5">
      <div>
        <h2 className="font-semibold">Morning summary</h2>
        <p className="text-sm text-muted-foreground">
          Top 3 new jobs with reasons, the counts, and anything that needs you. Always in
          the app as Today.
        </p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="summary-time">Time</Label>
        <Input
          id="summary-time"
          type="time"
          className="w-32"
          defaultValue={prefs.time}
          onBlur={(e) => setTime(e.target.value)}
        />
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="summary-push">Push on this device</Label>
        {canPush ? (
          <Switch
            id="summary-push"
            checked={prefs.push_on}
            disabled={busy}
            onCheckedChange={(on) => void setPush(on)}
          />
        ) : (
          <span className="text-sm text-muted-foreground">
            {pushSupported() ? "Coming soon" : "This browser can't get notifications"}
          </span>
        )}
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="summary-email">Email</Label>
        {prefs.email_ready ? (
          <Switch
            id="summary-email"
            checked={prefs.email_on}
            disabled={save.isPending}
            onCheckedChange={(on) => save.mutate({ email_on: on, tz: localZone() }, { onError: fail })}
          />
        ) : (
          <span className="text-sm text-muted-foreground">Coming soon</span>
        )}
      </div>
    </section>
  );
}
