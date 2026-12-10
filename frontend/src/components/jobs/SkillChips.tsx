/**
 * "Do you have these?" on a job's page (spec 061, US3): the job's named
 * skills as chips. The ones on your résumé are ticked; the ones it doesn't
 * show are asked once, by tapping the chip: Have it, A little or No (spec
 * 047 C: answered once, never asked again, on any job; "Have it" lets the
 * résumé builder add it). An answered chip stays in its place, marked.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, Loader2 } from "lucide-react";
import { keepPlaces } from "@/components/jobs/SkillCards";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMatch } from "@/hooks/useMatch";
import { LEVEL_LABEL, type SkillLevel, type SkillOut, useJobSkills, useSetSkill } from "@/hooks/useSkillInventory";
import { cn } from "@/lib/utils";

const LEVELS: SkillLevel[] = ["have", "some", "no"];
const CHIP = "inline-flex h-11 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium md:h-9";

export function SkillChips({ jobId, savedJobId }: { jobId: string; savedJobId?: string | null }) {
  const { data: match } = useMatch(jobId);
  const { data: skills } = useJobSkills(savedJobId ?? null);
  const set = useSetSkill();
  const [asked, setAsked] = useState<SkillOut[]>([]);
  const [answers, setAnswers] = useState<Record<string, SkillLevel>>({});
  const [busy, setBusy] = useState<string | null>(null);
  // New skills join at the end; answered ones keep their place.
  const all = keepPlaces(asked, skills?.ask ?? []);
  if (all !== asked) setAsked(all);

  const matched = match?.has_resume && match.has_description ? match.matched : [];
  const askedKeys = new Set(all.map((s) => s.label.toLowerCase()));
  // Named by the posting, not on the résumé, and not asked here: answered before.
  const rest = (match?.missing ?? []).filter((k) => !askedKeys.has(k.toLowerCase()));
  if (!match) return null;
  if (!match.has_description) return null;
  if (!match.has_resume) {
    return (
      <section aria-label="Skills this job asks for" className="flex flex-col gap-2 rounded-card border bg-card p-5 md:p-6">
        <h2 className="text-lg font-semibold">Do you have these?</h2>
        <p className="text-base text-muted-foreground">
          <Link to="/me/resumes" className="font-medium text-foreground underline-offset-4 hover:underline">
            Add your Main résumé
          </Link>{" "}
          to see which skills this job names that you have.
        </p>
      </section>
    );
  }
  if (matched.length + all.length + rest.length === 0) return null;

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
    <section aria-label="Skills this job asks for" className="flex flex-col gap-4 rounded-card border bg-card p-5 md:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-lg font-semibold">Do you have these?</h2>
        <span className="text-sm text-quiet">Asked once, used on every résumé</span>
      </div>
      <ul className="flex flex-wrap gap-2">
        {matched.map((k) => (
          <li key={`m-${k}`} className={cn(CHIP, "bg-done-soft text-done")}>
            <Check className="h-4 w-4" aria-hidden />
            {k}
            <span className="sr-only">, on your résumé</span>
          </li>
        ))}
        {all.map((s) => {
          const done = answers[s.skill];
          if (done)
            return (
              <li
                key={`a-${s.skill}`}
                data-answered="true"
                className={cn(CHIP, done === "have" ? "bg-done-soft text-done" : "bg-secondary text-muted-foreground")}
              >
                {done === "have" && <Check className="h-4 w-4" aria-hidden />}
                {s.label} · {LEVEL_LABEL[done]}
              </li>
            );
          return (
            <li key={`a-${s.skill}`}>
              <DropdownMenu>
                <DropdownMenuTrigger
                  disabled={busy !== null}
                  aria-label={`${s.label}: do you have it?`}
                  className={cn(
                    CHIP,
                    "border bg-card text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                  )}
                >
                  {s.label}
                  {busy === s.skill ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : (
                    <span aria-hidden className="text-quiet">
                      ?
                    </span>
                  )}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {LEVELS.map((level) => (
                    <DropdownMenuItem key={level} onSelect={() => answer(s, level)}>
                      {LEVEL_LABEL[level]}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          );
        })}
        {rest.map((k) => (
          <li key={`r-${k}`} className={cn(CHIP, "bg-secondary text-muted-foreground")} title="Not on your résumé">
            {k}
          </li>
        ))}
      </ul>
      {all.some((s) => !answers[s.skill]) && (
        <p className="text-sm text-muted-foreground">Tap one to say Have it, A little or No.</p>
      )}
      {set.isError && <p className="text-sm text-problem">Couldn&apos;t save that. Try again.</p>}
    </section>
  );
}
