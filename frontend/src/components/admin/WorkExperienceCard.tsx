import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Section } from "@/components/kit";
import { Segmented } from "@/components/bugs/BugForm";
import { api } from "@/lib/api";

type WorkMode = "off" | "pilot" | "on";
interface WorkSetting {
  mode: WorkMode;
  pilot_users: string[];
}

const KEY = ["admin", "work-experience"];

const MODES: { value: WorkMode; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "pilot", label: "Pilot" },
  { value: "on", label: "On" },
];

const MODE_SAYS: Record<WorkMode, string> = {
  off: "Job Catcher fills past jobs the way it does today.",
  pilot: "The pilot users get the one-tap résumé choice and answers kept per past job.",
  on: "Everyone gets the one-tap résumé choice and answers kept per past job.",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idsOf = (text: string) => [...new Set(text.split(/[\s,]+/).filter(Boolean))];

/**
 * Work experience (spec 085 part C): who gets Job Catcher's one tap for
 * which job's résumé fills an application, and "Reason for leaving" and the
 * like asked once per past job. Off by default. Every Job Catcher picks a
 * change up on its next bundle check.
 */
export function WorkExperienceCard() {
  const qc = useQueryClient();
  const { data } = useQuery<{ setting: WorkSetting }>({
    queryKey: KEY,
    queryFn: () => api.get<{ setting: WorkSetting }>("/v1/admin/work-experience"),
  });
  const save = useMutation({
    mutationFn: (body: Partial<WorkSetting>) => api.put<{ setting: WorkSetting }>("/v1/admin/work-experience", body),
    onSuccess: (v) => qc.setQueryData(KEY, v),
  });
  const [pilot, setPilot] = useState("");
  const [error, setError] = useState("");
  const savedPilot = data?.setting.pilot_users.join(", ") ?? "";
  useEffect(() => setPilot(savedPilot), [savedPilot]);
  if (!data) return null;

  const { setting } = data;
  const typed = idsOf(pilot);
  const pilotChanged = typed.join(",") !== setting.pilot_users.join(",");
  const pilotValid = typed.length <= 50 && typed.every((id) => UUID.test(id));
  const send = (body: Partial<WorkSetting>) => {
    setError("");
    save.mutate(body, {
      onError: (e) => setError(e instanceof Error && e.message.includes("UNKNOWN_USER") ? "One of these isn't a user." : "Couldn't save. Try again."),
    });
  };

  return (
    <Section label="Work experience">
      <div className="space-y-3 rounded-card border bg-card p-4 md:p-6">
        <Segmented
          label="Work experience mode"
          value={setting.mode}
          options={MODES}
          onChange={(mode) => mode !== setting.mode && !save.isPending && send({ mode })}
        />
        <p className="text-sm text-muted-foreground">{MODE_SAYS[setting.mode]}</p>
        {setting.mode === "pilot" && (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Work experience pilot user ids"
              className="min-w-0 flex-1 basis-64 font-mono text-xs"
              placeholder="User ids, separated by commas"
              value={pilot}
              onChange={(e) => setPilot(e.target.value)}
            />
            <Button size="sm" disabled={!pilotChanged || !pilotValid || save.isPending} onClick={() => send({ pilot_users: typed })}>
              Save
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-problem">
            {error}
          </p>
        )}
      </div>
    </Section>
  );
}
