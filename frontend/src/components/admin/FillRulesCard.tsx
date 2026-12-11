import { Section, Row, RowList, InstantSwitch } from "@/components/kit";
import { useFillRules, useSaveFillRules } from "@/hooks/useAdmin";
import type { FillRuleRow } from "@/types/api";

/** "3 filled right · 1 changed by the user", or "Not used yet". */
export function statsSay(stats: Record<string, number>): string {
  const n = (k: string) => stats[k] || 0;
  const filled = Object.values(stats).reduce((a, b) => a + b, 0);
  if (!filled) return "Not used yet";
  const parts = [`${n("verified")} filled right`];
  if (n("did_not_stick") + n("invalid")) parts.push(`${n("did_not_stick") + n("invalid")} didn't take`);
  if (n("changed_by_user")) parts.push(`${n("changed_by_user")} changed by the user`);
  return parts.join(" · ");
}

/**
 * Job Catcher's shared rule map (072 D1): which box on which applicant system
 * asks for which profile answer. Rules are added by pull request only (checked
 * against saved real pages); here you can turn the whole map, or one rule,
 * off. Every Job Catcher picks a change up within a few minutes.
 */
export function FillRulesCard() {
  const { data } = useFillRules();
  const save = useSaveFillRules();
  if (!data) return null;

  const setRule = (rule: FillRuleRow, on: boolean) => {
    const off = new Set(data.disabled_ids);
    if (on) off.delete(rule.id);
    else off.add(rule.id);
    return save.mutateAsync({ enabled: data.enabled, disabled_ids: [...off].sort() });
  };

  return (
    <Section label="Job Catcher rules">
      <div className="space-y-4">
        <RowList>
          <Row
            title="Use shared rules"
            detail={`Version ${data.version}${data.shipped_enabled ? "" : " · turned off in rules.json"}. Off: no browser fills from a rule.`}
            trailing={
              <InstantSwitch
                label="Use shared rules"
                checked={data.enabled}
                onSave={(on) => save.mutateAsync({ enabled: on, disabled_ids: data.disabled_ids })}
              />
            }
          />
        </RowList>
        {data.rules.length > 0 && (
          <RowList>
            {data.rules.map((r) => (
              <Row
                key={r.id}
                title={r.label}
                detail={`${r.system} · ${r.kind} → ${r.meaning}${r.override ? " (wins over Job Catcher's own reading)" : ""} · ${statsSay(r.stats)}`}
                trailing={
                  <InstantSwitch
                    label={`Use the rule "${r.label}"`}
                    checked={!r.disabled}
                    disabled={!data.enabled}
                    onSave={(on) => setRule(r, on)}
                  />
                }
              />
            ))}
          </RowList>
        )}
      </div>
    </Section>
  );
}
