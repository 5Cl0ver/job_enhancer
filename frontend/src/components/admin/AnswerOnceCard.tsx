import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Section, Row, RowList, InstantSwitch } from "@/components/kit";
import { Segmented } from "@/components/bugs/BugForm";
import { api } from "@/lib/api";

type Mode = "off" | "pilot" | "on";
interface AnswerOnceSetting {
  mode: Mode;
  pilot_users: string[];
  ai: "off" | "on";
}
interface AnswerOnceState {
  on: boolean;
  ai: boolean;
  setting?: AnswerOnceSetting;
}

const KEY = ["answers", "answer-once", "switch"];
const MODES: { value: Mode; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "pilot", label: "Pilot" },
  { value: "on", label: "On" },
];
const MODE_SAYS: Record<Mode, string> = {
  off: "Nobody's past answers are reused by meaning.",
  pilot: "Only you (the owner) and the pilot users; everyone else is off.",
  on: "Everyone with a career profile.",
};

/**
 * Answer once (spec 086 A): the switch. A question the user answered on one
 * site fills (or is offered) on another, however it's worded. The AI sees
 * the user's past question wordings only, never an answer; with its switch
 * off, only close wordings are offered as cards.
 */
export function AnswerOnceCard() {
  const qc = useQueryClient();
  const { data } = useQuery<AnswerOnceState>({
    queryKey: KEY,
    queryFn: () => api.get<AnswerOnceState>("/v1/answers/answer-once/switch"),
  });
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: (body: Partial<AnswerOnceSetting>) =>
      api.put<{ setting: AnswerOnceSetting }>("/v1/answers/answer-once/switch", body),
    onSuccess: ({ setting }) => qc.setQueryData<AnswerOnceState>(KEY, (v) => (v ? { ...v, setting } : v)),
  });
  const setting = data?.setting;
  if (!setting) return null;
  return (
    <Section label="Answer once">
      <div className="space-y-4">
        <div className="space-y-3 rounded-card border bg-card p-4 md:p-6">
          <Segmented
            label="Answer once"
            value={setting.mode}
            options={MODES}
            onChange={(mode: Mode) => {
              if (mode === setting.mode || save.isPending) return;
              setError("");
              save.mutate({ mode }, { onError: () => setError("Couldn't save. Try again.") });
            }}
          />
          <p className="text-sm text-muted-foreground">{MODE_SAYS[setting.mode]}</p>
          {error && (
            <p role="alert" className="text-sm text-problem">
              {error}
            </p>
          )}
        </div>
        <RowList>
          <Row
            title="Matching by meaning with the AI"
            detail="The AI sees the new question and the user's past question wordings (no names, no companies), never an answer. Off: only close wordings are offered, as cards."
            trailing={
              <InstantSwitch
                label="Matching by meaning with the AI"
                checked={setting.ai === "on"}
                onSave={async (on: boolean) => {
                  await save.mutateAsync({ ai: on ? "on" : "off" });
                }}
              />
            }
          />
        </RowList>
      </div>
    </Section>
  );
}
