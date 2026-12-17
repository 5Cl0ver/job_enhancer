import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Section } from "@/components/kit";
import { Segmented } from "@/components/bugs/BugForm";
import { api } from "@/lib/api";

type ReviewMode = "off" | "pilot" | "on";
interface ReviewSetting {
  mode: ReviewMode;
  pilot_users: string[];
  ai: "on" | "off";
}

const KEY = ["admin", "review-sources"];

const MODES: { value: ReviewMode; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "pilot", label: "Pilot" },
  { value: "on", label: "On" },
];

const MODE_SAYS: Record<ReviewMode, string> = {
  off: "No one gets Review this application.",
  pilot: "You (the owner) and the pilot users get Review this application.",
  on: "Everyone gets Review this application.",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idsOf = (text: string) => [...new Set(text.split(/[\s,]+/).filter(Boolean))];

/**
 * Review with sources (spec 086 part C): who gets Job Catcher's "Review this
 * application", every box of every page and where its answer came from,
 * before the user presses Submit. With no setting saved: the owner only
 * (pilot). The list stays in the user's browser; nothing goes to an AI. Every
 * Job Catcher picks a change up within 30 minutes.
 */
export function ReviewSourcesCard() {
  const qc = useQueryClient();
  const { data } = useQuery<{ setting: ReviewSetting }>({
    queryKey: KEY,
    queryFn: () => api.get<{ setting: ReviewSetting }>("/v1/review/switch"),
  });
  const save = useMutation({
    mutationFn: (body: Partial<ReviewSetting>) => api.put<{ setting: ReviewSetting }>("/v1/review/switch", body),
    onSuccess: (v) => qc.setQueryData(KEY, v),
  });
  const [pilot, setPilot] = useState("");
  const [error, setError] = useState("");
  const savedPilot = data?.setting.pilot_users.join(", ") ?? "";
  useEffect(() => setPilot(savedPilot), [savedPilot]);
  if (!data?.setting) return null;

  const { setting } = data;
  const typed = idsOf(pilot);
  const pilotChanged = typed.join(",") !== setting.pilot_users.join(",");
  const pilotValid = typed.length <= 50 && typed.every((id) => UUID.test(id));
  const send = (body: Partial<ReviewSetting>) => {
    setError("");
    save.mutate(body, {
      onError: (e) => setError(e instanceof Error && e.message.includes("UNKNOWN_USER") ? "One of these isn't a user." : "Couldn't save. Try again."),
    });
  };

  return (
    <Section label="Review this application">
      <div className="space-y-3 rounded-card border bg-card p-4 md:p-6">
        <Segmented
          label="Review this application mode"
          value={setting.mode}
          options={MODES}
          onChange={(mode) => mode !== setting.mode && !save.isPending && send({ mode })}
        />
        <p className="text-sm text-muted-foreground">{MODE_SAYS[setting.mode]}</p>
        {setting.mode === "pilot" && (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Review this application pilot user ids"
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
