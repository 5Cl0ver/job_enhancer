import { Link, useNavigate } from "react-router-dom";
import { Check, ChevronRight, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  useOnboarding,
  useUpdateOnboarding,
  type ChecklistKey,
  type Onboarding,
} from "@/hooks/useOnboarding";
import { FIND } from "@/lib/find";
import { cn } from "@/lib/utils";

const ITEMS: Record<ChecklistKey, { label: string; to: string }> = {
  resume: { label: "Add your résumé", to: "/welcome?step=1" },
  profile: { label: "Check your profile", to: "/me/profile#profile" },
  first_bot: { label: "Make your first bot", to: "/bots/new" },
  job_catcher: { label: "Get Job Catcher", to: "/me/job-catcher" },
  first_job: { label: "Save your first job", to: FIND.boards },
  email: { label: "Inbox: connect your email", to: "/me/email" },
  claude: { label: "Claude", to: "/me/boost#connect" },
};

/** An item's name as the list shows it ("Check your profile"). */
export function checklistLabel(key: ChecklistKey): string {
  return ITEMS[key]?.label ?? key;
}

/** Whether Getting started still has something to show. */
export function gettingStartedOpen(data: Onboarding | undefined): data is Onboarding {
  return !!data && !data.checklist_hidden && data.required_done < data.required_total;
}

/**
 * Getting started (spec 019 part B; inside Today since spec 049): what's done
 * and what's next, "Make your first bot" among them. Ticks come from what the
 * person really has, so they tick themselves. Hidden with "I'm all set" (on
 * every device) or once everything required is done; Settings brings it back.
 */
export function GettingStarted({ listOnly = false }: { listOnly?: boolean } = {}) {
  const { data } = useOnboarding();
  const update = useUpdateOnboarding();
  const navigate = useNavigate();
  if (!gettingStartedOpen(data)) return null;

  const next = data.items.find((i) => i.required && !i.done)?.key;
  const pct = Math.round((data.required_done / data.required_total) * 100);

  return (
    <div data-testid="getting-started" className="space-y-2">
      {/* Today's strip already says how far along it is (spec 061). */}
      {!listOnly && (
      <>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">Getting started</h3>
          <p className="text-xs text-muted-foreground">
            {data.required_done} of {data.required_total} done
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="pointer-coarse:size-11"
              aria-label="Getting started options"
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => update.mutate({ checklist_hidden: true })}>
              I'm all set
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => navigate("/welcome")}>
              Open the welcome again
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label="Getting started progress"
        aria-valuemin={0}
        aria-valuemax={data.required_total}
        aria-valuenow={data.required_done}
      >
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
      </div>
      </>
      )}
      <ul className="flex flex-col">
        {data.items.map((item) => {
          const info = ITEMS[item.key];
          if (!info) return null;
          const isNext = item.key === next;
          return (
            <li key={item.key}>
              <Link
                to={info.to}
                aria-label={`${info.label}${item.done ? ", done" : ""}${item.required ? "" : ", optional"}`}
                className={cn(
                  "flex min-h-11 items-center gap-3 rounded-md px-2 text-sm transition-colors hover:bg-accent",
                  isNext && "bg-primary/10 font-medium",
                )}
              >
                <span
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                    item.done && "border-done bg-done text-background",
                  )}
                  aria-hidden
                >
                  {item.done && <Check className="h-3 w-3" />}
                </span>
                <span className={cn("flex-1", item.done && "text-muted-foreground line-through")}>
                  {info.label}
                </span>
                {!item.required && <span className="text-xs text-muted-foreground">Optional</span>}
                {!item.done && <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />}
              </Link>
            </li>
          );
        })}
      </ul>
      {listOnly && (
        <div className="flex flex-wrap gap-2 pt-1">
          <Button variant="ghost" size="sm" onClick={() => update.mutate({ checklist_hidden: true })}>
            I'm all set
          </Button>
          <Button variant="ghost" size="sm" onClick={() => navigate("/welcome")}>
            Open the welcome again
          </Button>
        </div>
      )}
    </div>
  );
}
