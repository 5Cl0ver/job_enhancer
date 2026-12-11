import { Section, Row, RowList, InstantSwitch } from "@/components/kit";
import { useFillRules, useSaveFillRules } from "@/hooks/useAdmin";
import type { FillRuleRow, MeaningVoteRow } from "@/types/api";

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

const WHY: Record<string, string> = {
  too_few: "Waiting for 3 people",
  disputed: "People read it two ways",
  changed_too_often: "Changed too often",
  blocked: "Blocked by you",
};

/** "Served · 4 yes, 0 changed" or "Waiting for 3 people · 2 yes, 0 changed". */
export function voteSays(v: MeaningVoteRow): string {
  return `${v.promoted ? "Served" : WHY[v.why] || "Not served"} · ${v.yes} yes, ${v.no} changed`;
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
  const setVote = (vote: MeaningVoteRow, on: boolean) => {
    const blocked = new Set(data.blocked_votes);
    if (on) blocked.delete(vote.key);
    else blocked.add(vote.key);
    return save.mutateAsync({ enabled: data.enabled, disabled_ids: data.disabled_ids, blocked_votes: [...blocked].sort() });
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
        {data.votes.length > 0 && (
          <>
            <p className="text-sm text-muted-foreground">
              Shared meaning votes: which profile answer people's own answers showed a question asks for.
              Only a fingerprint of the question is kept, never its words or anyone's answer.
            </p>
            <RowList>
              {data.votes.map((v) => (
                <Row
                  key={`${v.key}|${v.kind}`}
                  title={`${v.system} · ${v.kind} → ${v.meaning}`}
                  detail={
                    <>
                      <span className="font-mono text-xs">{v.label_sha.slice(0, 12)}</span> · {voteSays(v)}
                    </>
                  }
                  trailing={
                    <InstantSwitch
                      label={`Allow the vote ${v.label_sha.slice(0, 12)} → ${v.meaning}`}
                      checked={v.why !== "blocked"}
                      disabled={!data.enabled}
                      onSave={(on) => setVote(v, on)}
                    />
                  }
                />
              ))}
            </RowList>
          </>
        )}
      </div>
    </Section>
  );
}
