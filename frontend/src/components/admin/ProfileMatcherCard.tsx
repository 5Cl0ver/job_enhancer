import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Section, Row, RowList, InstantSwitch, StatusChip } from "@/components/kit";
import { Segmented } from "@/components/bugs/BugForm";
import { useProfileMatcher, useResetMatcherBreaker, useSaveProfileMatcher } from "@/hooks/useAdmin";
import type { MatcherMode, ShadowSystem } from "@/types/api";

const MODES: { value: MatcherMode; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "shadow", label: "Shadow" },
  { value: "pilot", label: "Pilot" },
  { value: "on", label: "On" },
];

const MODE_SAYS: Record<MatcherMode, string> = {
  off: "Everyone fills the way Job Catcher does today.",
  shadow: "Everyone fills today's way; the new matcher only compares and reports.",
  pilot: "The pilot users fill with the new matcher; everyone else runs shadow.",
  on: "Everyone with a career profile fills with the new matcher.",
};

const BREAKER_WHY: Record<string, string> = {
  auth: "the key was refused",
  rate: "too many calls",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "4 pages · 30 boxes · 90% agree", or "… · nothing compared" (never a made-up rate). */
export function agreeSays(s: Pick<ShadowSystem, "pages" | "boxes" | "agree_rate">): string {
  const rate = s.agree_rate === null ? "nothing compared" : `${Math.round(s.agree_rate * 100)}% agree`;
  return `${plural(s.pages, "page", "pages")} · ${plural(s.boxes, "box", "boxes")} · ${rate}`;
}

/** The ids typed, one each, in order. */
const idsOf = (text: string) => [...new Set(text.split(/[\s,]+/).filter(Boolean))];

/** The server's refusal in plain words (contracts/api.md section 6). */
function refusal(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  if (m.includes("NO_AI_KEY")) return "No AI key is set on the server.";
  if (m.includes("UNKNOWN_USER")) return "One of these isn't a user.";
  return GENERIC;
}

const GENERIC = "Couldn't save. Try again.";

/**
 * The answer matcher (spec 084, FR-022): which way Job Catcher matches a
 * page's questions to the career profile (off, shadow, a pilot, or on), the
 * AI fallback's switch and breaker, today's AI calls, and what shadow mode
 * saw per hiring system. Counts and cleaned wordings only, never who or a
 * value. Every Job Catcher picks a change up on its next bundle check.
 */
export function ProfileMatcherCard() {
  const { data } = useProfileMatcher();
  const save = useSaveProfileMatcher();
  const reset = useResetMatcherBreaker();
  const [pilot, setPilot] = useState("");
  const [modeError, setModeError] = useState("");
  const [confirmOn, setConfirmOn] = useState(false);
  const [aiError, setAiError] = useState("");
  const [pilotError, setPilotError] = useState("");
  const savedPilot = data?.setting.pilot_users.join(", ") ?? "";
  useEffect(() => setPilot(savedPilot), [savedPilot]);
  if (!data) return null;

  const { setting, breaker, shadow } = data;
  const typed = idsOf(pilot);
  const pilotChanged = typed.join(",") !== setting.pilot_users.join(",");
  const pilotValid = typed.length <= 50 && typed.every((id) => UUID.test(id));

  const sendMode = (mode: MatcherMode) => {
    setConfirmOn(false);
    setModeError("");
    save.mutate({ mode }, { onError: (e) => setModeError(refusal(e)) });
  };
  // "On" switches every user with a career profile at once: asked first.
  const setMode = (mode: MatcherMode) => {
    if (mode === setting.mode || save.isPending) return;
    if (mode === "on") return setConfirmOn(true);
    sendMode(mode);
  };
  const setAi = async (on: boolean) => {
    setAiError("");
    try {
      await save.mutateAsync({ ai: on ? "on" : "off" });
    } catch (e) {
      // The switch says "Couldn't save" itself; only a reason is worth a line.
      if (refusal(e) !== GENERIC) setAiError(refusal(e));
      throw e;
    }
  };
  const savePilot = () => {
    setPilotError("");
    save.mutate({ pilot_users: typed }, { onError: (e) => setPilotError(refusal(e)) });
  };

  const calls = plural(data.ai_today.calls, "AI call", "AI calls");
  const reports = shadow && shadow.totals.pages > 0 ? shadow : null;

  return (
    <Section label="Answer matcher">
      <div className="space-y-4">
        <div className="space-y-3 rounded-card border bg-card p-4 md:p-6">
          <Segmented label="Matcher mode" value={setting.mode} options={MODES} onChange={setMode} />
          <p className="text-sm text-muted-foreground">
            {MODE_SAYS[setting.mode]} Rules {data.data_version}.
          </p>
          {confirmOn && (
            <div role="alert" className="flex flex-wrap items-center gap-2 rounded-card border p-3 text-sm">
              <p className="min-w-0 flex-1 basis-56">
                Switch everyone with a career profile to the new matcher? Pilot tries it on chosen people first.
              </p>
              <Button size="sm" disabled={save.isPending} onClick={() => sendMode("on")}>
                Switch everyone on
              </Button>
              <Button size="sm" variant="outline" onClick={() => setConfirmOn(false)}>
                Cancel
              </Button>
            </div>
          )}
          {modeError && (
            <p role="alert" className="text-sm text-problem">
              {modeError}
            </p>
          )}
          {setting.mode === "pilot" && (
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Pilot user ids"
                className="min-w-0 flex-1 basis-64 font-mono text-xs"
                placeholder="User ids, separated by commas"
                value={pilot}
                onChange={(e) => setPilot(e.target.value)}
              />
              <Button
                size="sm"
                aria-label="Save pilot users"
                disabled={!pilotChanged || !pilotValid || save.isPending}
                onClick={savePilot}
              >
                Save
              </Button>
              {pilotError && (
                <p role="alert" className="w-full text-sm text-problem">
                  {pilotError}
                </p>
              )}
            </div>
          )}
        </div>

        <RowList>
          <Row
            title="Matching help from the AI"
            detail={
              aiError ||
              `Only for questions the rules can't place; it sees the wording and choices, never an answer. ${calls} today.`
            }
            trailing={
              <InstantSwitch label="Matching help from the AI" checked={setting.ai === "on"} onSave={setAi} />
            }
          />
          {breaker && (
            <Row
              title={`AI paused: ${BREAKER_WHY[breaker.why] ?? breaker.why}`}
              detail={`Until ${new Date(breaker.until).toLocaleString()}. Questions go to today's way meanwhile.`}
              trailing={
                <>
                  <StatusChip tone="problem">Paused</StatusChip>
                  <Button size="sm" variant="outline" disabled={reset.isPending} onClick={() => reset.mutate()}>
                    Reset
                  </Button>
                </>
              }
            />
          )}
        </RowList>

        {reports ? (
          <>
            <p className="text-sm text-muted-foreground">
              Shadow, last {reports.days} days: {agreeSays(reports.totals)}. The wordings the two ways
              read differently, cleaned; never who or an answer.
            </p>
            <RowList>
              {reports.systems.map((s) => (
                <Row
                  key={s.system}
                  title={s.system}
                  detail={
                    <>
                      <span>{agreeSays(s)}</span>
                      {s.disagreements.map((d) => (
                        <span key={`${d.cleaned}|${d.legacy}|${d.field_key}`} className="block font-mono text-xs">
                          "{d.cleaned}" · today: {d.legacy ?? "nothing"} → {d.field_key ?? "nothing"} · {d.count}×
                        </span>
                      ))}
                    </>
                  }
                />
              ))}
            </RowList>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            No shadow reports in the last {shadow?.days ?? 7} days.
          </p>
        )}
      </div>
    </Section>
  );
}
