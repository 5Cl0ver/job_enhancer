import { useState } from "react";
import { Check, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AnsweredSkill } from "@/hooks/useResumeBuilder";
import { LEVEL_LABEL, type SkillLevel, useSetSkill } from "@/hooks/useSkillInventory";
import { cn } from "@/lib/utils";

const LEVELS: SkillLevel[] = ["have", "some", "no"];

/** What to do when you have skills to add and your résumé has no skills
 * line to add them to (050 C): said plainly, where it can't be missed. */
export function NoSkillsLine() {
  return (
    <p
      role="status"
      className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
    >
      Your résumé has no skills line, so the skills you said you have can't be added. Add a line like “Skills:
      Excel, Customer service” to your master résumé, upload it again in Me → Résumés, then build this one again.
    </p>
  );
}

/**
 * Skills this job asks for that you already answered "A little" or "No"
 * (spec 050 C). They aren't asked again, so they show here with your answer:
 * add an "A little" one to this résumé anyway, or change your answer (kept
 * for every job). A "No" is never added.
 */
export function AnsweredSkills({
  skills,
  busy,
  onAdd,
}: {
  skills: AnsweredSkill[];
  busy: boolean;
  onAdd: (skill: string, add: boolean) => void;
}) {
  const set = useSetSkill();
  const [changing, setChanging] = useState<string | null>(null);
  if (!skills.length) return null;
  const answer = (skill: string, level: SkillLevel) =>
    set.mutate({ skill, level }, { onSuccess: () => setChanging(null) });

  return (
    <section className="mb-4 space-y-1.5" aria-label="Skills you answered">
      <h3 className="text-sm font-semibold">Skills you answered</h3>
      <p className="text-xs text-muted-foreground">
        This job asks for them. Only skills you have are added, unless you add an “A little” one here.
      </p>
      <ul className="space-y-1.5">
        {skills.map((s) => (
          <li key={s.skill} className="space-y-2 rounded-md bg-muted/40 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 break-words text-sm">
                <span className="font-medium">{s.label}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · You said {s.level === "some" ? "a little" : "no"}
                  {s.added && ", added to this résumé"}
                </span>
              </p>
              <div className="flex flex-wrap gap-1.5">
                {s.level === "some" && (
                  <Button
                    size="sm"
                    variant={s.added ? "secondary" : "outline"}
                    className="pointer-coarse:h-11"
                    disabled={busy}
                    aria-pressed={s.added}
                    onClick={() => onAdd(s.skill, !s.added)}
                  >
                    {s.added ? <Check aria-hidden /> : <Plus aria-hidden />}
                    {s.added ? "Added" : "Add anyway"}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  className="pointer-coarse:h-11"
                  aria-expanded={changing === s.skill}
                  onClick={() => setChanging(changing === s.skill ? null : s.skill)}
                >
                  Change answer
                </Button>
              </div>
            </div>
            {changing === s.skill && (
              <div className="grid grid-cols-3 gap-1.5 sm:flex" role="group" aria-label={`Your answer for ${s.label}`}>
                {LEVELS.map((level) => (
                  <Button
                    key={level}
                    size="sm"
                    variant="outline"
                    className={cn("pointer-coarse:h-11", level === s.level && "border-primary/50 bg-primary/10")}
                    disabled={set.isPending}
                    aria-pressed={level === s.level}
                    onClick={() => answer(s.skill, level)}
                  >
                    {set.isPending && set.variables?.level === level && (
                      <Loader2 className="animate-spin" aria-hidden />
                    )}
                    {LEVEL_LABEL[level]}
                  </Button>
                ))}
              </div>
            )}
            {changing === s.skill && set.isError && (
              <p className="text-xs text-destructive" role="alert">
                Couldn't save your answer. Try again.
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
