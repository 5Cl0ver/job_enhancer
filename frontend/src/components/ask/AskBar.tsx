/**
 * The Ask bar (spec 048 B): talk to your own job bot in plain commands, no
 * AI. Typing shows the closest commands as chips (from your own jobs, bots,
 * résumé types and places); Enter shows a preview of exactly what will
 * happen; anything that changes something needs a Confirm tap.
 *
 * Keys: / focuses it (anywhere outside a text box), ↑ ↓ pick a chip, Enter
 * chooses (and, on a preview that only opens a screen, goes), Esc steps back.
 *
 * `inline`: the phone's Ask sheet (chips and preview in the flow, input at
 * the bottom). Otherwise the computer's bar at the top, with a drop-down.
 */
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { MessageSquare } from "lucide-react";
import { AskPreview } from "@/components/ask/AskPreview";
import { useAskData } from "@/hooks/useAssistant";
import { chipParts, commandKey, parse, phrase, routeFor, suggest, type Command } from "@/lib/ask";
import { cn } from "@/lib/utils";

function typingSomewhere(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el as HTMLElement).isContentEditable;
}

export function AskBar({
  inline = false,
  slashKey = false,
  autoFocus = false,
  onClose,
  escapeRef,
}: {
  inline?: boolean;
  /** In a sheet: the sheet's Esc calls this first; true = stepped back
   * (keep the sheet open), false = nothing left (close it). */
  escapeRef?: React.MutableRefObject<(() => boolean) | null>;
  /** Listen for "/" to focus (one bar per screen does). */
  slashKey?: boolean;
  autoFocus?: boolean;
  /** Called when the bar is done (a screen opened, or Esc on an empty bar). */
  onClose?: () => void;
}) {
  const data = useAskData();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(inline);
  const [active, setActive] = useState(-1);
  const [preview, setPreview] = useState<Command | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [choices, setChoices] = useState<Command[] | null>(null);

  // The chips follow the typing a beat behind, so a long list of jobs never
  // slows the box itself down.
  const typed = useDeferredValue(text);
  const chips = useMemo(() => choices ?? suggest(typed, data), [choices, typed, data]);

  const reset = () => {
    setText("");
    setPreview(null);
    setMessage(null);
    setChoices(null);
    setActive(-1);
  };
  const done = () => {
    reset();
    if (!inline) setOpen(false);
    input.current?.blur();
    onClose?.();
  };

  // A new page: start fresh.
  useEffect(() => {
    setText("");
    setPreview(null);
    setMessage(null);
    setChoices(null);
    setActive(-1);
    if (!inline) setOpen(false);
  }, [pathname, inline]);

  // "/" focuses the bar.
  useEffect(() => {
    if (!slashKey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (typingSomewhere(document.activeElement)) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [slashKey]);

  // A click outside the computer's bar closes its drop-down.
  useEffect(() => {
    if (inline || !open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) {
        setOpen(false);
        setActive(-1);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [inline, open]);

  const choose = (c: Command) => {
    setText(phrase(c));
    setPreview(c);
    setMessage(null);
    setChoices(null);
    setActive(-1);
    setOpen(true);
  };

  const submit = () => {
    if (preview) {
      // A preview that only opens a screen: Enter goes. Changes need a tap.
      const to = routeFor(preview);
      if (to) {
        navigate(to);
        done();
      }
      return;
    }
    // What's in the box right now (the last key typed included), not the
    // last render's state.
    const got = parse(input.current?.value ?? text, data);
    if (got.command) choose(got.command);
    else {
      setMessage(got.message ?? null);
      setChoices(got.choices);
      setActive(-1);
      setOpen(true);
    }
  };

  /** Esc's step back: the preview or message, then the text. False when
   * there's nothing left to step back from. */
  const stepBack = (): boolean => {
    if (preview || message) {
      setPreview(null);
      setMessage(null);
      setChoices(null);
      setActive(-1);
      return true;
    }
    if (text) {
      setText("");
      setActive(-1);
      return true;
    }
    return false;
  };
  // The sheet asks this on Esc (after every render: it reads the latest state).
  useEffect(() => {
    if (escapeRef) escapeRef.current = stepBack;
  });

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const showingChips = open && !preview && chips.length > 0;
    if (e.key === "ArrowDown" && showingChips) {
      e.preventDefault();
      setActive((i) => (i + 1) % chips.length);
    } else if (e.key === "ArrowUp" && showingChips) {
      e.preventDefault();
      setActive((i) => (i <= 0 ? chips.length - 1 : i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (showingChips && active >= 0 && chips[active]) choose(chips[active]);
      else submit();
    } else if (e.key === "Escape") {
      // In the phone's sheet the sheet's own Esc handler steps back first
      // (escapeRef); here only the computer's bar handles it.
      if (escapeRef) return;
      e.preventDefault();
      if (!stepBack()) done();
    }
  };

  const panel = open && (preview || message || chips.length > 0);
  const showingList = !!panel && !preview;
  const optionId = (i: number) => `${listId}-opt-${i}`;
  const body = panel ? (
    <div className="min-w-0 space-y-2">
      {preview ? (
        <AskPreview command={preview} onDone={done} />
      ) : (
        <>
          {message && <p className="px-1 text-sm text-muted-foreground">{message}</p>}
          <ul id={listId} role="listbox" aria-label="Commands" className="flex min-w-0 flex-wrap gap-2">
            {chips.map((c, i) => {
              const { main, detail } = chipParts(c);
              return (
                <li
                  key={commandKey(c)}
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === active}
                  className="min-w-0 max-w-full"
                >
                  <button
                    type="button"
                    // Keep the focus in the box, so keys still work after a tap.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(c)}
                    aria-label={phrase(c)}
                    title={phrase(c)}
                    className={cn(
                      "flex min-w-0 max-w-full items-baseline gap-1 rounded-full border px-3 py-1.5 text-left text-sm transition-colors pointer-coarse:py-2",
                      i === active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "bg-background hover:bg-accent",
                    )}
                  >
                    {/* The job's title gives way first; what tells two jobs
                        apart (company, place or day) stays in view. */}
                    <span className="min-w-[4ch] truncate">{main}</span>
                    {detail && (
                      <span
                        data-testid="chip-detail"
                        className={cn(
                          "min-w-0 shrink-[0.01] truncate",
                          i === active ? "text-primary-foreground/80" : "text-muted-foreground",
                        )}
                      >
                        {detail}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  ) : null;

  const field = (
    <div className="relative flex min-w-0 items-center">
      <MessageSquare className="pointer-events-none absolute left-3 h-4 w-4 text-muted-foreground" aria-hidden />
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-label="Ask"
        aria-expanded={showingList}
        aria-controls={showingList ? listId : undefined}
        aria-activedescendant={showingList && active >= 0 && active < chips.length ? optionId(active) : undefined}
        aria-autocomplete="list"
        autoFocus={autoFocus}
        autoComplete="off"
        enterKeyHint="go"
        value={text}
        placeholder={inline ? "Ask: what needs me?" : "Ask: run my bot, apply to…  ( / )"}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setPreview(null);
          setMessage(null);
          setChoices(null);
          setActive(-1);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        className="h-10 w-full min-w-0 rounded-full border bg-background pl-9 pr-4 text-base outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring md:text-sm pointer-coarse:h-12"
      />
    </div>
  );

  if (inline) {
    return (
      <div ref={box} className="flex min-w-0 flex-col gap-3">
        {body}
        {field}
      </div>
    );
  }
  return (
    <div ref={box} className="relative w-full max-w-xl">
      {field}
      {panel && (
        <div className="absolute inset-x-0 top-full z-40 mt-2 rounded-xl border bg-popover p-3 shadow-lg">
          {body}
        </div>
      )}
    </div>
  );
}
