// How Job Catcher moves through a multi-step application (spec 085, the
// owner's 2026-12-16 request): the user's choice, kept in chrome.storage.sync
// (`je_step_mode`, src/autofill/stepMode.js).
//   - StepModeAsk: asked once, the first time a fill lands on a multi-step
//     application and nothing is chosen yet (until then: one page at a time).
//   - StepModeChoice: the choice itself (Settings, and under This page).
//   - NextPage: One page at a time's big "Next page" button, why it isn't
//     there yet, or "Review page reached" — and under it the application's
//     review (086 C, views/Review.tsx): the whole list at the review stop,
//     else a "Review this application" button.
// Self-contained: each reads the setting itself and follows its changes.
import * as React from "react";
import { ArrowRight } from "lucide-react";
import { Alert, Button, Card, InfoBubble, Muted } from "@/ui";
import { send } from "@/lib/chrome";
import { HELP } from "@/lib/help";
import { UPDATE_TO_FILL } from "@/lib/update";
import { cn } from "@/lib/utils";
import type { FillStatus, NextPage as NextPageState } from "@/lib/store";
import { ReviewArea } from "@/views/Review";
import { OLD_KEEP_GOING_KEY, STEP_MODE_KEY, chosenStepMode, saveStepMode } from "../../../src/autofill/stepMode.js";

export type StepMode = "page" | "whole";

export const MODES: { value: StepMode; title: string; says: string }[] = [
  {
    value: "page",
    title: "One page at a time",
    says: "Job Catcher fills a page, then waits. You press Next page here when you're ready.",
  },
  {
    value: "whole",
    title: "The whole application",
    says: "Job Catcher fills each page and presses Next for you, up to the review page. It never presses Submit.",
  },
];

/** The choice (null: not chosen yet), whether Super autofill is on, and a setter. undefined: not read yet. */
export function useStepMode(): { mode: StepMode | null | undefined; superOn: boolean; choose: (m: StepMode) => Promise<void> } {
  const [mode, setMode] = React.useState<StepMode | null | undefined>(undefined);
  const [superOn, setSuperOn] = React.useState(true);
  React.useEffect(() => {
    let live = true;
    const read = () =>
      chrome.storage.sync
        .get([STEP_MODE_KEY, OLD_KEEP_GOING_KEY, "je_super"])
        .then((got) => {
          if (!live) return;
          setMode(chosenStepMode(got) as StepMode | null);
          setSuperOn(got.je_super !== false);
        })
        .catch(() => live && setMode(null));
    read();
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "sync" && (STEP_MODE_KEY in changes || OLD_KEEP_GOING_KEY in changes || "je_super" in changes)) read();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, []);
  const choose = React.useCallback(async (m: StepMode) => {
    setMode(m);
    await saveStepMode(chrome.storage.sync, m).catch(() => {});
  }, []);
  return { mode, superOn, choose };
}

/**
 * Asked once (085): the first fill on a multi-step application with nothing
 * chosen yet. Until a pick, Job Catcher goes one page at a time.
 */
export function StepModeAsk() {
  const { mode, choose } = useStepMode();
  if (mode !== null) return null;
  return (
    <Card className="flex flex-col gap-2 border-primary/50" data-testid="step-mode-ask">
      <p className="text-sm font-medium">How should Job Catcher move through applications?</p>
      <div className="grid grid-cols-1 gap-1.5">
        <Button variant="outline" className="h-auto min-h-11 justify-start whitespace-normal py-2 text-left" onClick={() => choose("page")}>
          One page at a time — I press Next
        </Button>
        <Button variant="outline" className="h-auto min-h-11 justify-start whitespace-normal py-2 text-left" onClick={() => choose("whole")}>
          The whole application, up to the review page
        </Button>
      </div>
      <Muted>You can change this any time in Settings.</Muted>
    </Card>
  );
}

/**
 * The choice, radio-style: each with one plain sentence. `compact` (under
 * This page): the titles only, and one line for what's chosen.
 */
export function StepModeChoice({ compact = false }: { compact?: boolean }) {
  const { mode, superOn, choose } = useStepMode();
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const value: StepMode = mode || "page";
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = MODES.findIndex((m) => m.value === value);
    const next = (i + step + MODES.length) % MODES.length;
    choose(MODES[next].value);
    refs.current[next]?.focus();
  };
  const line =
    mode === undefined
      ? ""
      : mode === null
        ? "Not chosen yet: one page at a time until you pick."
        : mode === "whole" && !superOn
          ? "Works only while Super autofill is on. Until then you get a Next page button."
          : mode === "whole"
            ? "Presses Next for you and stops at the review page. Never presses Submit."
            : "You press Next page here for each page. Never presses Submit.";
  return (
    <div className="flex flex-col gap-1.5 text-xs" data-testid="step-mode-choice">
      {compact && (
        <div className="flex flex-wrap items-center gap-1">
          <b className="font-medium">Moving through pages</b>
          <InfoBubble help={HELP.stepMode} />
        </div>
      )}
      <div role="radiogroup" aria-label="How Job Catcher moves through applications" onKeyDown={onKeyDown} className="grid grid-cols-1 gap-1.5">
        {MODES.map((m, i) => {
          const on = mode != null && value === m.value;
          return (
            <button
              key={m.value}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={value === m.value ? 0 : -1}
              onClick={() => choose(m.value)}
              className={cn(
                "flex min-h-11 w-full cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                on ? "border-primary bg-accent" : "border-input hover:bg-accent/60",
              )}
            >
              <span
                aria-hidden
                className={cn("mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full border", on ? "border-primary" : "border-input")}
              >
                {on && <span className="size-2 rounded-full bg-primary" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{m.title}</span>
                {!compact && <span className="block text-muted-foreground">{m.says}</span>}
              </span>
            </button>
          );
        })}
      </div>
      {line && (
        <span className="block text-muted-foreground" data-testid={compact ? "keep-going-line" : "step-mode-line"}>
          {line}
        </span>
      )}
    </div>
  );
}

/** Settings' card: the same choice, with a sentence each. */
export function StepModeSetting() {
  return (
    <Card className="flex flex-col gap-2" data-testid="step-mode-setting">
      <Muted className="font-medium uppercase tracking-wide">Moving through pages</Muted>
      <StepModeChoice />
    </Card>
  );
}

/** Why the Next page button isn't there yet, in plain words. */
export function nextWhy(next: Pick<NextPageState, "why" | "need">): string {
  switch (next.why) {
    case "needs_you": {
      const n = next.need || 0;
      return n > 1 ? `${n} boxes need you first.` : n === 1 ? "1 box needs you first." : "A box needs you first.";
    }
    case "user_busy":
      return "You're working on the page. Next page comes back when you stop.";
    case "error":
      return "The page shows an error. Fix it on the page first.";
    case "sign_in":
      return "A sign-in, account or check page: do this one yourself.";
    case "no_change":
      return "Next didn't move the page. Check the page, then try again.";
    default:
      return "No clear Next button here. Continue on the page yourself.";
  }
}

/** What a refused press says (beyond what the page's line already shows). */
function refusedSays(why: string | undefined): string {
  if (why === "busy") return "Job Catcher is still filling. Try again in a moment.";
  if (why === "run") return "Not while Apply for me or Apply with Claude runs this application.";
  if (why === "update") return UPDATE_TO_FILL;
  if (why === "review") return "Review page reached: check everything and press Submit yourself.";
  return nextWhy({ why: why as NextPageState["why"] });
}

/**
 * One page at a time (085): under the fill's line, the big "Next page"
 * button when the step is ready, why not, or the review page. The press is
 * the user's own; the page's Next is pressed with the same safe picker as
 * Keep going, then the next page fills.
 */
export function NextPage({
  next,
  tabId,
  filling,
  going,
  reviewPage = false,
}: {
  next: NextPageState | null | undefined;
  tabId: number | null;
  filling: boolean;
  /** Keep going's stop (the whole application): at "review", the review list shows open (086 C). */
  going?: FillStatus["going"];
  /** The tab shows a "Review your application" page (spec 056). */
  reviewPage?: boolean;
}) {
  const [busy, setBusy] = React.useState(false);
  const [said, setSaid] = React.useState("");
  React.useEffect(() => setSaid(""), [next?.ready, next?.why, next?.review]);
  if (tabId == null || (filling && !busy)) return null;
  // 086 C: every box of every page and where it came from; open at the review stop.
  const review = <ReviewArea tabId={tabId} stop={going?.stopped === "review" || !!next?.review || reviewPage} />;
  if (!next) return review;
  if (next.review) {
    return (
      <>
        <div data-testid="next-page-review">
          <Alert tone="success">Review page reached: check everything and press Submit yourself.</Alert>
        </div>
        {review}
      </>
    );
  }
  if (!next.ready) {
    return (
      <>
        <div data-testid="next-page-why">
          <Alert tone="warning">{nextWhy(next)}</Alert>
        </div>
        {review}
      </>
    );
  }
  async function press() {
    setBusy(true);
    setSaid("");
    const r = await send({ type: "nextPage", tabId, frameId: next?.frameId ?? 0 });
    setBusy(false);
    if (!r?.ok) setSaid(r?.timedOut ? String(r.error || "") : refusedSays(typeof r?.why === "string" ? r.why : undefined));
  }
  return (
    <div className="flex flex-col gap-1.5" data-testid="next-page-area">
      <Button size="lg" className="w-full" onClick={press} busy={busy} disabled={busy} data-testid="next-page">
        {busy ? "Moving to the next page…" : "Next page"}
        {!busy && <ArrowRight />}
      </Button>
      <Muted>Presses the site's own Next, then fills the next page. Never Submit.</Muted>
      {said && (
        <span className="text-xs text-destructive" role="status" data-testid="next-page-note">
          {said}
        </span>
      )}
      {review}
    </div>
  );
}
