import { useState } from "react";
import { Loader2 } from "lucide-react";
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

/**
 * Quick cards (spec 047 C): this job's skills your résumé doesn't show yet.
 * Each is answered once (Have it / A little / No) and never asked again, on
 * any job. "Have it" lets the résumé builder add it to one of your skills
 * rows (only there, never as a new line).
 */
export function SkillCards({ skills, className }: { skills: SkillOut[]; className?: string }) {
  const set = useSetSkill();
  // Answered here: hidden at once, before the list comes back without it.
  const [done, setDone] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const shown = skills.filter((s) => !done.has(s.skill));
  if (!shown.length) return null;
  const answer = (s: SkillOut, level: SkillLevel) => {
    setBusy(s.skill);
    set.mutate(
      { skill: s.skill, level },
      {
        onSuccess: () => setDone((d) => new Set(d).add(s.skill)),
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
        {shown.map((s) => (
          <li key={s.skill} className="flex flex-col gap-2 rounded-md bg-muted/40 p-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="flex items-center gap-1.5 text-sm font-medium">
              {s.label}
              {busy === s.skill && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-hidden />}
            </span>
            <div className="grid grid-cols-3 gap-1.5 sm:flex">
              {LEVELS.map((level) => (
                <Button
                  key={level}
                  size="sm"
                  variant={level === "have" ? "default" : "outline"}
                  className="h-8 px-3 pointer-coarse:h-10"
                  disabled={busy !== null}
                  aria-label={`${s.label}: ${LEVEL_LABEL[level]}`}
                  onClick={() => answer(s, level)}
                >
                  {LEVEL_LABEL[level]}
                </Button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {set.isError && <p className="text-xs text-destructive">Couldn't save that. Try again.</p>}
    </section>
  );
}

/** The cards on a job's page: only when there's something to ask. */
export function JobSkillCards({ savedJobId }: { savedJobId: string }) {
  const { data } = useJobSkills(savedJobId);
  if (!data?.ask?.length) return null;
  return <SkillCards skills={data.ask} />;
}
