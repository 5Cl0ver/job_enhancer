/**
 * "Titles you'd be good at" (spec 049 B, FR-006): titles read from the
 * user's résumé — their past titles, other names for that work, and related
 * work at their level — as tap chips, each with why. No AI. With none, one
 * line says why plainly and where to fix it (050 F). With Smart boost on,
 * the AI's extra ideas follow, marked "Suggested by AI" (049 J) — even when
 * the résumé's own ideas are none.
 */
import { Check } from "lucide-react";
import { Link } from "react-router-dom";
import { AiTitleChips } from "@/components/bots/AiTitleChips";
import type { BotSetup } from "@/lib/bots";
import { type ReasonLine, titleReason } from "@/lib/boostWords";
import { cn } from "@/lib/utils";

/** Why there are no ideas, plainly, with where to fix it. */
function Why({ line }: { line: ReasonLine }) {
  return (
    <p className="text-sm text-muted-foreground" data-testid="titles-reason">
      {line.text}{" "}
      <Link to={line.link.to} className="font-medium text-primary underline underline-offset-2">
        {line.link.label}
      </Link>
    </p>
  );
}

export function TitleIdeas({
  setup,
  chosen,
  onToggle,
  trackId,
  heading = true,
}: {
  setup: BotSetup | undefined;
  chosen: string[];
  onToggle: (title: string) => void;
  /** The résumé type the ideas are for (the AI reads its résumé). */
  trackId?: string | null;
  /** Show the "Titles you'd be good at" heading (a card may have its own). */
  heading?: boolean;
}) {
  if (!setup) return null;
  const on = new Set(chosen.map((t) => t.toLowerCase()));
  const none = titleReason(setup.reason, !!setup.resume);
  const titles = setup.titles ?? [];
  const hasTitles = titles.length > 0;
  // No résumé: nothing to read (the AI neither), just where to add one.
  if (!setup.resume && none) return <Why line={none} />;
  return (
    <section aria-label={heading ? "Titles you'd be good at" : undefined} className="space-y-2">
      {heading && (
        <div>
          <h2 className="text-sm font-medium">Titles you&rsquo;d be good at</h2>
          {hasTitles && setup.resume && (
            <p className="text-xs text-muted-foreground">
              From {setup.resume.master ? "your master résumé" : "your résumé"} ({setup.resume.filename}). Tap to add.
            </p>
          )}
        </div>
      )}
      {!hasTitles && none && <Why line={none} />}
      {hasTitles && (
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
      )}
      <AiTitleChips
        trackId={trackId}
        shown={titles.map((s) => s.title)}
        chosen={chosen}
        onToggle={onToggle}
        sayWhy
      />
    </section>
  );
}
