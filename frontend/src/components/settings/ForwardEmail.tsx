/**
 * Forward your job emails (spec 070): any email, no password.
 *
 * The user gets a private address (jobs-…@the app's mail domain) with Copy,
 * the steps for their mail app (forward by hand, or a rule that forwards job
 * emails by itself), and "Last email received: …". A Gmail or Yahoo code to
 * confirm the address shows here as soon as it arrives. Shown only when the
 * server has forwarding set up (it lists the choice in GET /v1/email/providers).
 */
import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, ArrowUpRight, Copy, Loader2, RefreshCw } from "lucide-react";
import {
  useEmailForward,
  useForwardSettings,
  useMakeForward,
  useRotateForward,
  type EmailForward,
} from "@/hooks/useEmailAccount";
import { FORWARD_APPS, lastReceivedText, type MailApp } from "@/lib/forwardSteps";
import { dateTimeText } from "@/lib/inboxChecks";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

export function ForwardEmail({ onBack }: { onBack?: () => void }) {
  const { data: fwd, isLoading, isError, refetch } = useEmailForward();
  const make = useMakeForward();

  return (
    <div className="space-y-4" role="region" aria-label="Forward your job emails">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground md:min-h-8"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> Pick another email
        </button>
      )}
      <div>
        <p className="text-lg font-semibold">Forward your job emails</p>
        <p className="text-sm text-muted-foreground">
          Works with any email, and the app never needs your password. Forward job emails to your own private
          address and they show up in your Inbox, sorted onto your jobs.
        </p>
      </div>

      {isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…
        </p>
      ) : isError ? (
        <p className="text-sm text-muted-foreground">
          Couldn&apos;t load your forwarding address.{" "}
          <button type="button" className="font-medium underline" onClick={() => refetch()}>
            Try again
          </button>
        </p>
      ) : !fwd?.address ? (
        <div className="space-y-2">
          <Button className="h-11 gap-1.5 md:h-9" disabled={make.isPending} onClick={() => make.mutate()}>
            {make.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            Get my address
          </Button>
          {make.isError && (
            <p role="alert" className="text-sm text-problem">
              Couldn&apos;t make the address. Try again.
            </p>
          )}
        </div>
      ) : (
        <ForwardDetails fwd={fwd} />
      )}
    </div>
  );
}

function ForwardDetails({ fwd }: { fwd: EmailForward }) {
  const [app, setApp] = useState<MailApp>("gmail");
  const how = FORWARD_APPS.find((a) => a.app === app) ?? FORWARD_APPS[0];
  const address = fwd.address ?? "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      toast.success("Address copied");
    } catch {
      toast.error("Couldn't copy. Select the address and copy it yourself.");
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="forward-address">Your forwarding address</Label>
        <div className="flex gap-2">
          <input
            id="forward-address"
            readOnly
            value={address}
            onFocus={(e) => e.currentTarget.select()}
            className="h-11 min-w-0 flex-1 rounded-md border bg-secondary px-3 font-mono text-sm md:h-9"
          />
          <Button variant="outline" className="h-11 shrink-0 gap-1.5 md:h-9" onClick={copy}>
            <Copy className="h-4 w-4" aria-hidden /> Copy
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Private to you. Anyone with it can send you job emails, so keep it to yourself.</p>
      </div>

      {(fwd.confirm_code || fwd.confirm_link) && (
        <div role="status" className="space-y-1 rounded-lg bg-needs-soft px-4 py-3 text-sm">
          <p className="font-medium">Your email asked to confirm this address.</p>
          {fwd.confirm_code && (
            <p>
              Code: <span className="font-mono text-base font-semibold">{fwd.confirm_code}</span>
            </p>
          )}
          {fwd.confirm_link && (
            <a
              href={fwd.confirm_link}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center gap-1 font-medium underline md:min-h-8"
            >
              Open the confirm link <ArrowUpRight className="h-4 w-4" aria-hidden />
            </a>
          )}
        </div>
      )}

      <p className="text-sm text-muted-foreground" aria-live="polite">
        {lastReceivedText(fwd, dateTimeText)}
      </p>

      <div className="space-y-2">
        <p className="text-sm font-medium">How to forward from</p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Your email">
          {FORWARD_APPS.map((a) => (
            <button
              key={a.app}
              type="button"
              aria-pressed={a.app === app}
              onClick={() => setApp(a.app)}
              className={cn(
                "min-h-11 rounded-full border px-3 text-sm md:min-h-8",
                a.app === app ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent/60",
              )}
            >
              {a.name}
            </button>
          ))}
        </div>
        <div className="space-y-2 rounded-lg border p-3 text-sm" aria-label={`${how.name} steps`}>
          <p>
            <span className="font-medium">One email:</span> {how.byHand}
          </p>
          {how.rule.length > 0 && (
            <>
              <p className="font-medium">Every job email, by itself:</p>
              <ol className="space-y-2">
                {how.rule.map((step, i) => (
                  <li key={step} className="flex gap-3">
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
                      aria-hidden
                    >
                      {i + 1}
                    </span>
                    <span className="pt-0.5">{step}</span>
                  </li>
                ))}
              </ol>
            </>
          )}
          {how.note && <p className="text-muted-foreground">{how.note}</p>}
        </div>
        <p className="text-xs text-muted-foreground">
          Forward only job emails: a rule that matches words like application, interview or offer keeps the rest of
          your email private.
        </p>
      </div>

      {!fwd.inbox_connected && <ForwardAutoMove fwd={fwd} />}
      <NewAddress />
    </div>
  );
}

function ForwardAutoMove({ fwd }: { fwd: EmailForward }) {
  const settings = useForwardSettings();
  return (
    <div className="flex items-center justify-between gap-3 border-t pt-3">
      <span className="min-w-0">
        <Label htmlFor="forward-auto-move" className="text-sm font-medium">
          Move jobs automatically
        </Label>
        <span className="block text-xs text-muted-foreground">
          Only when the app is sure which job an email is about. You can undo any move.
        </span>
        {settings.isError && <span className="block text-xs text-problem">Couldn&apos;t save that. Try again.</span>}
      </span>
      <Switch
        id="forward-auto-move"
        checked={fwd.auto_move}
        disabled={settings.isPending}
        onCheckedChange={(checked) => settings.mutate({ auto_move: checked })}
      />
    </div>
  );
}

/** Replace the address (if it leaked, or to stop forwarding). */
function NewAddress() {
  const rotate = useRotateForward();
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <div className="flex justify-end border-t pt-3">
        <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" onClick={() => setAsking(true)}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden /> New address
        </Button>
      </div>
    );
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
      <p className="text-sm">The old address stops working. Change it in any forwarding rule too.</p>
      <Button variant="ghost" size="sm" onClick={() => setAsking(false)} disabled={rotate.isPending}>
        Cancel
      </Button>
      <Button
        size="sm"
        disabled={rotate.isPending}
        onClick={() =>
          rotate.mutate(undefined, {
            onSuccess: () => {
              setAsking(false);
              toast.success("New address made");
            },
            onError: () => toast.error("Couldn't make a new address. Try again."),
          })
        }
        className="gap-1.5"
      >
        {rotate.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        Make a new address
      </Button>
    </div>
  );
}
