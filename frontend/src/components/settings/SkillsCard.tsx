import { useState, type FormEvent } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  LEVEL_LABEL,
  type SkillLevel,
  useRemoveSkill,
  useSetSkill,
  useSkillInventory,
} from "@/hooks/useSkillInventory";

const LEVELS: SkillLevel[] = ["have", "some", "no"];
const SELECT =
  "h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-sm pointer-coarse:h-11 pointer-coarse:text-base";

/**
 * Settings › Skills I have (spec 047 C): your answers to "Do you have
 * these?", one per skill. Change one, remove it (it's asked again), or add
 * one yourself. Only "Have it" skills are ever added to a built résumé.
 */
export function SkillsCard() {
  const { data, isError } = useSkillInventory();
  const set = useSetSkill();
  const remove = useRemoveSkill();
  const [skill, setSkill] = useState("");
  const [level, setLevel] = useState<SkillLevel>("have");
  const skills = data ?? [];

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!skill.trim()) return;
    set.mutate({ skill: skill.trim(), level }, { onSuccess: () => setSkill("") });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Skills I have</CardTitle>
        <CardDescription>
          When a job asks for a skill your résumé doesn't show, you're asked once. “Have it” skills are added to a
          résumé when a job asks for it: in its skills list, never as new lines.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {data === undefined && !isError ? null : skills.length ? (
          <ul className="divide-y" aria-label="Skills I have">
            {skills.map((s) => (
              <li key={s.skill} className="flex items-center justify-between gap-2 py-1.5">
                <span className="min-w-0 break-words text-sm">{s.label}</span>
                <div className="flex shrink-0 items-center gap-1">
                  <select
                    aria-label={`Do you have ${s.label}?`}
                    className={SELECT}
                    value={s.level}
                    disabled={set.isPending}
                    onChange={(e) => set.mutate({ skill: s.skill, level: e.target.value as SkillLevel })}
                  >
                    {LEVELS.map((l) => (
                      <option key={l} value={l}>
                        {LEVEL_LABEL[l]}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 pointer-coarse:h-11 pointer-coarse:w-11"
                    aria-label={`Remove ${s.label}`}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(s.skill)}
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {isError ? "Couldn't load your skills. Try again later." : "None yet."}
          </p>
        )}

        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={add}>
          <Input
            aria-label="Add a skill"
            placeholder="Add a skill, like Kubernetes"
            value={skill}
            maxLength={40}
            className="pointer-coarse:h-11"
            onChange={(e) => setSkill(e.target.value)}
          />
          <div className="flex gap-2">
            <select
              aria-label="Do you have it?"
              className={SELECT}
              value={level}
              onChange={(e) => setLevel(e.target.value as SkillLevel)}
            >
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {LEVEL_LABEL[l]}
                </option>
              ))}
            </select>
            <Button type="submit" className="gap-1.5 pointer-coarse:h-11" disabled={!skill.trim() || set.isPending}>
              {set.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
              Add
            </Button>
          </div>
        </form>
        <p className="text-xs text-muted-foreground">
          Any skill you add is kept. It's only used when a job's posting names it, so a skill the app doesn't know yet
          may never be added.
        </p>
        {(set.isError || remove.isError) && (
          <p className="text-sm text-destructive">
            {((set.error ?? remove.error) as Error)?.message || "Couldn't save that. Try again."}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
