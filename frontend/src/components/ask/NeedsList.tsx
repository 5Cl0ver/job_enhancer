/**
 * What needs you (spec 048 B), from the `needs_you` action: the application
 * waiting on you, sites that stopped a bot for a check, found jobs to look
 * at, email updates. Each has one tap to go there. Requests waiting for your
 * OK are shown by the ConfirmTray, not here.
 */
import { Link } from "react-router-dom";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useNeedsYou, type NeedsYouItem } from "@/hooks/useAssistant";
import { FIND } from "@/lib/find";

/** Where one item's tap goes, and its words. */
export function needsLink(item: NeedsYouItem): { to: string; label: string } {
  switch (item.kind) {
    case "apply":
      return { to: item.run_id ? `/apply/${item.run_id}` : "/jobs", label: "Continue" };
    case "site_check":
      return { to: FIND.bots, label: "Open Find" };
    case "results":
      return { to: `${FIND.results}?status=new`, label: "Look" };
    case "email":
      return { to: "/email-updates", label: "Open" };
    default:
      return { to: "/", label: "Open" };
  }
}

export function NeedsList({
  onGo,
  quiet = false,
  hide = [],
}: {
  /** Called when a link is tapped (the Ask bar closes). */
  onGo?: () => void;
  /** Nothing at all when nothing needs you (the check-in card). */
  quiet?: boolean;
  /** Kinds already shown elsewhere on the same card (Today's New finds). */
  hide?: readonly string[];
}) {
  const { data, isLoading, isError, refetch } = useNeedsYou();
  if (isLoading) return quiet ? null : <Skeleton className="h-14 w-full" />;
  if (isError) {
    return quiet ? null : (
      <p className="text-sm text-muted-foreground">
        Couldn't check. The server may be waking up.{" "}
        <button type="button" className="font-medium text-primary underline" onClick={() => void refetch()}>
          Try again
        </button>
      </p>
    );
  }
  const items = (data?.items ?? []).filter((i) => i.kind !== "confirm" && !hide.includes(i.kind));
  if (items.length === 0) {
    return quiet ? null : <p className="text-sm text-muted-foreground">Nothing needs you right now.</p>;
  }
  return (
    <ul className="min-w-0 space-y-2" aria-label="Needs you">
      {items.map((item, i) => {
        const link = needsLink(item);
        return (
          // On a narrow phone the button drops under the words instead of
          // pushing past the edge; the words wrap, never cut.
          <li
            key={`${item.kind}-${item.run_id ?? item.site ?? i}`}
            className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card p-3"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 self-start text-amber-500" aria-hidden />
            <div className="min-w-0 flex-1 basis-40">
              <p className="break-words text-sm font-medium">{item.title}</p>
              <p className="break-words text-xs text-muted-foreground">{item.detail}</p>
            </div>
            <Button asChild size="sm" variant="outline" className="ml-auto shrink-0 gap-1 pointer-coarse:h-11">
              <Link to={link.to} onClick={onGo}>
                {link.label} <ChevronRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
