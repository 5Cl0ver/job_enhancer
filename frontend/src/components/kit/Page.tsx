/**
 * The frame of every page (spec 061 kit): a serif title, one line saying what
 * the page is for, and at most one action (the screen's one ink button).
 * Two widths only: "read" for forms and text, "wide" for lists and boards.
 */
import { cn } from "@/lib/utils";

export type PageWidth = "read" | "wide";

export const PAGE_WIDTH: Record<PageWidth, string> = {
  read: "max-w-3xl",
  wide: "max-w-6xl",
};

export function Page({
  title,
  subtitle,
  eyebrow,
  action,
  width = "wide",
  barTitle = false,
  className,
  children,
}: {
  title: React.ReactNode;
  /** The phone's top bar already shows this title, so the page doesn't say
   * it twice there (spec 061 G). The rule: on a phone a page's name lives in
   * the top bar; the page's own title shows only when it says more (a
   * greeting, a job, a bot's name). */
  barTitle?: boolean;
  subtitle?: React.ReactNode;
  /** A small line above the title (a date, a way back). */
  eyebrow?: React.ReactNode;
  action?: React.ReactNode;
  width?: PageWidth;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn("mx-auto flex w-full flex-col gap-8 md:gap-10", PAGE_WIDTH[width], className)}>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          {eyebrow && <p className="text-sm font-medium text-quiet">{eyebrow}</p>}
          <h1 className={cn("break-words", barTitle && "max-md:hidden")}>{title}</h1>
          {subtitle && <p className="text-base text-muted-foreground md:text-lg">{subtitle}</p>}
        </div>
        {action && <div className="flex shrink-0 flex-wrap gap-2.5">{action}</div>}
      </header>
      {children}
    </div>
  );
}
