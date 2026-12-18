import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Section, Row, RowList, InstantSwitch } from "@/components/kit";
import { Segmented } from "@/components/bugs/BugForm";
import { api } from "@/lib/api";

type Mode = "off" | "pilot" | "on";
interface FillMapSetting {
  mode: Mode;
  pilot_users: string[];
  ai: "off" | "on";
}
interface FillMapState {
  on: boolean;
  ai: boolean;
  setting?: FillMapSetting;
}
export interface SharedMap {
  id: string;
  scope: string;
  label: string;
  key: string;
  widget: string;
  agree: number;
  promoted: boolean;
  promotable: boolean;
  expired: boolean;
}

const SWITCH = ["fill-map", "switch"];
const SHARED = ["fill-map", "shared"];
const MODES: { value: Mode; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "pilot", label: "Pilot" },
  { value: "on", label: "On" },
];
const MODE_SAYS: Record<Mode, string> = {
  off: "No page maps. A box someone already confirmed still fills for them.",
  pilot: "Only you (the owner) and the pilot users; everyone else is off.",
  on: "Everyone with Smart boost on.",
};

/** "city", "LinkedIn link": a key as people say it. */
export function keySays(key: string): string {
  const named: Record<string, string> = {
    linkedin_url: "LinkedIn link",
    github_url: "GitHub link",
    portfolio_url: "portfolio link",
    address_line1: "street address",
    postal_code: "ZIP or postal code",
    resume_file: "résumé upload",
    cover_letter_file: "cover letter upload",
  };
  return named[key] || key.replace(/_/g, " ");
}

/** One shared map's line: "3 people read this as city". */
export function mapSays(m: SharedMap): string {
  const who = `${m.agree} ${m.agree === 1 ? "person" : "people"}`;
  return `${who} read this as ${keySays(m.key)}${m.scope === "a site" ? "" : ` on ${m.scope}`}`;
}

/**
 * AI page mapping (spec 087 PR 6): the switch, and the shared maps people
 * agree on. On a site Job Catcher has never seen, the AI reads the page's
 * labels (never a value) and says what each box asks; that is always a
 * card. A map 3 or more people agree on is offered to others as a card;
 * only the owner's switch here makes it fill (and only for a profile answer
 * a site rule may fill).
 */
export function FillMapsCard() {
  const qc = useQueryClient();
  const { data } = useQuery<FillMapState>({
    queryKey: SWITCH,
    queryFn: () => api.get<FillMapState>("/v1/fill-map/switch"),
  });
  const { data: shared } = useQuery<{ maps: SharedMap[] }>({
    queryKey: SHARED,
    queryFn: () => api.get<{ maps: SharedMap[] }>("/v1/fill-map/shared"),
    enabled: !!data?.setting,
  });
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: (body: Partial<FillMapSetting>) => api.put<{ setting: FillMapSetting }>("/v1/fill-map/switch", body),
    onSuccess: ({ setting }) => qc.setQueryData<FillMapState>(SWITCH, (v) => (v ? { ...v, setting } : v)),
  });
  const promote = async (id: string, promoted: boolean) => {
    await api.put(`/v1/fill-map/shared/${id}`, { promoted });
    qc.setQueryData<{ maps: SharedMap[] }>(SHARED, (v) => (v ? { maps: v.maps.map((m) => (m.id === id ? { ...m, promoted } : m)) } : v));
  };
  const setting = data?.setting;
  if (!setting) return null;
  const maps = (shared?.maps || []).filter((m) => !m.expired);
  return (
    <Section label="Page maps">
      <div className="space-y-4">
        <div className="space-y-3 rounded-card border bg-card p-4 md:p-6">
          <Segmented
            label="Page maps"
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
            title="Reading new sites with the AI"
            detail="The AI sees the page's labels and choices, never an answer, a file name or an email. What it reads is only ever a card."
            trailing={
              <InstantSwitch
                label="Reading new sites with the AI"
                checked={setting.ai === "on"}
                onSave={async (on: boolean) => {
                  await save.mutateAsync({ ai: on ? "on" : "off" });
                }}
              />
            }
          />
          {maps.map((m) => (
            <Row
              key={m.id}
              title={m.label || "(no label)"}
              detail={m.promotable ? mapSays(m) : `${mapSays(m)}. Only ever a card.`}
              trailing={
                m.promotable ? (
                  <InstantSwitch
                    label={`Fill "${m.label}" for everyone`}
                    checked={m.promoted}
                    onSave={async (on: boolean) => {
                      await promote(m.id, on);
                    }}
                  />
                ) : undefined
              }
            />
          ))}
          {!maps.length && <Row title="No shared maps yet" detail="A map shows here once two people's maps agree; at three it's offered to others as a card." />}
        </RowList>
      </div>
    </Section>
  );
}
