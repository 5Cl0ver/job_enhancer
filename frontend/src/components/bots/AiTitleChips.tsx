/**
 * "Suggested by AI" title chips (spec 049 J): Smart boost's extra titles,
 * after the résumé's own ideas, never repeating one. Tap to add. Nothing at
 * all with Smart boost off, while loading, or when the AI has none.
 */
import { Check, Sparkles } from "lucide-react";
import { newTitles, useBoostTitles } from "@/hooks/useBoost";
import { aiTitleReason } from "@/lib/boostWords";
import { cn } from "@/lib/utils";

export function AiTitleChips({
  trackId,
  shown,
  chosen,
  onToggle,
  sayWhy = false,
}: {
  trackId?: string | null;
  /** Titles already on screen (the rule ideas): never repeated. */
  shown: string[];
  chosen: string[];
  onToggle: (title: string) => void;
  /** With none, say why when it's worth saying (050 F): nothing read from
   * the résumé, or nothing beyond the titles shown. A failure stays quiet. */
  sayWhy?: boolean;
}) {
  const { data } = useBoostTitles(trackId);
  const titles = data?.available ? newTitles(data.titles, shown) : [];
  if (!titles.length) {
    const why = sayWhy ? aiTitleReason(data?.reason) : null;
    return why ? (
      <p className="flex items-center gap-1 text-xs text-muted-foreground" data-testid="ai-titles-reason">
        <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden /> {why}
      </p>
    ) : null;
  }
  const on = new Set(chosen.map((t) => t.toLowerCase()));
  return (
    <div className="space-y-1.5" aria-label="Suggested by AI">
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        <Sparkles className="h-3.5 w-3.5" aria-hidden /> Suggested by AI. Check they fit you.
      </p>
      <ul className="flex flex-wrap gap-2">
        {titles.map((s) => {
          const picked = on.has(s.title.toLowerCase());
          return (
            <li key={s.title} className="max-w-full">
              <button
                type="button"
                aria-pressed={picked}
                onClick={() => onToggle(s.title)}
                className={cn(
                  "flex max-w-full items-start gap-1.5 rounded-xl border border-dashed px-3 py-1.5 text-left text-sm pointer-coarse:min-h-11",
                  picked ? "border-primary bg-primary/10" : "hover:bg-accent",
                )}
              >
                {picked && <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />}
                <span className="min-w-0">
                  <span className="block font-medium">{s.title}</span>
                  {s.why && <span className="block text-xs text-muted-foreground">{s.why}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
