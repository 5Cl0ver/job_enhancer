/**
 * A résumé type's level words (spec 046 E, US7): words that make a title
 * too senior for this type ("Lead" for help desk), and words that never
 * count as a level ("Staff" in "Staff Nurse"). Saved on the type, so every
 * bot using it follows them.
 */
import { useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUpdateTrack } from "@/hooks/useScout";
import type { Track } from "@/lib/scout";

type Key = "too_senior" | "fine";
const LISTS: { key: Key; title: string; hint: string }[] = [
  { key: "too_senior", title: "Too senior", hint: "A title with one of these is left out" },
  { key: "fine", title: "Fine", hint: "Never counts as a level (e.g. Staff in Staff Nurse)" },
];

export function LevelWords({ track }: { track: Track }) {
  const update = useUpdateTrack();
  const words = {
    too_senior: track.level_words?.too_senior ?? [],
    fine: track.level_words?.fine ?? [],
  };
  const [typed, setTyped] = useState<Record<Key, string>>({ too_senior: "", fine: "" });

  const save = (next: Record<Key, string[]>) =>
    update.mutate(
      { id: track.id, level_words: next },
      { onError: (e) => toast.error(errorText(e, "Couldn't save the words")) },
    );

  const add = (key: Key) => {
    const word = typed[key].trim();
    if (!word) return;
    const other: Key = key === "fine" ? "too_senior" : "fine";
    const lower = word.toLowerCase();
    save({
      ...words,
      [key]: [...words[key].filter((w) => w.toLowerCase() !== lower), word],
      [other]: words[other].filter((w) => w.toLowerCase() !== lower),
    });
    setTyped((t) => ({ ...t, [key]: "" }));
  };

  return (
    <section aria-label={`Level words for ${track.name}`} className="space-y-3 rounded-lg border p-3">
      <h3 className="text-sm font-semibold">Level words for {track.name}</h3>
      {LISTS.map(({ key, title, hint }) => (
        <div key={key} className="space-y-1.5">
          <p className="text-sm font-medium">
            {title} <span className="font-normal text-muted-foreground">— {hint}</span>
          </p>
          <ul className="flex flex-wrap gap-1.5" aria-label={title}>
            {words[key].length === 0 && <li className="text-xs text-muted-foreground">None yet</li>}
            {words[key].map((w) => (
              <li key={w} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-sm">
                {w}
                <button
                  type="button"
                  aria-label={`Remove ${w}`}
                  onClick={() => save({ ...words, [key]: words[key].filter((x) => x !== w) })}
                  className="rounded-full hover:bg-background"
                >
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          {/* No <form>: this also sits inside the résumé type's own form. */}
          <div className="flex gap-2">
            <Input
              aria-label={`Add a ${title.toLowerCase()} word`}
              value={typed[key]}
              maxLength={40}
              placeholder="Add a word"
              onChange={(e) => setTyped((t) => ({ ...t, [key]: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  add(key);
                }
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={update.isPending}
              onClick={() => add(key)}
            >
              Add
            </Button>
          </div>
        </div>
      ))}
    </section>
  );
}
