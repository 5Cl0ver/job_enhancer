/**
 * Morning summary settings (spec 046 E): the time (in the user's own time
 * zone), and whether it also comes by push on this device or by email. The
 * in-app Today card is always on. Each channel the server hasn't set up is
 * shown as unavailable, never as a broken switch.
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
    <section aria-label="Morning summary" className="space-y-3 rounded-xl border p-4">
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
        <Label htmlFor="summary-push">
          Push on this device
          {!canPush && (
            <span className="block text-xs font-normal text-muted-foreground">
              {pushSupported() ? "Not set up on this server yet" : "This browser can't get notifications"}
            </span>
          )}
        </Label>
        <Switch
          id="summary-push"
          checked={prefs.push_on}
          disabled={!canPush || busy}
          onCheckedChange={(on) => void setPush(on)}
        />
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="summary-email">
          Email
          {!prefs.email_ready && (
            <span className="block text-xs font-normal text-muted-foreground">
              Not set up on this server yet
            </span>
          )}
        </Label>
        <Switch
          id="summary-email"
          checked={prefs.email_on}
          disabled={!prefs.email_ready || save.isPending}
          onCheckedChange={(on) =>
            save.mutate({ email_on: on, tz: localZone() }, { onError: fail })
          }
        />
      </div>
    </section>
  );
}
