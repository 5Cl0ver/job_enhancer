/**
 * A file that goes with a job (spec 061 kit): the résumé or the cover letter,
 * with a little page picture, what it is, how well it fits, and its buttons.
 * An empty tile is dashed and says what to do.
 */
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";

export function Tile({
  kind,
  name,
  detail,
  tone = "default",
  empty = false,
  actions,
  className,
}: {
  /** "Résumé" or "Cover letter". */
  kind: string;
  name: React.ReactNode;
  detail?: React.ReactNode;
  /** "done" colours the detail line green (a good fit). */
  tone?: "default" | "done";
  empty?: boolean;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-4 rounded-card border bg-card p-5",
        empty && "border-dashed border-input",
        className,
      )}
    >
      <div className="flex items-start gap-3.5">
        {empty ? (
          <span className="flex h-16 w-13 shrink-0 items-center justify-center rounded-md border border-dashed border-input text-quiet">
            <Plus className="h-5 w-5" aria-hidden />
          </span>
        ) : (
          <span
            aria-hidden
            className="flex h-16 w-13 shrink-0 flex-col gap-1 rounded-md border bg-background px-2 py-2.5"
          >
            <span className="h-1 w-[70%] rounded-sm bg-foreground" />
            <span className="h-[3px] rounded-sm bg-input" />
            <span className="h-[3px] rounded-sm bg-input" />
            <span className="h-[3px] w-4/5 rounded-sm bg-input" />
            <span className="h-[3px] rounded-sm bg-input" />
          </span>
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[13px] text-quiet">{kind}</span>
          <span className="truncate text-[17px] font-semibold">{name}</span>
          {detail && (
            <span className={cn("text-sm", tone === "done" ? "font-medium text-done" : "text-muted-foreground")}>
              {detail}
            </span>
          )}
        </div>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
