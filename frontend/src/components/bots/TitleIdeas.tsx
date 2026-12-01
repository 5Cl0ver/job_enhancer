/**
 * "Titles you'd be good at" (spec 049 B, FR-006): titles read from the
 * user's résumé — their past titles, other names for that work, and related
 * work at their level — as tap chips, each with why. No AI. With no résumé,
 * one line says where to add it. With Smart boost on, the AI's extra ideas
 * follow, marked "Suggested by AI" (049 J).
 */
import { Check } from "lucide-react";
import { Link } from "react-router-dom";
import { AiTitleChips } from "@/components/bots/AiTitleChips";
import type { BotSetup } from "@/lib/bots";
import { cn } from "@/lib/utils";

export function TitleIdeas({
  setup,
  chosen,
  onToggle,
  trackId,
}: {
  setup: BotSetup | undefined;
  chosen: string[];
  onToggle: (title: string) => void;
  /** The résumé type the ideas are for (the AI reads its résumé). */
  trackId?: string | null;
}) {
  if (!setup) return null;
  const on = new Set(chosen.map((t) => t.toLowerCase()));
  if (!setup.resume || !setup.titles.length) {
    return (
      <p className="text-sm text-muted-foreground">
        {setup.resume ? "No title ideas from your résumé yet. " : "Add your résumé and you'll get title ideas here. "}
        <Link to="/me/resumes" className="font-medium text-primary underline underline-offset-2">
          {setup.resume ? "Check your résumé" : "Add résumé"}
        </Link>
      </p>
    );
  }
  return (
    <section aria-label="Titles you'd be good at" className="space-y-2">
      <div>
        <h2 className="text-sm font-medium">Titles you&rsquo;d be good at</h2>
        <p className="text-xs text-muted-foreground">
          From {setup.resume.master ? "your master résumé" : "your résumé"} ({setup.resume.filename}). Tap to add.
        </p>
      </div>
      <ul className="flex flex-wrap gap-2">
        {setup.titles.map((s) => {
          const picked = on.has(s.title.toLowerCase());
          return (
            <li key={s.title} className="max-w-full">
              <button
                type="button"
                aria-pressed={picked}
                onClick={() => onToggle(s.title)}
                className={cn(
                  "flex max-w-full items-start gap-1.5 rounded-xl border px-3 py-1.5 text-left text-sm pointer-coarse:min-h-11",
                  picked ? "border-primary bg-primary/10" : "hover:bg-accent",
                )}
              >
                {picked && <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />}
                <span className="min-w-0">
                  <span className="block font-medium">{s.title}</span>
                  <span className="block text-xs text-muted-foreground">{s.why}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <AiTitleChips
        trackId={trackId}
        shown={setup.titles.map((s) => s.title)}
        chosen={chosen}
        onToggle={onToggle}
      />
    </section>
  );
}
