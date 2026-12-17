import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Section, Row, RowList, InstantSwitch } from "@/components/kit";
import { Segmented } from "@/components/bugs/BugForm";
import { api } from "@/lib/api";

type Mode = "off" | "pilot" | "on";
interface EssaySetting {
  mode: Mode;
  pilot_users: string[];
  ai: "off" | "on";
}
interface EssaySwitchView {
  on: boolean;
  ai: "off" | "on";
  setting?: EssaySetting;
}

const KEY = ["admin", "essay-switch"];
const PATH = "/v1/answers/essay/switch";

const MODES: { value: Mode; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "pilot", label: "Pilot" },
  { value: "on", label: "On" },
];

const MODE_SAYS: Record<Mode, string> = {
  off: "Nobody gets AI drafts for essay boxes.",
  pilot: "You (the owner) and the pilot users get AI drafts; everyone else doesn't.",
  on: "Everyone with Smart boost on gets AI drafts for essay boxes.",
};

/**
 * "Write it for me" (spec 086 B): who gets an AI draft for an essay box in
 * Job Catcher, and whether the AI is asked at all. A draft is written from
 * the job picked for the fill and the résumé confirmed for that job, and is
 * only put in the box when the user taps "Use it".
 */
export function EssayDraftsCard() {
  const qc = useQueryClient();
  const { data } = useQuery<EssaySwitchView>({ queryKey: KEY, queryFn: () => api.get<EssaySwitchView>(PATH) });
  const save = useMutation({
    mutationFn: (body: Partial<EssaySetting>) => api.put<{ setting: EssaySetting }>(PATH, body),
    onSuccess: ({ setting }) => qc.setQueryData<EssaySwitchView>(KEY, (v) => (v ? { ...v, setting } : v)),
  });
  const setting = data?.setting;
  if (!setting) return null;
  return (
    <Section label="Essay drafts">
      <div className="space-y-4">
        <div className="space-y-3 rounded-card border bg-card p-4 md:p-6">
          <Segmented
            label="Essay drafts"
            value={setting.mode}
            options={MODES}
            onChange={(mode: Mode) => mode !== setting.mode && !save.isPending && save.mutate({ mode })}
          />
          <p className="text-sm text-muted-foreground">{MODE_SAYS[setting.mode]}</p>
        </div>
        <RowList>
          <Row
            title="Ask the AI"
            detail="Off: the button stays hidden for everyone, and nothing is sent."
            trailing={
              <InstantSwitch
                label="Ask the AI for essay drafts"
                checked={setting.ai === "on"}
                onSave={(on) => save.mutateAsync({ ai: on ? "on" : "off" })}
              />
            }
          />
        </RowList>
      </div>
    </Section>
  );
}
