/**
 * Typed settings save one way (spec 061 kit, 051 R4): a bar that appears
 * only when something changed, with Save and Discard. Switches save on their
 * own and never use it. While something is unsaved, closing the tab asks first.
 */
import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function SaveBar({
  dirty,
  saving = false,
  error,
  onSave,
  onDiscard,
  className,
}: {
  dirty: boolean;
  saving?: boolean;
  /** Why the last save failed; the typed values stay. */
  error?: string | null;
  onSave: () => void;
  onDiscard: () => void;
  className?: string;
}) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (!dirty) return null;
  return (
    <div
      role="region"
      aria-label="Unsaved changes"
      className={cn(
        // Above the phone's tab bar; at the foot of the column on a computer.
        "fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 md:sticky md:inset-x-auto md:bottom-4",
        "flex flex-wrap items-center gap-3 rounded-card border bg-raised px-4 py-3 shadow-lg",
        className,
      )}
    >
      <p className={cn("min-w-0 flex-1 text-sm", error ? "text-problem" : "text-muted-foreground")}>
        {error ?? "You have changes that aren't saved."}
      </p>
      <Button variant="ghost" onClick={onDiscard} disabled={saving}>
        Discard
      </Button>
      <Button onClick={onSave} disabled={saving}>
        {saving && <Loader2 className="animate-spin" aria-hidden />}
        Save changes
      </Button>
    </div>
  );
}
