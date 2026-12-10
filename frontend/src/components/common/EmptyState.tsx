import type { LucideIcon } from "lucide-react";

/** What goes on a screen that has nothing to show yet: what belongs here, and
 * one button for the next step. */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon;
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-card border border-dashed border-input bg-card/60 px-6 py-12 text-center">
      <Icon className="h-8 w-8 text-quiet" aria-hidden />
      <p className="text-lg font-semibold">{title}</p>
      {children && <p className="max-w-sm text-base text-muted-foreground">{children}</p>}
      {action}
    </div>
  );
}
