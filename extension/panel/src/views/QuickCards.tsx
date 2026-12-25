// Quick answers (spec 060 B): the questions a fill left for you, one card at
// a time, above the three lists. A card is the same row as in "Need you" —
// answering in either updates both. One tap fills that box (the same Fix
// path, read back once the page settles) and keeps the answer as yours, so
// the next application fills it by itself.
//
// A hint ("You answered “…” before", your answer to a similar question, or
// — with Smart boost on — your answer to the earlier question the app's AI
// matched this one to; only the wording of questions is ever sent) only
// MARKS a choice. Nothing is written to the page without a tap, nothing is
// ever submitted, and it all works with no AI. Shown in the panel only.
//
// 071 C: every answer given here is learned (no extra step) and can be taken
// back with Undo — the box as it was, the kept answer as it was. 074: each
// answer keeps its Undo in a short "Just answered" list until the page
// changes (a refill or the next card never takes it away). The one sealed AI pass's guess, when there is one, is marked "AI's
// guess" with the line it read; a box the AI filled is a card to check, and
// "Keep" makes it the user's own answer. "What the AI saw" shows exactly what
// was sent.
import * as React from "react";
import { ChevronLeft, LocateFixed, Sparkles, Undo2 } from "lucide-react";
import { Button, ChoicePicker, ClampText, Input, Switch } from "@/ui";
import { TAP_MAX, WONT_EMPTY } from "@/lib/choices";
import { appUrl, noWriteSays, send } from "@/lib/chrome";
import { cn } from "@/lib/utils";
import { UPDATE_TO_FILL } from "@/lib/update";
import { PROFILE_LABELS, aiLine, buildCards, deckReducer, hintLine, keepValue, keyAction, sureCards, toAsk, viaOf, whyLine, type AiSuggestion, type Card as QuickCard } from "@/lib/quickCards";
import { AiSeenLink } from "@/views/AiSeen";
import { AnswerOnceCard } from "@/components/AnswerOnceCard";
import { MapCard } from "@/components/MapCard";
import { usePanel, type FillNeed } from "@/lib/store";
import { addAnswered, sayAnswered, useJustAnswered, type JustAnswered } from "@/lib/justAnswered";

type Answered = { ok: boolean; reason?: string; error?: string; verify?: string; check_note?: string; timedOut?: boolean; saved?: string[]; previous?: string | number | boolean | null; answered?: string | number | boolean | null; account?: string } | null;

const short = (v: string, n = 60) => (v.length > n ? `${v.slice(0, n - 1)}…` : v);
const AI_TAG = "AI's guess";

/** Why a tap didn't go in, in plain words. */
function whyNot(r: Answered, value: string): string {
  if (r?.reason === "update") return UPDATE_TO_FILL;
  // An earlier answer to this box still going in, or no answer in time (071 P).
  if (noWriteSays(r)) return noWriteSays(r);
  if (r?.error) return r.error;
  if (r?.reason === "didnt_stick") return "The page emptied it after it was filled. Try again, or answer it on the page.";
  return `The page didn't take “${value.length > 60 ? `${value.slice(0, 59)}…` : value}”. Pick another, or answer it on the page.`;
}

export function QuickCards({ needs, filling }: { needs: FillNeed[]; filling: boolean }) {
  const { tab, fill, auth } = usePanel();
  // Whose answers these are (074): another account on this tab never sees, nor undoes, them.
  const account = (auth?.email || "").toLowerCase();
  // Suggestions from the app, by card — each with the question it was for
  // (a box's id can come back on the next step with another question).
  const [ai, setAi] = React.useState<Record<string, { question: string; s: AiSuggestion }>>({});
  // Smart boost: null = not known yet (nothing asked), false = off.
  const [boost, setBoost] = React.useState<boolean | null>(null);
  const [boostCame, setBoostCame] = React.useState(0);
  const boostNow = React.useRef<boolean | null>(null);
  boostNow.current = boost;
  const suggestions = React.useMemo(() => {
    const out: Record<string, AiSuggestion> = {};
    for (const n of needs) {
      const held = ai[`${n.frameId}:${n.id}`];
      if (held && held.question === n.label) out[`${n.frameId}:${n.id}`] = held.s;
    }
    return out;
  }, [needs, ai]);
  // Skipped with nothing else to go to (071 C): out of the deck, still listed under Need you.
  const [skipped, setSkipped] = React.useState<ReadonlySet<string>>(() => new Set());
  const cards = React.useMemo(() => buildCards(needs, suggestions).filter((c) => !skipped.has(c.key)), [needs, suggestions, skipped]);
  const keys = React.useMemo(() => cards.map((c) => c.key), [cards]);
  const [deck, move] = React.useReducer(deckReducer, { key: null, index: 0 });
  React.useEffect(() => move({ type: "sync", keys }), [keys]);
  const index = Math.min(deck.index, Math.max(0, cards.length - 1));
  const card: QuickCard | null = cards[index] || null;

  // Ask for suggestions once the fill is done: never while it runs, never
  // waited for. The background sends only what isn't personal, once a step.
  const asking = React.useMemo(() => toAsk(buildCards(needs)), [needs]);
  const askKey = asking.map((q) => `${q.id}\u0001${q.question}`).join("\u0002");
  React.useEffect(() => {
    if (filling || !asking.length || tab.id == null) return;
    let live = true;
    send({ type: "suggestAnswers", tabId: tab.id, questions: asking }).then((r) => {
      if (!live || !r?.ok) return;
      // On, off, or not known yet (null: the account's settings haven't come, 080 B2).
      setBoost(typeof r.on === "boolean" ? r.on : null);
      const got = (r.suggestions || {}) as Record<string, AiSuggestion>;
      if (!Object.keys(got).length) return;
      setAi((held) => {
        const next = { ...held };
        for (const q of asking) if (got[q.id]) next[q.id] = { question: q.question, s: got[q.id] };
        return next;
      });
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askKey, filling, tab.id, boostCame]);
  // The account's settings arriving after the ask (080 B2: just signed in,
  // a waking server): Smart boost's switch follows them; turned on, the
  // suggestions are asked for again.
  React.useEffect(() => {
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      const on = (changes.je_autofill?.newValue as { smart_boost?: unknown } | undefined)?.smart_boost;
      if (area !== "local" || typeof on !== "boolean") return;
      if (on && boostNow.current !== true) setBoostCame((n) => n + 1);
      setBoost(on);
    };
    const changes = globalThis.chrome?.storage?.onChanged;
    changes?.addListener(onChanged);
    return () => changes?.removeListener(onChanged);
  }, []);

  const [keep, setKeep] = React.useState(true);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState("");
  const [text, setText] = React.useState("");
  // A box the page took and then changed or flags: said plainly, until you move on.
  const [problem, setProblem] = React.useState<{ label: string; text: string; frameId: number; id: string } | null>(null);
  // "Use all": closed → the list to look over → what it did.
  const [all, setAll] = React.useState<"closed" | "review" | "running">("closed");
  const [did, setDid] = React.useState<{ filled: string[]; missed: string[] } | null>(null);
  // Just answered (074): each answer's Undo, kept for this page load.
  const page = `${account}|${tab.url}#${(tab as { loads?: number }).loads ?? 0}`;
  const allAnswered = useJustAnswered(tab.id, page);
  // Only the boxes the page still has (a step drawn in place takes its own away).
  const answered = React.useMemo(() => {
    if (!fill) return allAnswered;
    const here = new Set([...fill.entries, ...fill.needYou, ...fill.already, ...fill.check].map((x) => `${x.frameId}:${x.id}:${x.label}`));
    return allAnswered.filter((r) => here.has(`${r.frameId}:${r.id}:${r.label}`));
  }, [allAnswered, fill]);
  const [undoing, setUndoing] = React.useState<JustAnswered | null>(null);
  React.useEffect(() => {
    setError("");
    // A date the résumé gives only the year of comes ready ("MM/2023", 074 A2).
    setText(card?.need.prefill || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.key]);

  const answer = React.useCallback(
    async (c: QuickCard, value: string, typed = false): Promise<Answered> => {
      if (tab.id == null || !value.trim()) return null;
      const n = c.need;
      const r = (
        c.mode === "profile"
          ? await send({ type: "addToProfile", tabId: tab.id, frameId: n.frameId, id: n.id, key: n.key, value })
          : await send({
              type: "fillAction",
              tabId: tab.id,
              frameId: n.frameId,
              action: "fix",
              id: n.id,
              value,
              remember: keep,
              // A tapped choice is that very choice, never a near one.
              ...(c.choices.length && !typed ? { exact: true } : {}),
              ...(c.mode === "own" ? { own: true } : {}),
              ...(viaOf(c, value) ? { via: viaOf(c, value) } : {}),
            })
      ) as Answered;
      return r;
    },
    [tab.id, keep],
  );

  async function press(c: QuickCard, value: string, typed = false): Promise<boolean> {
    if (busy !== null) return false;
    setBusy(value);
    setError("");
    setProblem(null);
    const r = await answer(c, value, typed);
    setBusy(null);
    if (!r?.ok) {
      setError(whyNot(r, value));
      return false;
    }
    // Every answer keeps its Undo (074): a profile answer too (the box, and the profile field as it was).
    if (tab.id != null) {
      const profile = c.mode === "profile" && c.need.key ? { profile: { key: c.need.key, previous: r.previous ?? null, answered: r.answered ?? value } } : {};
      addAnswered(tab.id, page, { key: c.key, frameId: c.need.frameId, id: c.need.id, label: c.need.label, value, saved: Array.isArray(r.saved) ? r.saved : [], account: r.account ?? account, ...profile });
    }
    if (r.verify) {
      setProblem({
        label: c.need.label,
        text: r.verify === "invalid" ? r.check_note || "The site says this isn't valid." : r.check_note || "The site changed this after it was filled.",
        frameId: c.need.frameId,
        id: c.need.id,
      });
    }
    return true;
  }

  /** Take an answer back: the box as it was, and the kept answer (or profile field) as it was. */
  async function takeBack(u: JustAnswered) {
    if (tab.id == null || undoing) return;
    setUndoing(u);
    const r = (await send({ type: "fillAction", tabId: tab.id, frameId: u.frameId, action: "undo", id: u.id })) as { ok?: boolean; failed?: string[]; locked?: string[]; timedOut?: boolean; reason?: string; undone?: number } | null;
    // Still going in, or no answer in time: nothing taken back yet, said so (071 P).
    const busyNow = noWriteSays(r);
    if (busyNow) {
      setUndoing(null);
      sayAnswered(tab.id, page, u, busyNow);
      return;
    }
    // The box changed since (or the page moved on): that's the user's now,
    // and nothing else is touched (074).
    const stuck = !!r?.failed?.length;
    if (!r || (!stuck && !r.undone)) {
      setUndoing(null);
      sayAnswered(tab.id, page, u, "Not undone: the box changed since. Nothing else was changed.");
      return;
    }
    // A list the site won't empty (Workday's required lists, 079: their
    // "Select One" can't be picked) stays as it is, said so; the answer is
    // still taken back from what's kept, as Undo promises. Workday's
    // required lists are never opened to try (080 A2): said plainly, and
    // nothing said about the kept answer unless it really was taken back.
    const locked = !!r?.locked?.length;
    const lines: string[] = stuck ? [locked ? WONT_EMPTY : "Couldn't empty it on the page: change it there."] : [];
    const forgot = await Promise.all(u.saved.map((question_key) => send({ type: "undoSavedAnswer", tabId: tab.id, question_key, account: u.account })));
    const forgotOk = !forgot.some((x) => !x?.ok);
    if (!forgotOk) lines.push("The kept answer couldn't be taken back: change it in Autofill memory.");
    // A profile answer: the profile field as it was (074).
    let profileOk = !!u.profile;
    if (u.profile) {
      const back = await send({ type: "undoProfileAnswer", tabId: tab.id, key: u.profile.key, previous: u.profile.previous, answered: u.profile.answered, account: u.account });
      profileOk = !!back?.ok && !back.changed;
      if (!back?.ok) lines.push("Your profile couldn't be put back: change it in your profile.");
      else if (back.changed) lines.push(`${lines.length || stuck ? "" : "Undone on the page. "}Your profile changed since: left as it is.`);
    }
    // Nothing on record for this answer: the kept answer is as it was (071 C-2).
    const untouched = u.saved.length > 0 && forgot.every((x) => x?.ok && x.untouched);
    if (stuck && lines.length === 1) {
      const rest = profileOk ? "Your profile is as it was." : u.saved.length && forgotOk && !untouched ? "It isn't kept." : locked ? "" : "Nothing else was changed.";
      if (rest) lines.push(rest);
    }
    setUndoing(null);
    sayAnswered(tab.id, page, u, lines.join(" ") || (untouched ? "Undone on the page. Your kept answer didn't change." : u.profile ? "Undone. Your profile is as it was." : u.saved.length ? "Undone. It isn't kept." : "Undone."));
  }

  function skip() {
    if (!card) return;
    if (cards.length > 1) move({ type: "next", keys });
    else setSkipped((held) => new Set([...held, card.key]));
  }

  const sure = sureCards(cards);
  async function useAll() {
    setAll("running");
    const filled: string[] = [];
    const missed: string[] = [];
    // One by one, the same path as a tap; each stays listed under Filled / Check these.
    for (const c of sure) {
      const r = await answer(c, c.pick!);
      (r?.ok && !r.verify ? filled : missed).push(r?.ok ? `${c.need.label} → ${c.pick}` : c.need.label);
    }
    setAll("closed");
    setDid({ filled, missed });
  }

  const deckRef = React.useRef<HTMLDivElement>(null);
  const buttons = card && card.choices.length <= TAP_MAX ? card.choices.length : 0;
  React.useEffect(() => {
    if (!card) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      // Only with the focus inside the deck: a key pressed anywhere else in
      // the panel (or with nothing in focus) never answers a card.
      const here = !!t && !!deckRef.current?.contains(t);
      if (!here || busy !== null || all !== "closed") return;
      const a = keyAction(e, card, typing, buttons);
      if (!a) return;
      e.preventDefault();
      if (a.type === "skip") skip();
      else press(card, a.value);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card, buttons, busy, all, keys, keep]);

  const show = (frameId: number, id: string) => tab.id != null && send({ type: "fillAction", tabId: tab.id, frameId, action: "show", id });

  if (!card && !problem && !did && !answered.length) return null;
  const label = card ? card.need.label : "";
  // What the card is: a question new to Job Catcher, one asked before (a kept
  // answer no choice here says), or a profile answer still missing.
  const kind = !card ? "" : card.mode === "profile" ? "For your profile" : card.flag === "ai_guess" ? "AI's guess · check it" : card.flag === "ai_disagrees" ? "Check this" : card.hint?.how === "kept" ? "Asked before" : "New question";
  // What a choice is marked as: in the box now (a card to check), the AI's guess, or a suggestion.
  const tagOf = (c: string): string => (!card ? "" : card.flag && c === card.pick ? "in the box" : !card.hint && card.aiPick && c === card.aiPick ? AI_TAG : c === card.pick ? "suggested" : "");
  const keep1 = card ? keepValue(card) : null;
  const aiSays = card && !card.hint ? aiLine(card) : "";
  const boosted = card?.hint?.how === "ai";
  // Spec 061: the deck is the hero. In the dark theme the card is paper (the
  // `light` scope gives its insides the light tokens); a stack shows under it
  // while more cards wait.
  return (
    <section
      aria-label="Quick answers"
      data-testid="quick-cards"
      className={cn("rounded-[20px] bg-card ring-1 ring-foreground/10 dark:bg-paper dark:ring-0", cards.length > 1 && "mb-4 shadow-[0_10px_0_-4px_var(--input),0_20px_0_-8px_var(--border)]")}
    >
      <div ref={deckRef} className="light flex flex-col gap-3.5 p-5 text-sm text-foreground">
        {card && (
          <div className="-my-2 flex items-center justify-between gap-2 text-[13px] text-quiet">
            <span className="min-w-0 truncate">
              {kind} ·{" "}
              <span className="tabular-nums" data-testid="quick-count" aria-live="polite">
                {index + 1} of {cards.length}
              </span>
            </span>
            <div className="-mr-3 flex shrink-0 items-center">
              {cards.length > 1 && (
                <Button variant="ghost" size="icon-sm" aria-label="Previous question" title="Previous" disabled={busy !== null} onClick={() => move({ type: "prev", keys })} className="text-quiet">
                  <ChevronLeft />
                </Button>
              )}
              <Button variant="ghost" size="sm" disabled={busy !== null} onClick={skip} data-testid="quick-skip" title="Skip (→)" className="text-[13px] text-quiet">
                Skip
              </Button>
            </div>
          </div>
        )}

        {answered.length > 0 && (
          <div className="flex flex-col gap-1" aria-label="Just answered">
            {answered.map((u) => (
              <div key={`${u.frameId}:${u.id}:${u.at}`} className="flex items-center justify-between gap-2 rounded-xl bg-muted px-3 py-1.5 text-[13px]" data-testid="quick-undo" role="status">
                <p className="min-w-0 break-words">{u.said || `“${short(u.value)}” went in${u.profile ? " and is in your profile" : u.saved.length ? " and is kept for next time" : ""}.`}</p>
                {!u.said && (
                  <Button variant="ghost" size="sm" busy={undoing === u} disabled={undoing !== null && undoing !== u} onClick={() => takeBack(u)} aria-label={`Undo ${u.label}`} data-testid="quick-undo-go" className="shrink-0 text-[13px]">
                    <Undo2 />
                    Undo
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}

        {problem && (
          <div className="flex flex-col gap-1 rounded-xl bg-needs-soft p-3 text-xs text-foreground" data-testid="quick-problem" role="status">
            <p className="break-words font-medium">{problem.label}</p>
            <p className="break-words">{problem.text} Check it on the page: it's listed under “Check these”.</p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => show(problem.frameId, problem.id)}>
                <LocateFixed />
                Show on the page
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setProblem(null)}>
                OK
              </Button>
            </div>
          </div>
        )}

        {card && (
          <div className="flex flex-col gap-3.5" data-testid="quick-card" data-card={card.key}>
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                {/* (091 climb 2) The one question to answer is read whole: six lines before it folds, never two. */}
                <ClampText text={label} long={110} clamp="line-clamp-6" className="text-xl font-semibold leading-snug" />
                {card.mode === "profile" && <p className="mt-1 text-xs text-muted-foreground">Not in your profile yet: answered here, it's saved to your profile ({PROFILE_LABELS[card.need.key || ""]}).</p>}
                {card.mode !== "profile" && card.need.required && <p className="mt-1 text-xs text-muted-foreground">The page requires this one.</p>}
                {/* (091 climb 2) Why it is the user's, or where a suggestion comes from: said on the card too, not only in the list below. */}
                {card.mode !== "profile" && whyLine(card.need) && (
                  <p className="mt-1 break-words text-xs text-muted-foreground" data-testid="quick-note">
                    {whyLine(card.need)}
                  </p>
                )}
                {/* 086 A: the user's own answer to this question, asked elsewhere in other words. */}
                <AnswerOnceCard key={card.key} need={card.need} tabId={tab.id} />
                {/* 087: what the AI read this box asks, when the profile has it. */}
                <MapCard key={`map-${card.key}`} need={card.need} tabId={tab.id} />
              </div>
              <Button variant="ghost" size="icon-sm" className="-mr-2 -mt-2 text-quiet" aria-label={`Show ${label} on the page`} title="Show on the page" onClick={() => show(card.need.frameId, card.need.id)}>
                <LocateFixed />
              </Button>
            </div>

            {/* Smart boost's suggestion, in its own colour: what it marks and why. */}
            {card.hint && boosted && (
              <div className="flex items-start gap-2.5 rounded-xl bg-boost-soft p-3 text-sm leading-snug text-boost" data-testid="quick-boost">
                <Sparkles className="mt-0.5 size-4 shrink-0" aria-hidden />
                <p className="min-w-0 break-words">
                  {card.pick && <b className="font-semibold">Smart boost suggests {card.pick.length > 60 ? `${card.pick.slice(0, 59)}…` : card.pick}. </b>}
                  <span data-testid="quick-hint">{hintLine(card.hint, !!card.pick)}</span>
                </p>
              </div>
            )}

            {card.choices.length > 0 && card.choices.length <= TAP_MAX && (
              <div role="group" aria-label={`Choices for ${label}`} className={cn("grid gap-2", card.choices.every((c) => c.length <= 18) && card.choices.length > 2 ? "grid-cols-2" : "grid-cols-1")}>
                {card.choices.map((c, i) => {
                  const marked = c === card.pick;
                  const tag = tagOf(c);
                  return (
                    <Button
                      key={c}
                      variant="outline"
                      busy={busy === c}
                      disabled={busy !== null}
                      title={i < 9 ? `Press ${i + 1}` : undefined}
                      data-suggested={marked ? "true" : undefined}
                      data-ai={tag === AI_TAG ? "true" : undefined}
                      onClick={() => press(card, c)}
                      className={cn(
                        "h-auto min-h-12 justify-between gap-2 whitespace-normal break-words rounded-xl bg-card px-4 py-2.5 text-left text-base font-medium shadow-none",
                        marked && "border-primary bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground",
                      )}
                    >
                      <span className="min-w-0 flex-1">{c}</span>
                      {tag && (
                        <span className={cn("shrink-0 text-[13px] font-normal", marked ? "text-new" : "text-boost")} data-testid={tag === AI_TAG ? "quick-ai-chip" : undefined}>
                          {tag}
                        </span>
                      )}
                    </Button>
                  );
                })}
              </div>
            )}
            {card.choices.length > TAP_MAX && (
              <>
                {card.pick && (
                  <Button variant="outline" busy={busy === card.pick} disabled={busy !== null} data-suggested="true" onClick={() => press(card, card.pick!)} className="h-auto min-h-12 justify-between gap-2 whitespace-normal break-words rounded-xl border-primary bg-primary px-4 py-2.5 text-left text-base text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground">
                    <span className="min-w-0 flex-1">{card.pick}</span>
                    <span className="shrink-0 text-[13px] font-normal text-new" data-testid={tagOf(card.pick) === AI_TAG ? "quick-ai-chip" : undefined}>
                      {tagOf(card.pick)}
                    </span>
                  </Button>
                )}
                <ChoicePicker key={card.key} options={card.choices} label={label} onPick={(v) => press(card, v)} />
              </>
            )}
            {card.choices.length === 0 && (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (text.trim()) press(card, text.trim(), true);
                }}
              >
                <Input aria-label={`Answer for ${label}`} placeholder="Type your answer, then Enter" value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} className="h-12 flex-1 rounded-xl bg-card text-base" />
                <Button type="submit" className="h-12 rounded-xl" busy={busy !== null && busy === text.trim()} disabled={!text.trim() || busy !== null}>
                  Fill
                </Button>
              </form>
            )}

            {/* Your own earlier answer: said plainly, never in Smart boost's colour. */}
            {card.hint && !boosted && (
              <p className="break-words text-[13px] text-muted-foreground" data-testid="quick-hint">
                {hintLine(card.hint, !!card.pick)}
                {card.hint.how === "kept" && card.choices.length > 0 && !card.pick && ": none of these choices says exactly that. Tap the one that means it."}
              </p>
            )}
            {card.choices.length === 0 && card.pick && !card.flag && (
              <Button variant="outline" busy={busy === card.pick} disabled={busy !== null} data-testid="quick-use" data-suggested="true" onClick={() => press(card, card.pick!, true)} className="h-auto min-h-12 justify-between gap-2 whitespace-normal break-words rounded-xl border-primary bg-primary px-4 py-2.5 text-left text-base text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground">
                <span className="min-w-0 flex-1">Use “{card.pick}”</span>
                {tagOf(card.pick) === AI_TAG && (
                  <span className="shrink-0 text-[13px] font-normal text-new" data-testid="quick-ai-chip">
                    {AI_TAG}
                  </span>
                )}
              </Button>
            )}
            {/* The AI's reading: what it read and where, or that it isn't sure (071 C). */}
            {aiSays && (
              <p className="flex items-start gap-2 break-words text-[13px] leading-snug text-boost" data-testid="quick-ai-evidence">
                <Sparkles className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="min-w-0">{aiSays}</span>
              </p>
            )}
            {/* A box filled for you to check: Keep makes it your own answer, kept for next time. */}
            {keep1 && (
              <Button busy={busy === keep1} disabled={busy !== null} data-testid="quick-keep" onClick={() => press(card, keep1, !card.choices.length)} className="h-auto min-h-12 whitespace-normal break-words rounded-xl px-4 py-2.5 text-base">
                Keep “{short(keep1)}”
              </Button>
            )}
            {error && (
              <p className="break-words text-xs text-destructive" data-testid="quick-error" role="alert">
                {error}
              </p>
            )}

            {card.mode === "profile" ? (
              <p className="text-[13px] text-quiet">Your answer is saved to your profile.</p>
            ) : (
              <label className="-my-1 flex cursor-pointer items-center gap-2.5 text-[13px] text-quiet">
                <Switch checked={keep} label="Save for next time" onCheckedChange={setKeep} />
                <span>{keep ? "Your answer is kept and used on every site from now on." : "Just this once: your answer isn't kept."}</span>
              </label>
            )}
          </div>
        )}

        {sure.length >= 2 && all === "closed" && (
          <Button variant="outline" size="sm" className="min-h-11 rounded-xl bg-card" onClick={() => setAll("review")} data-testid="quick-use-all">
            <Sparkles />
            Use all {sure.length} suggestions
          </Button>
        )}
        {all !== "closed" && (
          <div className="flex flex-col gap-1.5 rounded-xl border bg-card p-3 text-xs" data-testid="quick-all-review">
            <p className="font-medium">These {sure.length} go in, each your own answer to the same question, worded another way:</p>
            <ul className="flex flex-col gap-1">
              {sure.map((c) => (
                <li key={c.key} className="break-words">
                  <span className="text-muted-foreground">{c.need.label} → </span>
                  <b className="font-semibold">{c.pick}</b>
                  {c.hint?.question && <span className="text-muted-foreground"> (from “{c.hint.question}”)</span>}
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button size="sm" className="min-h-11" busy={all === "running"} disabled={all === "running"} onClick={useAll} data-testid="quick-all-go">
                Fill these {sure.length}
              </Button>
              <Button variant="ghost" size="sm" className="min-h-11" disabled={all === "running"} onClick={() => setAll("closed")}>
                Not now
              </Button>
            </div>
          </div>
        )}
        {did && (
          <div className="flex flex-col gap-1 text-xs" data-testid="quick-all-done" role="status">
            {did.filled.length > 0 && (
              <p className="break-words text-done">
                Filled {did.filled.length}: {did.filled.join("; ")}. Nothing was submitted.
              </p>
            )}
            {did.missed.length > 0 && <p className="break-words text-destructive">Check {did.missed.length === 1 ? "this one" : "these"} on the page: {did.missed.join("; ")}.</p>}
            <button type="button" className="cursor-pointer self-start underline underline-offset-2" onClick={() => setDid(null)}>
              OK
            </button>
          </div>
        )}

        {/* Quiet, once, and only when there are new questions a suggestion could help with. */}
        {boost === false && asking.length > 0 && (
          <p className="text-xs text-quiet" data-testid="quick-boost-off">
            Want suggestions for new questions?{" "}
            <button type="button" className="inline-flex min-h-11 cursor-pointer items-center font-medium text-foreground underline underline-offset-2" onClick={() => appUrl() && chrome.tabs.create({ url: `${appUrl().replace(/\/+$/, "")}/me/ai` })}>
              Turn on Smart boost
            </button>
          </p>
        )}
        <AiSeenLink tabId={tab.id} />
        {boost === true && <BoostSaw questions={asking.slice(0, 20).map((q) => q.question)} />}
      </div>
    </section>
  );
}

/**
 * "What Smart boost saw" (spec 061): the wording of the questions the panel
 * asked the app about, and nothing else: never an answer, never a profile
 * detail.
 */
function BoostSaw({ questions }: { questions: string[] }) {
  const [open, setOpen] = React.useState(false);
  if (!questions.length) return null;
  const n = questions.length;
  return (
    <div className="flex flex-col gap-1.5 text-[13px]" data-testid="boost-saw">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="min-h-11 cursor-pointer text-left text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground">
        What Smart boost saw: the wording of {n === 1 ? "1 question" : `${n} questions`}, never your answers
      </button>
      {open && (
        <ul className="flex flex-col gap-1 rounded-xl border bg-card p-3 text-xs">
          {questions.map((q, i) => (
            <li key={i} className="break-words">
              “{q}”
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
