import { useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  LEVEL_LABEL,
  type SkillLevel,
  type SkillOut,
  useJobSkills,
  useSetSkill,
} from "@/hooks/useSkillInventory";
import { cn } from "@/lib/utils";

const LEVELS: SkillLevel[] = ["have", "some", "no"];

/** The cards to show: every skill asked so far, in the order first asked.
 * One answered here stays in its place (marked) even after the server's list
 * drops it, so nothing moves under the pointer. */
export function keepPlaces(shown: SkillOut[], next: SkillOut[]): SkillOut[] {
  const known = new Set(shown.map((s) => s.skill));
  const added = next.filter((s) => !known.has(s.skill));
  return added.length ? [...shown, ...added] : shown;
}

/**
 * Quick cards (spec 047 C): this job's skills your résumé doesn't show yet.
 * Each is answered once (Have it / A little / No) and never asked again, on
 * any job. "Have it" lets the résumé builder add it to one of your skills
 * rows (only there, never as a new line). No answer is picked for you: every
 * button starts the same. An answered card keeps its place, marked.
 */
export function SkillCards({ skills, className }: { skills: SkillOut[]; className?: string }) {
  const set = useSetSkill();
  const [cards, setCards] = useState<SkillOut[]>(skills);
  const [answers, setAnswers] = useState<Record<string, SkillLevel>>({});
  const [busy, setBusy] = useState<string | null>(null);
  // New skills from the server join at the end; answered ones stay put.
  const all = keepPlaces(cards, skills);
  if (all !== cards) setCards(all);
  if (!all.length) return null;
  const answer = (s: SkillOut, level: SkillLevel) => {
    setBusy(s.skill);
    set.mutate(
      { skill: s.skill, level },
      {
        onSuccess: () => setAnswers((a) => ({ ...a, [s.skill]: level })),
        onSettled: () => setBusy(null),
      },
    );
  };
  return (
    <section className={cn("space-y-2 rounded-lg border border-dashed p-3", className)} aria-label="Skills this job asks for">
      <div>
        <p className="text-sm font-medium">Do you have these?</p>
        <p className="text-xs text-muted-foreground">
          This job asks for them and your résumé doesn't show them. Asked once. “Have it” adds the skill to your
          skills list on this job's résumé.
        </p>
      </div>
      <ul className="space-y-1.5">
        {all.map((s) => {
          const done = answers[s.skill];
          return (
            <li
              key={s.skill}
              data-answered={done ? "true" : undefined}
              className="flex min-h-11 flex-col gap-2 rounded-md bg-muted/40 p-2 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="flex min-w-0 items-center gap-1.5 break-words text-sm font-medium">
                {s.label}
                {busy === s.skill && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-hidden />}
              </span>
              {done ? (
                // Same height as the buttons, so the cards below don't move.
                <p className="flex h-8 items-center gap-1.5 text-sm text-muted-foreground pointer-coarse:h-10" role="status">
                  <Check className="h-4 w-4 text-green-600" aria-hidden />
                  {LEVEL_LABEL[done]}
                </p>
              ) : (
                <div className="grid grid-cols-3 gap-1.5 sm:flex">
                  {LEVELS.map((level) => (
                    <Button
                      key={level}
                      size="sm"
                      variant="outline"
                      className="h-8 px-3 pointer-coarse:h-10"
                      disabled={busy !== null}
                      aria-label={`${s.label}: ${LEVEL_LABEL[level]}`}
                      onClick={() => answer(s, level)}
                    >
                      {LEVEL_LABEL[level]}
                    </Button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {set.isError && <p className="text-xs text-destructive">Couldn't save that. Try again.</p>}
    </section>
  );
}

/** The cards on a job's page: only when there's something to ask. */
export function JobSkillCards({ savedJobId }: { savedJobId: string }) {
  const { data } = useJobSkills(savedJobId);
  // Once shown, it stays (answered cards marked) instead of vanishing.
  const [asked, setAsked] = useState(false);
  if (!asked && data?.ask?.length) setAsked(true);
  if (!asked) return null;
  return <SkillCards skills={data?.ask ?? []} />;
}
