import { TrendingUp, TrendingDown, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

interface StatCardProps {
  label: string;
  value: number | string;
  icon: LucideIcon;
  trend?: "up" | "down" | "neutral";
  suffix?: string;
  className?: string;
}

const TREND_ICONS = {
  up: TrendingUp,
  down: TrendingDown,
  neutral: Minus,
};

// Meaning colours (spec 061), the same in light and dark.
const TREND_COLORS = {
  up: "text-done",
  down: "text-problem",
  neutral: "text-muted-foreground",
};

/** One number in a small card (spec 061 look): a label, the number, an
 * optional trend. Two to a row on a phone, four on a computer. */
export function StatCard({ label, value, icon: Icon, trend, suffix, className }: StatCardProps) {
  const TrendIcon = trend ? TREND_ICONS[trend] : null;

  return (
    <div className={cn("flex flex-col gap-1 rounded-card border bg-card p-4 md:p-5", className)}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-quiet" aria-hidden />
      </div>
      <p className="font-display text-4xl leading-tight">
        {value}
        {suffix && <span className="ml-0.5 font-sans text-lg text-muted-foreground">{suffix}</span>}
      </p>
      {TrendIcon && (
        <div className={cn("flex items-center gap-1 text-xs font-medium", TREND_COLORS[trend!])}>
          <TrendIcon className="h-3.5 w-3.5" aria-hidden />
          <span className="capitalize">{trend}</span>
        </div>
      )}
    </div>
  );
}
