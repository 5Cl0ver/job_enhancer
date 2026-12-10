/**
 * The app's mark and name (spec 061): an ink square with a lime spot. The
 * sidebar has it; so do the pages outside the app (sign-in, Connect), so
 * they look like the same app.
 */
import { cn } from "@/lib/utils";

export function BrandMark({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink dark:ring-1 dark:ring-border">
        <span className="h-2.5 w-2.5 rounded-[3px] bg-new" />
      </span>
      <span className="text-base font-bold tracking-tight">Job Enhancer</span>
    </div>
  );
}

/** A page outside the app (sign-in, Connect): the mark above one card. */
export function OutsideFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-background px-4 py-8">
      <BrandMark />
      {children}
    </div>
  );
}

/** The serif title of a card on a page outside the app. */
export const OUTSIDE_TITLE = "text-center font-display text-3xl font-normal leading-tight tracking-tight";
