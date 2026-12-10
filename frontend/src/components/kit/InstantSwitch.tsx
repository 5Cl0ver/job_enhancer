/**
 * A switch that saves the moment it's flipped (spec 061 kit, 051 FR-012):
 * it moves at once, says "Saved ✓" when the server agrees, and turns itself
 * back with a plain error when it doesn't. Switches never use the Save bar.
 */
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/** The small "Saved ✓" every instant change shows. */
export function SavedTick({ className }: { className?: string }) {
  return (
    <span role="status" className={cn("inline-flex items-center gap-1 text-sm font-medium text-done", className)}>
      <Check className="h-4 w-4" aria-hidden /> Saved
    </span>
  );
}

const TICK_MS = 2000;

export function InstantSwitch({
  id,
  checked,
  onSave,
  label,
  disabled,
  className,
}: {
  id?: string;
  /** What the server has now. */
  checked: boolean;
  /** Saves the new value; reject to turn the switch back. */
  onSave: (next: boolean) => Promise<unknown>;
  /** What the switch is for, read out when there's no visible <label>. */
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [shown, setShown] = useState(checked);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<"idle" | "saved" | "error">("idle");
  // The server's value wins whenever it changes (another tab, a refetch).
  useEffect(() => {
    if (!busy) setShown(checked);
  }, [checked, busy]);
  useEffect(() => {
    if (state !== "saved") return;
    const t = window.setTimeout(() => setState("idle"), TICK_MS);
    return () => window.clearTimeout(t);
  }, [state]);

  async function flip(next: boolean) {
    setShown(next);
    setBusy(true);
    setState("idle");
    try {
      await onSave(next);
      setState("saved");
    } catch {
      setShown(!next);
      setState("error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className={cn("inline-flex shrink-0 items-center gap-2", className)}>
      {state === "saved" && <SavedTick />}
      {state === "error" && (
        <span role="alert" className="text-sm text-problem">
          Couldn't save. Try again.
        </span>
      )}
      <Switch id={id} aria-label={label} checked={shown} disabled={disabled || busy} onCheckedChange={flip} />
    </span>
  );
}
