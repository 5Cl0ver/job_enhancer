/**
 * The Ask bar on a phone (spec 048 B): a button in the top bar (with the
 * count of requests waiting for your OK) that slides up a sheet. Waiting
 * requests on top, then the chips and preview, and the box at the bottom
 * where the thumb is.
 */
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { MessageSquare } from "lucide-react";
import { AskBar } from "@/components/ask/AskBar";
import { ConfirmTray, usePendingCount } from "@/components/ask/ConfirmTray";
import { CountBadge } from "@/components/layout/PhoneNav";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export function PhoneAskTab({
  tabClass,
  pillClass,
  iconOnly = false,
}: {
  tabClass: string;
  pillClass: string;
  /** In the top bar: the icon alone (its name is still read out). */
  iconOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const escape = useRef<(() => boolean) | null>(null);
  const count = usePendingCount();
  const { pathname } = useLocation();
  // Something in the sheet opened a page: get out of its way.
  useEffect(() => setOpen(false), [pathname]);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={count ? `Ask (${count} waiting for your OK)` : "Ask"}
        onClick={() => setOpen(true)}
        className={cn(tabClass, open ? "text-foreground" : "text-muted-foreground")}
      >
        <span className={cn(pillClass, open && "bg-secondary")}>
          <MessageSquare className="h-5 w-5" aria-hidden />
          <CountBadge count={count} className="absolute -top-1 right-0" />
        </span>
        {!iconOnly && <span>Ask</span>}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="gap-3"
          // Esc steps back in the bar first (preview, then text); only then
          // does it close the sheet.
          onEscapeKeyDown={(e) => {
            if (escape.current?.()) e.preventDefault();
          }}
        >
          <DialogTitle>Ask</DialogTitle>
          <DialogDescription className="-mt-2 text-sm text-muted-foreground">
            Tell your job bot what to do. It shows you first.
          </DialogDescription>
          <ConfirmTray quiet />
          <AskBar inline escapeRef={escape} onClose={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}
