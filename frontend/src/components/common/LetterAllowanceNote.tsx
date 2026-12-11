import { useLetterDrafts } from "@/hooks/useSmartBoost";
import { cn } from "@/lib/utils";

/**
 * What "Write a draft" will give, said before it's pressed (spec 069 B):
 * "2 of 3 AI letters left today" while Smart boost is on, "No AI letters
 * left today: you get a letter to fill in" once they're used, and with
 * Smart boost off "Smart boost is off: you get a letter to fill in".
 * Nothing for the owner (never stopped) or before the answer is in.
 */
export function LetterAllowanceNote({ className, inline }: { className?: string; inline?: boolean }) {
  const d = useLetterDrafts();
  if (!d.ready) return null;
  let words: string | null;
  if (!d.on) words = "Smart boost is off: you get a letter to fill in.";
  else if (d.left === null || d.limit === null) words = null;
  else if (d.left === 0) words = "No AI letters left today: you get a letter to fill in. More tomorrow.";
  else words = `${d.left} of ${d.limit} AI letters left today`;
  if (!words) return null;
  // Inside a line of text (a tile's detail) it's a block-level span.
  const Tag = inline ? "span" : "p";
  return (
    <Tag
      className={cn(
        "text-xs",
        inline && "block",
        d.on && d.left === 0 ? "text-needs" : "text-muted-foreground",
        className,
      )}
      data-testid="letter-allowance"
    >
      {words}
    </Tag>
  );
}
