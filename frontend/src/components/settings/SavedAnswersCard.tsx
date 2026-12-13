import { useMemo, useState } from "react";
import { Brain, Check, Loader2, Search, Sparkles, Trash2 } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  useCustomAnswers,
  useDeleteCustomAnswer,
  useSaveCustomAnswer,
  type CustomAnswer,
} from "@/hooks/useCustomAnswers";

/** "3 days ago" style relative time. */
function relTime(iso?: string | null): string {
  if (!iso) return "";
  const secs = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (secs < 60) return "just now";
  const mins = secs / 60;
  if (mins < 60) return `${Math.floor(mins)}m ago`;
  const hrs = mins / 60;
  if (hrs < 24) return `${Math.floor(hrs)}h ago`;
  const days = hrs / 24;
  if (days < 30) return `${Math.floor(days)}d ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

/** What a saved answer's key says about where it's used (spec 018). */
function scopeOf(key: string): { label: string; tone: string } | null {
  // Spec 060: what you chose yourself for a personal question (veteran
  // status, disability, gender, race; work authorization, health…).
  if (key.startsWith("@sensitive_"))
    return { label: "Your own answer: used on every site that asks this", tone: "text-done" };
  if (key.startsWith("@own:"))
    return { label: "Your own answer: used wherever this exact question is asked", tone: "text-done" };
  // Spec 057: kept by what the question means, however a site words it.
  if (key.startsWith("@m:")) return { label: "Every site: this question, however it's worded", tone: "text-done" };
  // Spec 020: what you corrected for a kind of box, used on every site.
  if (key.startsWith("@"))
    return { label: `Every site: every ${key.slice(1).replace(/_/g, " ")} box`, tone: "text-done" };
  if (key.startsWith("essay|")) return { label: "Essay: offered in Job Catcher, never filled by itself", tone: "text-boost" };
  const bar = key.indexOf("|");
  if (bar > 0) return { label: `Only for ${key.slice(0, bar)}`, tone: "text-info" };
  return null;
}

/**
 * A personal answer (spec 060): what you chose yourself for veteran status,
 * disability, gender, race, work authorization, sponsorship, health. A
 * one-tap change or delete of one of these always offers Undo.
 */
function isPersonal(key: string): boolean {
  return key.startsWith("@sensitive_") || key.startsWith("@own:") || key === "@authorized_to_work" || key === "@requires_sponsorship";
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * One card tap on a personal question keeps its answer twice (079 B4): under
 * what it asks ("@sensitive_veteran") and under the very question ("@own:…").
 * One question, one row: the "@own:" twin with the same question and answer
 * is shown as part of its "@sensitive_" row (a change or delete reaches both).
 */
function withTwins(answers: CustomAnswer[]): { shown: CustomAnswer[]; twins: Map<string, CustomAnswer[]> } {
  const twins = new Map<string, CustomAnswer[]>();
  const hidden = new Set<string>();
  for (const a of answers) {
    if (!a.question_key.startsWith("@sensitive_")) continue;
    const mine = answers.filter(
      (b) => b.question_key.startsWith("@own:") && !hidden.has(b.question_key) && same(b.question_text, a.question_text) && same(b.answer, a.answer),
    );
    if (!mine.length) continue;
    mine.forEach((b) => hidden.add(b.question_key));
    twins.set(a.question_key, mine);
  }
  return { shown: answers.filter((a) => !hidden.has(a.question_key)), twins };
}

/**
 * "My answers" (spec 060): every question you answered on an application,
 * one plain list — the question, your answer, and (folded away) the choices
 * you picked it from. Job Catcher fills each on every later application that
 * asks it. Search, sort by newest or A–Z, change an answer or delete it;
 * changes reach Job Catcher on its next fill.
 */
export function SavedAnswersCard({
  initialQuery = "",
  query,
  onQueryChange,
}: {
  initialQuery?: string;
  /** The page's own search box drives this one when given (spec 044). */
  query?: string;
  onQueryChange?: (q: string) => void;
} = {}) {
  const { data: all = [], isLoading } = useCustomAnswers();
  const { shown: answers, twins } = useMemo(() => withTwins(all), [all]);
  const withTwinsOf = (a: CustomAnswer) => [a, ...(twins.get(a.question_key) ?? [])];
  const save = useSaveCustomAnswer();
  const del = useDeleteCustomAnswer();

  const [ownQ, setOwnQ] = useState(initialQuery);
  const q = query ?? ownQ;
  const setQ = onQueryChange ?? setOwnQ;
  const [sort, setSort] = useState<"recent" | "used" | "az">("recent");
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [savedKey, setSavedKey] = useState<string | null>(null);
  // The last one-tap change to a personal answer: put back with Undo.
  const [undo, setUndo] = useState<{ was: CustomAnswer; twins: CustomAnswer[]; did: "Changed" | "Deleted" } | null>(null);
  const putBack = () => {
    if (!undo) return;
    const { was } = undo;
    setUndo(null);
    setEdits((e) => {
      const { [was.question_key]: _drop, ...rest } = e;
      return rest;
    });
    // As it was (each key it was kept under), with the choices it was picked from.
    for (const one of [was, ...undo.twins])
      save.mutate({
        question_key: one.question_key,
        question_text: one.question_text,
        answer: one.answer,
        ...(one.options?.length ? { options: one.options } : {}),
        ...(one.widget ? { widget: one.widget } : {}),
        ...(one.host ? { host: one.host } : {}),
      });
  };

  // Over ALL answers (not affected by the search).
  const insights = useMemo(() => {
    const totalFills = answers.reduce((n, a) => n + (a.use_count ?? 0), 0);
    const lastLearned = answers.reduce<string | null>(
      (max, a) => (!max || (a.updated_at ?? "") > max ? a.updated_at ?? max : max),
      null,
    );
    return { total: answers.length, totalFills, lastLearned };
  }, [answers]);

  // Search + sort: one plain list.
  const filtered = useMemo(() => {
    const needle = q.toLowerCase().trim();
    const base = needle
      ? answers.filter(
          (a) =>
            a.question_text.toLowerCase().includes(needle) ||
            a.answer.toLowerCase().includes(needle),
        )
      : answers;
    return base.slice().sort((a, b) => {
      if (sort === "az") return a.question_text.localeCompare(b.question_text);
      if (sort === "used") return (b.use_count ?? 0) - (a.use_count ?? 0);
      return (b.updated_at ?? "").localeCompare(a.updated_at ?? "");
    });
  }, [answers, q, sort]);

  // Which answers are saving now: one box's save never holds up another's.
  const [saving, setSaving] = useState<Set<string>>(() => new Set());
  const onSave = (a: CustomAnswer, text?: string) => {
    const key = a.question_key;
    const sent = text ?? edits[key];
    if (sent == null || sent === a.answer || saving.has(key)) return;
    setSaving((s) => new Set(s).add(key));
    // Only what the user changed: the question and the new answer. (The
    // choices it was picked from stay as the app has them.)
    // mutateAsync, not mutate: each save's own result arrives even when two
    // run at once (mutate only calls back for the latest).
    Promise.all(withTwinsOf(a).map((one) => save.mutateAsync({ question_key: one.question_key, question_text: one.question_text, answer: sent })))
      .then(() => {
        // Typed more while it saved: that newer text stays, still to save.
        setEdits((e) => {
          if (e[key] !== sent) return e;
          const { [key]: _drop, ...rest } = e;
          return rest;
        });
        // Long enough to be seen (spec 044); the next edit replaces it.
        setSavedKey(key);
        setTimeout(() => setSavedKey((k) => (k === key ? null : k)), 5000);
      })
      .catch(() => {}) // the edit stays, with its Save button, to try again
      .finally(() =>
        setSaving((s) => {
          const next = new Set(s);
          next.delete(key);
          return next;
        }),
      );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Brain className="h-4 w-4 text-primary" /> My answers
          {answers.length > 0 && (
            <span className="text-sm font-normal text-muted-foreground">
              ({answers.length})
            </span>
          )}
        </CardTitle>
        <CardDescription>
          Every question you answered on an application. Job Catcher fills each one
          on the next application that asks it. Change or delete any of them here.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : answers.length === 0 ? (
          <p className="rounded-lg border border-dashed px-3 py-8 text-center text-sm text-muted-foreground">
            Nothing kept yet. Answer the questions on an application and move on
            (Next or Submit): Job Catcher keeps each answer here and fills it next
            time.
          </p>
        ) : (
          <>
            {/* Insights strip */}
            <div className="grid grid-cols-3 gap-2">
              <Stat label="Answers" value={insights.total} icon={Brain} />
              <Stat label="Auto-fills" value={insights.totalFills} icon={Sparkles} />
              <Stat
                label="Last kept"
                value={insights.lastLearned ? relTime(insights.lastLearned) : "—"}
                icon={Check}
              />
            </div>

            {/* Search + sort */}
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  className="pl-8"
                  placeholder="Search questions or answers…"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </div>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as typeof sort)}
                className="h-9 shrink-0 rounded-md border bg-background px-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring pointer-coarse:h-11"
                aria-label="Sort answers"
              >
                <option value="recent">Newest</option>
                <option value="az">A–Z</option>
                <option value="used">Most used</option>
              </select>
            </div>

            {/* A personal answer changed or deleted with one tap (spec 060): never silently. */}
            {undo && (
              <div
                role="status"
                aria-label="Undo your last change"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-sm"
              >
                <span className="min-w-0 break-words">
                  {undo.did} your answer to “{undo.was.question_text}”.
                </span>
                <Button size="sm" variant="outline" className="pointer-coarse:h-11" onClick={putBack}>
                  Undo
                </Button>
              </div>
            )}

            {filtered.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No answers match “{q}”.
              </p>
            ) : (
              <ul className="space-y-2.5" aria-label="My answers">
                {filtered.map((a) => {
                  const value = edits[a.question_key] ?? a.answer;
                  const changed = value !== a.answer;
                  const justSaved = savedKey === a.question_key;
                  const uses = a.use_count ?? 0;
                  const scope = scopeOf(a.question_key);
                  const options = a.options ?? [];
                  return (
                    <li key={a.question_key} className="rounded-lg border bg-card p-3">
                      {/* Delete sits by the question, away from the
                          answer box, so a thumb on the box never hits it. */}
                      <div className="mb-1.5 flex items-start gap-2">
                        <p className="min-w-0 flex-1 break-words text-sm font-medium leading-snug">
                          {a.question_text}
                        </p>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="-mr-1 -mt-1 h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive pointer-coarse:h-11 pointer-coarse:w-11"
                          aria-label={`Delete the answer to ${a.question_text}`}
                          title="Delete"
                          onClick={() => {
                            if (isPersonal(a.question_key)) setUndo({ was: a, twins: twins.get(a.question_key) ?? [], did: "Deleted" });
                            for (const one of withTwinsOf(a)) del.mutate(one.question_key);
                          }}
                          disabled={del.isPending}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                      {scope && <p className={cn("mb-1.5 text-xs", scope.tone)}>{scope.label}</p>}
                      {a.source === "claude" && (
                        <p className="mb-1.5 flex items-center gap-1 text-xs text-boost">
                          <Sparkles className="h-3 w-3" /> From Claude: an answer Claude gave that you
                          sent. Change it or delete it here.
                        </p>
                      )}
                      {/* Saved when you leave the box, or with Save. */}
                      <textarea
                        aria-label={`Answer to ${a.question_text}`}
                        className="w-full min-h-[40px] resize-y rounded-md border bg-background px-3 py-2 text-sm text-foreground [field-sizing:content] focus:outline-none focus:ring-1 focus:ring-ring"
                        rows={1}
                        value={value}
                        onChange={(e) =>
                          setEdits((prev) => ({
                            ...prev,
                            [a.question_key]: e.target.value,
                          }))
                        }
                        onBlur={() => {
                          if (changed && value.trim()) onSave(a);
                        }}
                      />
                      {/* The choices it was picked from, folded away (spec 060):
                          a tap on one makes it the answer. */}
                      {options.length > 0 && (
                        <details className="mt-1.5 text-xs">
                          <summary className="flex min-h-8 cursor-pointer items-center text-muted-foreground hover:text-foreground pointer-coarse:min-h-11">
                            Chosen from {options.length} choice{options.length === 1 ? "" : "s"}
                            {a.host ? ` on ${a.host}` : ""}
                          </summary>
                          <ul className="mt-1 flex flex-col gap-1" aria-label={`Choices for ${a.question_text}`}>
                            {options.map((o) => {
                              const picked = o === value;
                              return (
                                <li key={o}>
                                  <button
                                    type="button"
                                    aria-pressed={picked}
                                    onClick={() => {
                                      setEdits((prev) => ({ ...prev, [a.question_key]: o }));
                                      if (isPersonal(a.question_key) && o !== a.answer) setUndo({ was: a, twins: twins.get(a.question_key) ?? [], did: "Changed" });
                                      onSave(a, o);
                                    }}
                                    className={cn(
                                      "flex min-h-8 w-full items-center gap-1.5 break-words rounded-md border px-2.5 py-1 text-left pointer-coarse:min-h-11",
                                      picked
                                        ? "border-primary bg-primary/10 font-medium text-foreground"
                                        : "bg-background text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                                    )}
                                  >
                                    {picked && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}
                                    <span className="min-w-0 break-words">{o}</span>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </details>
                      )}
                      <div className="mt-1.5 flex min-h-8 items-center justify-between gap-2">
                        <span
                          className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"
                          role="status"
                          aria-live="polite"
                        >
                          {justSaved ? (
                            <span className="flex items-center gap-1 font-medium text-done">
                              <Check className="h-3.5 w-3.5" /> Saved
                            </span>
                          ) : changed ? (
                            "Not saved yet"
                          ) : (
                            <>
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1",
                                  uses > 0 && "text-foreground/70",
                                )}
                              >
                                <Sparkles className="h-3.5 w-3.5" />
                                {uses > 0 ? `used ${uses}×` : "not used yet"}
                              </span>
                              {a.last_used_at && <span>· last {relTime(a.last_used_at)}</span>}
                            </>
                          )}
                        </span>
                        <div className="flex items-center gap-2">
                          {changed && (
                            <Button
                              size="sm"
                              onClick={() => onSave(a)}
                              disabled={saving.has(a.question_key)}
                            >
                              {saving.has(a.question_key) ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                "Save"
                              )}
                            </Button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** A compact insight tile. */
function Stat({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string | number;
  icon: typeof Brain;
}) {
  return (
    <div className="min-w-0 rounded-lg border bg-card px-3 py-2">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-0.5 truncate text-lg font-semibold leading-tight">{value}</div>
    </div>
  );
}
