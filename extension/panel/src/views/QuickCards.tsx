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
import * as React from "react";
import { ChevronLeft, ChevronRight, LocateFixed, Sparkles } from "lucide-react";
import { Button, Card, ChoicePicker, ClampText, Input, Switch } from "@/ui";
import { TAP_MAX } from "@/lib/choices";
import { appUrl, send } from "@/lib/chrome";
import { cn } from "@/lib/utils";
import { UPDATE_TO_FILL } from "@/lib/update";
import { PROFILE_LABELS, buildCards, deckReducer, hintLine, keyAction, sureCards, toAsk, viaOf, type AiSuggestion, type Card as QuickCard } from "@/lib/quickCards";
import { usePanel, type FillNeed } from "@/lib/store";

type Answered = { ok: boolean; reason?: string; error?: string; verify?: string; check_note?: string } | null;

/** Why a tap didn't go in, in plain words. */
function whyNot(r: Answered, value: string): string {
  if (r?.reason === "update") return UPDATE_TO_FILL;
  if (r?.error) return r.error;
  if (r?.reason === "didnt_stick") return "The page emptied it after it was filled. Try again, or answer it on the page.";
  return `The page didn't take “${value.length > 60 ? `${value.slice(0, 59)}…` : value}”. Pick another, or answer it on the page.`;
}

export function QuickCards({ needs, filling }: { needs: FillNeed[]; filling: boolean }) {
  const { tab } = usePanel();
  // Suggestions from the app, by card — each with the question it was for
  // (a box's id can come back on the next step with another question).
  const [ai, setAi] = React.useState<Record<string, { question: string; s: AiSuggestion }>>({});
  // Smart boost: null = not known yet (nothing asked), false = off.
  const [boost, setBoost] = React.useState<boolean | null>(null);
  const suggestions = React.useMemo(() => {
    const out: Record<string, AiSuggestion> = {};
    for (const n of needs) {
      const held = ai[`${n.frameId}:${n.id}`];
      if (held && held.question === n.label) out[`${n.frameId}:${n.id}`] = held.s;
    }
    return out;
  }, [needs, ai]);
  const cards = React.useMemo(() => buildCards(needs, suggestions), [needs, suggestions]);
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
      setBoost(r.on !== false);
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
  }, [askKey, filling, tab.id]);

  const [keep, setKeep] = React.useState(true);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState("");
  const [text, setText] = React.useState("");
  // A box the page took and then changed or flags: said plainly, until you move on.
  const [problem, setProblem] = React.useState<{ label: string; text: string; frameId: number; id: string } | null>(null);
  // "Use all": closed → the list to look over → what it did.
  const [all, setAll] = React.useState<"closed" | "review" | "running">("closed");
  const [did, setDid] = React.useState<{ filled: string[]; missed: string[] } | null>(null);
  React.useEffect(() => {
    setError("");
    setText("");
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
      if (a.type === "skip") move({ type: "next", keys });
      else press(card, a.value);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card, buttons, busy, all, keys, keep]);

  const show = (frameId: number, id: string) => tab.id != null && send({ type: "fillAction", tabId: tab.id, frameId, action: "show", id });

  if (!card && !problem && !did) return null;
  const label = card ? card.need.label : "";
  return (
    <Card className="p-0 ring-primary/40" data-testid="quick-cards">
      <div ref={deckRef} className="flex flex-col gap-2 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-primary">Quick answers</span>
        {card && (
          <div className="flex items-center gap-1">
            <span className="text-xs tabular-nums text-muted-foreground" data-testid="quick-count" aria-live="polite">
              {index + 1} of {cards.length}
            </span>
            <Button variant="ghost" size="icon-sm" aria-label="Previous question" title="Previous" disabled={cards.length < 2} onClick={() => move({ type: "prev", keys })}>
              <ChevronLeft />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Next question" title="Next (→)" disabled={cards.length < 2} onClick={() => move({ type: "next", keys })}>
              <ChevronRight />
            </Button>
          </div>
        )}
      </div>

      {problem && (
        <div className="flex flex-col gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs" data-testid="quick-problem" role="status">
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
        <div className="flex flex-col gap-2" data-testid="quick-card" data-card={card.key}>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <ClampText text={label} long={110} className="font-medium" />
              {card.mode === "profile" && <p className="text-xs text-muted-foreground">Not in your profile yet: answered here, it's saved to your profile ({PROFILE_LABELS[card.need.key || ""]}).</p>}
              {card.mode !== "profile" && card.need.required && <p className="text-xs text-muted-foreground">The page requires this one.</p>}
            </div>
            <Button variant="ghost" size="icon-sm" aria-label={`Show ${label} on the page`} title="Show on the page" onClick={() => show(card.need.frameId, card.need.id)}>
              <LocateFixed />
            </Button>
          </div>

          {card.choices.length > 0 && card.choices.length <= TAP_MAX && (
            <div role="group" aria-label={`Choices for ${label}`} className={cn("grid gap-1.5", card.choices.every((c) => c.length <= 18) ? "grid-cols-2" : "grid-cols-1")}>
              {card.choices.map((c, i) => {
                const marked = c === card.pick;
                return (
                  <Button
                    key={c}
                    variant="outline"
                    busy={busy === c}
                    disabled={busy !== null}
                    data-suggested={marked ? "true" : undefined}
                    onClick={() => press(card, c)}
                    className={cn("h-auto min-h-11 justify-start gap-2 whitespace-normal break-words py-2 text-left", marked && "border-primary bg-primary/10 ring-1 ring-primary")}
                  >
                    <kbd aria-hidden className="shrink-0 rounded border px-1 text-[10px] text-muted-foreground">
                      {i + 1}
                    </kbd>
                    <span className="min-w-0 flex-1">{c}</span>
                    {marked && <Sparkles aria-label="Suggested" className="size-3.5 shrink-0 text-primary" />}
                  </Button>
                );
              })}
            </div>
          )}
          {card.choices.length > TAP_MAX && (
            <>
              {card.pick && (
                <Button variant="outline" busy={busy === card.pick} disabled={busy !== null} data-suggested="true" onClick={() => press(card, card.pick!)} className="h-auto min-h-11 justify-start gap-2 whitespace-normal break-words border-primary bg-primary/10 py-2 text-left ring-1 ring-primary">
                  <Sparkles aria-hidden className="size-3.5 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1">{card.pick}</span>
                </Button>
              )}
              <ChoicePicker key={card.key} options={card.choices} label={label} onPick={(v) => press(card, v)} />
            </>
          )}
          {card.choices.length === 0 && (
            <form
              className="flex gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (text.trim()) press(card, text.trim(), true);
              }}
            >
              <Input aria-label={`Answer for ${label}`} placeholder="Type your answer, then Enter" value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} className="flex-1" />
              <Button type="submit" size="sm" className="min-h-11" busy={busy !== null && busy === text.trim()} disabled={!text.trim() || busy !== null}>
                Fill
              </Button>
            </form>
          )}

          {card.hint && (
            <p className="break-words text-xs text-muted-foreground" data-testid="quick-hint">
              {hintLine(card.hint, !!card.pick)}
              {card.hint.how === "kept" && card.choices.length > 0 && !card.pick && ": none of these choices says exactly that. Tap the one that means it."}
            </p>
          )}
          {card.choices.length === 0 && card.pick && (
            <Button variant="outline" busy={busy === card.pick} disabled={busy !== null} data-testid="quick-use" data-suggested="true" onClick={() => press(card, card.pick!, true)} className="h-auto min-h-11 justify-start whitespace-normal break-words border-primary bg-primary/10 py-2 text-left ring-1 ring-primary">
              Use “{card.pick}”
            </Button>
          )}
          {error && (
            <p className="break-words text-xs text-destructive" data-testid="quick-error" role="alert">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between gap-3 text-xs">
            {card.mode === "profile" ? (
              <span className="text-muted-foreground">Saved to your profile</span>
            ) : (
              <label className="flex cursor-pointer items-center gap-2">
                <Switch checked={keep} label="Save for next time" onCheckedChange={setKeep} />
                <span>Save for next time</span>
              </label>
            )}
            <Button variant="ghost" size="sm" disabled={cards.length < 2 || busy !== null} onClick={() => move({ type: "next", keys })} data-testid="quick-skip">
              Skip
              <ChevronRight />
            </Button>
          </div>
        </div>
      )}

      {sure.length >= 2 && all === "closed" && (
        <Button variant="outline" size="sm" className="min-h-11" onClick={() => setAll("review")} data-testid="quick-use-all">
          <Sparkles />
          Use all {sure.length} suggestions
        </Button>
      )}
      {all !== "closed" && (
        <div className="flex flex-col gap-1.5 rounded-md border p-2 text-xs" data-testid="quick-all-review">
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
            <p className="break-words text-emerald-700 dark:text-emerald-300">
              Filled {did.filled.length}: {did.filled.join("; ")}. Nothing was submitted.
            </p>
          )}
          {did.missed.length > 0 && <p className="break-words text-destructive">Check {did.missed.length === 1 ? "this one" : "these"} on the page: {did.missed.join("; ")}.</p>}
          <button type="button" className="cursor-pointer self-start text-primary underline underline-offset-2" onClick={() => setDid(null)}>
            OK
          </button>
        </div>
      )}

      {/* Quiet, once, and only when there are new questions a suggestion could help with. */}
      {boost === false && asking.length > 0 && (
        <p className="text-[11px] text-muted-foreground" data-testid="quick-boost-off">
          Want suggestions for new questions?{" "}
          <button type="button" className="cursor-pointer text-primary underline underline-offset-2" onClick={() => appUrl() && chrome.tabs.create({ url: `${appUrl().replace(/\/+$/, "")}/me/ai` })}>
            Turn on Smart boost
          </button>
        </p>
      )}
      </div>
    </Card>
  );
}
