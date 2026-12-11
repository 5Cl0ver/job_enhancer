/**
 * The top of every page (spec 049, page layout rule): the title (the nav
 * label) with its ⓘ, one line saying what the page is for, and the page's one
 * primary action on the right. On a phone the title is already in the top
 * bar, so only the line shows here.
 */
import { useLocation } from "react-router-dom";
import { InfoBubble } from "@/components/common/InfoBubble";
import type { HelpKey } from "@/lib/help";

export function PageHeader({
  title,
  purpose,
  help,
  action,
}: {
  title: string;
  purpose: React.ReactNode;
  help?: HelpKey;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0 space-y-1">
        {/* The serif title (spec 061) comes from the global h1 rule. */}
        <h1 className="flex items-center gap-2 max-md:sr-only">
          {title} {help && <InfoBubble topic={help} />}
        </h1>
        <p className="text-base text-muted-foreground md:text-lg">{purpose}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/** One of a page's (at most three) sections. */
export function PageSection({
  id,
  title,
  children,
}: {
  id?: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-label={title} className="scroll-mt-16 space-y-3">
      <h2 className="text-[13px] font-semibold uppercase tracking-[0.04em] text-quiet">{title}</h2>
      {children}
    </section>
  );
}

/** Everything past a page's three sections, folded (spec 049). A link to it
 * (`#id`) opens it. `title` names it when it's one thing ("Connect Claude
 * or another AI"), not "More". */
export function MoreSection({
  id,
  title = "More",
  children,
}: {
  id?: string;
  title?: string;
  children: React.ReactNode;
}) {
  const { hash } = useLocation();
  return (
    <details id={id} open={!!id && hash === `#${id}` ? true : undefined} className="group scroll-mt-16 rounded-card border bg-card">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        {title}
        <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-90">
          ›
        </span>
      </summary>
      <div className="space-y-3 border-t border-divider p-4">{children}</div>
    </details>
  );
}
