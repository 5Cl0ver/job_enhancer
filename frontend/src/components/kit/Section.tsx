/**
 * One part of a page (spec 061 kit): a small grey caps label, an optional
 * action on the right (a "See all" link), then its content.
 */
import { cn } from "@/lib/utils";

export function Section({
  label,
  action,
  id,
  className,
  children,
}: {
  label: React.ReactNode;
  action?: React.ReactNode;
  id?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <section id={id} className={cn("flex scroll-mt-16 flex-col gap-3.5", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[13px] font-semibold uppercase tracking-[0.04em] text-quiet">{label}</h2>
        {action && <div className="shrink-0 text-sm font-medium">{action}</div>}
      </div>
      {children}
    </section>
  );
}
