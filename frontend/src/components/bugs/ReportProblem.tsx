/**
 * Report a problem (spec 044, FR-020): anyone signed in tells us what went
 * wrong, in their own words. It's sent with the page (its path, never the
 * query) and the app's version and device, to the owner's Bugs & ideas.
 * Nothing comes back but "Sent": the inbox is the owner's to read.
 */
import { useState } from "react";
import { useLocation } from "react-router-dom";
import { Check, Loader2, MessageSquareWarning, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { appContext } from "@/lib/catchErrors";
import { cn } from "@/lib/utils";

const MAX = 2000;

export function ReportProblemDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { pathname } = useLocation();
  const [what, setWhat] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next && state === "sent") {
      setState("idle");
      setWhat("");
    }
  };

  const send = async () => {
    if (!what.trim() || state === "sending") return;
    setState("sending");
    setError("");
    try {
      await api.post("/v1/bugs/report", {
        what: what.trim(),
        section: "app",
        place: pathname,
        context: appContext(),
      });
      setState("sent");
    } catch (err) {
      setState("idle");
      setError(
        (err as { status?: number } | null)?.status === 429
          ? "That's a lot of reports. Try again in an hour."
          : "Couldn't send it. Try again.",
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Report a problem</DialogTitle>
          <DialogDescription>
            Say what happened and what you expected. We see this page&apos;s address and
            your device, never your answers or passwords.
          </DialogDescription>
        </DialogHeader>
        {state === "sent" ? (
          <p role="status" className="flex items-center gap-2 text-sm font-medium text-green-700 dark:text-green-400">
            <Check className="h-4 w-4" aria-hidden /> Sent. Thank you: we&apos;ll look into it.
          </p>
        ) : (
          <>
            <Textarea
              aria-label="What happened?"
              placeholder="The Save button did nothing on a job"
              rows={5}
              maxLength={MAX}
              autoFocus
              value={what}
              onChange={(e) => setWhat(e.target.value)}
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </>
        )}
        <DialogFooter className="flex-row justify-end gap-2">
          {state === "sent" ? (
            <Button onClick={() => close(false)}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button onClick={send} disabled={!what.trim() || state === "sending"} className="gap-1.5">
                {state === "sending" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Send className="h-4 w-4" aria-hidden />
                )}
                Send
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Report a problem, from anywhere (spec 050): the sidebar's foot on a
 * computer, the top bar on a phone, the crash screen. The report carries the
 * page you were on when you pressed it.
 */
export function ReportProblemButton({
  variant,
  className,
}: {
  variant: "sidebar" | "icon" | "button";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const show = () => setOpen(true);
  return (
    <>
      {variant === "icon" ? (
        <button
          type="button"
          aria-label="Report a problem"
          onClick={show}
          className={cn(
            "flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground active:bg-accent",
            className,
          )}
        >
          <MessageSquareWarning className="h-5 w-5" aria-hidden />
        </button>
      ) : variant === "sidebar" ? (
        <button
          type="button"
          onClick={show}
          className={cn(
            "flex min-h-11 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
            className,
          )}
        >
          <MessageSquareWarning className="h-4 w-4 shrink-0" aria-hidden />
          Report a problem
        </button>
      ) : (
        <Button variant="outline" className={cn("gap-2", className)} onClick={show}>
          <MessageSquareWarning className="h-4 w-4" aria-hidden /> Report a problem
        </Button>
      )}
      <ReportProblemDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
