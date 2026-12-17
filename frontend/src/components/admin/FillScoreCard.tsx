import { TriangleAlert } from "lucide-react";
import { Section, Row, RowList, InstantSwitch, StatusChip } from "@/components/kit";
import { useFillKnowHow, useFillScore, useSaveFillKnowHow } from "@/hooks/useAdmin";
import type { FillScoreDay, FillScoreSystem, KnowHowRow } from "@/types/api";

const pct = (r: number | null) => (r === null ? "nothing filled" : `${Math.round(r * 100)}% filled right`);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "2.4 boxes touched per application · 12 applications · 91% filled right · 1.0 kept for you". */
export function scoreSays(s: Pick<FillScoreSystem, "touched_mean" | "applications" | "verified_rate" | "kept_for_you_mean">): string {
  return [
    `${s.touched_mean.toFixed(1)} boxes touched per application`,
    plural(s.applications, "application", "applications"),
    pct(s.verified_rate),
    `${s.kept_for_you_mean.toFixed(1)} kept for you`,
  ].join(" · ");
}

const WHY: Record<KnowHowRow["why"], string> = {
  "": "Shared",
  blocked: "Blocked by you",
  too_few: "Waiting for 3 people",
  set_holds: "Most boxes hold without typing",
};

/** "Shared · typed 9 of 10 held boxes · 4 people". */
export function knowHowSays(h: KnowHowRow): string {
  return `${WHY[h.why]} · typed ${h.typed} of ${h.held} held ${h.held === 1 ? "box" : "boxes"} · ${plural(h.people, "person", "people")}`;
}

/**
 * Boxes touched per day as a small line, zero at the bottom (the aim): one
 * series, so no legend; each point says its day and number on hover, and
 * the row's words carry the same numbers for anyone who can't see it.
 */
function Spark({ series, label }: { series: FillScoreDay[]; label: string }) {
  const W = 120;
  const H = 32;
  const P = 4;
  if (series.length < 2) return null;
  const top = Math.max(1, ...series.map((d) => d.touched_mean));
  const x = (i: number) => P + (i * (W - 2 * P)) / (series.length - 1);
  const y = (v: number) => H - P - (v / top) * (H - 2 * P);
  const points = series.map((d, i) => `${x(i)},${y(d.touched_mean)}`).join(" ");
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="shrink-0">
      <line x1={P} x2={W - P} y1={H - P} y2={H - P} stroke="var(--divider)" strokeWidth={1} />
      <polyline points={points} fill="none" stroke="var(--primary)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {series.map((d, i) => (
        <circle key={d.day} cx={x(i)} cy={y(d.touched_mean)} r={6} fill="transparent">
          <title>{`${d.day}: ${d.touched_mean.toFixed(1)} boxes touched per application (${plural(d.applications, "application", "applications")})`}</title>
        </circle>
      ))}
    </svg>
  );
}

/**
 * Learning (spec 085-D): how many boxes the user still had to touch per
 * application, per hiring system and day, aiming at zero; a system whose
 * fill rate dropped today (085 B fill reports); and shared know-how: the
 * switch (off by default) that lets the next person's fill type first where
 * typing is what holds. Counts only, never who or which site.
 */
export function FillScoreCard() {
  const { data: score } = useFillScore(30);
  const { data: knowHow } = useFillKnowHow();
  const save = useSaveFillKnowHow();
  if (!score) return null;

  const block = (h: KnowHowRow, allow: boolean) => {
    if (!knowHow) return Promise.resolve();
    const blocked = new Set(knowHow.blocked);
    if (allow) blocked.delete(h.key);
    else blocked.add(h.key);
    return save.mutateAsync({ enabled: knowHow.enabled, blocked: [...blocked].sort() });
  };

  return (
    <Section label="Boxes touched per application">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Last {score.days} days. A box counts when Job Catcher left it, the page didn't keep it, or the user
          changed it. Questions the "never" rules keep for the user are counted apart. An application is its saved
          job, else one browser on one site on one day; each step counts once, and steps where Fill never ran
          aren't counted.
        </p>
        {score.systems.length === 0 ? (
          <p className="text-sm text-muted-foreground">No fills in the last {score.days} days.</p>
        ) : (
          <RowList>
            {score.systems.map((s) => (
              <Row
                key={s.system}
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    {s.system}
                    {s.drop && (
                      <StatusChip tone="problem">
                        <TriangleAlert className="size-3.5" aria-hidden />
                        Fill rate dropped today: {Math.round(s.drop.today * 100)}% (was {Math.round(s.drop.before * 100)}%)
                      </StatusChip>
                    )}
                  </span>
                }
                detail={scoreSays(s)}
                trailing={<Spark series={s.series} label={`${s.system}: boxes touched per application, by day`} />}
              />
            ))}
          </RowList>
        )}
        {knowHow && (
          <>
            <RowList>
              <Row
                title="Share know-how"
                detail={`Where at least ${knowHow.min_people} people's boxes of one kind held only when typed (${Math.round(knowHow.min_share * 100)}% or more, last ${knowHow.days} days), everyone's Job Catcher types those first. Never a value or a site, only the system and the kind of box.`}
                trailing={
                  <InstantSwitch
                    label="Share know-how"
                    checked={knowHow.enabled}
                    onSave={(on) => save.mutateAsync({ enabled: on })}
                  />
                }
              />
            </RowList>
            {knowHow.hints.length > 0 && (
              <RowList>
                {knowHow.hints.map((h) => (
                  <Row
                    key={h.key}
                    title={`${h.system} · ${h.widget}${h.driver ? ` (${h.driver})` : ""} → type first`}
                    detail={knowHowSays(h)}
                    trailing={
                      <InstantSwitch
                        label={`Allow the hint ${h.key}`}
                        checked={h.why !== "blocked"}
                        disabled={!knowHow.enabled}
                        onSave={(on) => block(h, on)}
                      />
                    }
                  />
                ))}
              </RowList>
            )}
          </>
        )}
      </div>
    </Section>
  );
}
