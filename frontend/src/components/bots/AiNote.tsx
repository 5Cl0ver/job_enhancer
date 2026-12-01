import { Sparkles } from "lucide-react";

/**
 * Smart boost's second look (spec 049 J): the AI's short note on a result,
 * labelled as the AI's. The score beside it stays the app's own.
 */
export function AiNote({ note }: { note?: string | null }) {
  if (!note) return null;
  return (
    <p className="flex items-start gap-1.5 text-xs" data-testid="ai-note">
      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span>
        <span className="font-medium">AI says: </span>
        {note}
      </span>
    </p>
  );
}
