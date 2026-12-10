import { useEffect, useMemo, useState } from "react";
import { Check, ListChecks, Loader2, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCustomAnswers, useDeleteCustomAnswer, useSaveCustomAnswer } from "@/hooks/useCustomAnswers";
import {
  SENSITIVE_KINDS,
  useApplicationProfile,
  useUpdateApplicationProfile,
  type SensitiveAnswer,
  type SensitiveKind,
} from "@/hooks/useApplicationProfile";
import { useSavePart } from "@/components/kit";

const nativeSelect =
  "h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm shadow-sm pointer-coarse:h-11 pointer-coarse:text-base focus:outline-none focus:ring-1 focus:ring-ring";

// Screening questions almost every big employer asks (spec 044). Kept as
// answers by meaning ("@background_check"), so every site's wording finds them.
const SCREENING: { key: string; question: string; label: string; choices?: string[]; placeholder?: string }[] = [
  { key: "@background_check", question: "Willing to take a background check?", label: "Background check", choices: ["Yes", "No"] },
  { key: "@drug_test", question: "Willing to take a drug test?", label: "Drug test", choices: ["Yes", "No"] },
  { key: "@license", question: "Do you have a valid driver's license?", label: "Driver's license", choices: ["Yes", "No"] },
  { key: "@years_experience", question: "Years of experience", label: "Years of experience", placeholder: "3" },
  {
    key: "@education_level",
    question: "Highest level of education",
    label: "Highest education",
    choices: ["High school diploma", "Associate's degree", "Bachelor's degree", "Master's degree", "Doctorate"],
  },
];

const SENSITIVE: Record<SensitiveKind, { label: string; hint: string }> = {
  gender: { label: "Gender", hint: "Male, Female, Non-binary" },
  hispanic: { label: "Hispanic or Latino", hint: "Yes, No" },
  race: { label: "Race", hint: "Asian, White, Two or more races" },
  veteran: { label: "Veteran status", hint: "I am not a protected veteran" },
  disability: { label: "Disability", hint: "No, I don't have a disability" },
  sms_consent: { label: "Text messages from employers", hint: "Yes, No" },
};
const DECLINE = "Decline to answer";
const SLOTS = 3;

/**
 * More answers (spec 044): standing answers to screening questions, and the
 * Sensitive answers — demographics and text-message consent — that stay
 * "only you answer this" until you turn one on. Each has your choices in
 * order: Job Catcher picks the first one the site offers, and never
 * "decline" unless you put it in your list.
 */
export function MoreAnswersCard() {
  return (
    <div className="flex flex-col gap-3 md:gap-6">
      <ScreeningCard />
      <SensitiveCard />
    </div>
  );
}

function ScreeningCard() {
  const { data, isLoading } = useCustomAnswers();
  const answers = useMemo(() => data ?? [], [data]);
  const saveOne = useSaveCustomAnswer();
  const removeOne = useDeleteCustomAnswer();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const savedDraft = () =>
    Object.fromEntries(SCREENING.map((s) => [s.key, answers.find((a) => a.question_key === s.key)?.answer ?? ""]));
  useEffect(() => {
    setDraft(Object.fromEntries(SCREENING.map((s) => [s.key, answers.find((a) => a.question_key === s.key)?.answer ?? ""])));
  }, [answers]);
  // On Me › My answers: the page's one Save bar saves it (spec 061 FR-012).
  const scoped = useSavePart({
    dirty:
      !isLoading &&
      SCREENING.some((s) => (draft[s.key] ?? "").trim() !== (answers.find((a) => a.question_key === s.key)?.answer ?? "")),
    discard: () => setDraft(savedDraft()),
    save: () => save(),
  });

  async function save() {
    setBusy(true);
    try {
      for (const s of SCREENING) {
        const now = (draft[s.key] ?? "").trim();
        const before = answers.find((a) => a.question_key === s.key)?.answer ?? "";
        if (now === before) continue;
        if (now) await saveOne.mutateAsync({ question_key: s.key, question_text: s.question, answer: now });
        else await removeOne.mutateAsync(s.key);
      }
      setSaved(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5 text-base">
          <ListChecks className="h-4 w-4" aria-hidden />
          Screening answers
        </CardTitle>
        <CardDescription>Answered once, used on every site that asks, however it's worded.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {SCREENING.map((s) => (
              <div key={s.key} className="space-y-1.5">
                <Label htmlFor={`sa-${s.key}`}>{s.label}</Label>
                {s.choices ? (
                  <select
                    id={`sa-${s.key}`}
                    className={nativeSelect}
                    value={draft[s.key] ?? ""}
                    onChange={(e) => {
                      setSaved(false);
                      setDraft((d) => ({ ...d, [s.key]: e.target.value }));
                    }}
                  >
                    <option value="">Ask me</option>
                    {s.choices.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                    {draft[s.key] && !s.choices.includes(draft[s.key]) && <option>{draft[s.key]}</option>}
                  </select>
                ) : (
                  <Input
                    id={`sa-${s.key}`}
                    inputMode="numeric"
                    placeholder={s.placeholder}
                    value={draft[s.key] ?? ""}
                    onChange={(e) => {
                      setSaved(false);
                      setDraft((d) => ({ ...d, [s.key]: e.target.value }));
                    }}
                  />
                )}
              </div>
            ))}
          </div>
        )}
        {!scoped && (
          <Button onClick={save} disabled={busy || isLoading} className="gap-2">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : saved ? <Check className="h-4 w-4" /> : null}
            {busy ? "Saving…" : saved ? "Saved" : "Save answers"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function SensitiveCard() {
  const { data, isLoading } = useApplicationProfile();
  const update = useUpdateApplicationProfile();
  const [draft, setDraft] = useState<Partial<Record<SensitiveKind, SensitiveAnswer>>>({});
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (data) setDraft(data.sensitive_answers ?? {});
  }, [data]);

  const get = (k: SensitiveKind): SensitiveAnswer => draft[k] ?? { on: false, choices: [] };
  const put = (k: SensitiveKind, patch: Partial<SensitiveAnswer>) => {
    setSaved(false);
    setDraft((d) => ({ ...d, [k]: { ...get(k), ...patch } }));
  };
  const setChoice = (k: SensitiveKind, i: number, v: string) => {
    const choices = [...get(k).choices];
    while (choices.length <= i) choices.push("");
    choices[i] = v;
    put(k, { choices });
  };

  const cleaned = (d: Partial<Record<SensitiveKind, SensitiveAnswer>>) =>
    Object.fromEntries(
      SENSITIVE_KINDS.map((k) => [k, { on: !!d[k]?.on, choices: (d[k]?.choices ?? []).map((c) => c.trim()).filter(Boolean) }]),
    );
  function save() {
    const clean = Object.fromEntries(
      Object.entries(draft).map(([k, v]) => [k, { on: !!v?.on, choices: (v?.choices ?? []).map((c) => c.trim()).filter(Boolean) }]),
    );
    update.mutate({ sensitive_answers: clean }, { onSuccess: () => setSaved(true) });
  }
  // On Me › My answers: the page's one Save bar saves it (spec 061 FR-012).
  const scoped = useSavePart({
    dirty: !!data && JSON.stringify(cleaned(draft)) !== JSON.stringify(cleaned(data.sensitive_answers ?? {})),
    discard: () => data && setDraft(data.sensitive_answers ?? {}),
    save: () => {
      const clean = Object.fromEntries(
        Object.entries(draft).map(([k, v]) => [k, { on: !!v?.on, choices: (v?.choices ?? []).map((c) => c.trim()).filter(Boolean) }]),
      );
      return update.mutateAsync({ sensitive_answers: clean });
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5 text-base">
          <ShieldCheck className="h-4 w-4" aria-hidden />
          Sensitive answers
        </CardTitle>
        <CardDescription>
          Off means only you answer it. Turn one on and list your answers in order: Job Catcher picks the first one the
          site offers. It never picks "decline" unless you put it in your list.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <ul className="divide-y rounded-lg border">
            {SENSITIVE_KINDS.map((k) => {
              const s = get(k);
              const choices = [...s.choices, ...Array(Math.max(0, SLOTS - s.choices.length)).fill("")].slice(0, SLOTS);
              return (
                <li key={k} className="space-y-2 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor={`sens-${k}`} className="font-medium">
                      {SENSITIVE[k].label}
                    </Label>
                    <Switch id={`sens-${k}`} checked={s.on} onCheckedChange={(on) => put(k, { on })} aria-label={`Answer ${SENSITIVE[k].label} for me`} />
                  </div>
                  {s.on && (
                    <div className="grid gap-2 sm:grid-cols-3">
                      {choices.map((c, i) => (
                        <Input
                          key={i}
                          aria-label={`${SENSITIVE[k].label}: choice ${i + 1}`}
                          placeholder={i === 0 ? SENSITIVE[k].hint : i === 1 ? "If not offered…" : DECLINE}
                          value={c}
                          onChange={(e) => setChoice(k, i, e.target.value)}
                        />
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {!scoped && (
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={save} disabled={update.isPending || isLoading} className="gap-2">
            {update.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : saved ? <Check className="h-4 w-4" /> : null}
            {update.isPending ? "Saving…" : saved ? "Saved" : "Save sensitive answers"}
          </Button>
          {update.isError && <span className="text-xs text-destructive">Couldn't save. Try again.</span>}
        </div>
        )}
      </CardContent>
    </Card>
  );
}
