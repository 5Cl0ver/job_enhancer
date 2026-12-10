/**
 * One Save per page (spec 061 kit, 051 FR-012). A page wraps its typed
 * settings in <SaveScope>; each part (a card with typed fields) tells the
 * scope whether it has changes, how to save them and how to throw them away
 * (`useSavePart`). The page then shows ONE SaveBar, only while something
 * changed, with Save and Discard. Leaving the page with changes asks first
 * (closing the tab too, through the SaveBar).
 *
 * A card used outside a scope (Welcome, a sheet) gets `false` back from
 * `useSavePart` and keeps its own Save button.
 */
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { UNSAFE_DataRouterContext, useBlocker } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SaveBar } from "./SaveBar";
import { SavedTick } from "./InstantSwitch";

export interface SavePart {
  /** Something typed here isn't saved yet. */
  dirty: boolean;
  /** Saves this part's changes; throws (with a plain message) when it can't. */
  save: () => Promise<unknown>;
  /** Puts back what's saved. */
  discard: () => void;
}

interface Scope {
  report: (id: string, part: SavePart | null) => void;
}

const ScopeContext = createContext<Scope | null>(null);

/** Joins a part to the page's one Save bar. True when it did (so the card
 * hides its own Save button); false outside a SaveScope. */
export function useSavePart(part: SavePart): boolean {
  const scope = useContext(ScopeContext);
  const id = useId();
  const latest = useRef(part);
  latest.current = part;
  // Stable functions that always call the card's latest ones.
  const stable = useMemo<Omit<SavePart, "dirty">>(
    () => ({ save: () => latest.current.save(), discard: () => latest.current.discard() }),
    [],
  );
  useEffect(() => {
    scope?.report(id, { dirty: part.dirty, ...stable });
  }, [scope, id, part.dirty, stable]);
  useEffect(() => () => scope?.report(id, null), [scope, id]);
  return scope !== null;
}

/** "Saved ✓" shows this long after a save. */
const SAVED_MS = 2500;

export function SaveScope({ children }: { children: React.ReactNode }) {
  const [parts, setParts] = useState<Record<string, SavePart>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const report = useCallback((id: string, part: SavePart | null) => {
    setParts((all) => {
      if (part === null) {
        if (!(id in all)) return all;
        const next = { ...all };
        delete next[id];
        return next;
      }
      const was = all[id];
      if (was && was.dirty === part.dirty && was.save === part.save) return all;
      return { ...all, [id]: part };
    });
  }, []);
  const scope = useMemo(() => ({ report }), [report]);

  const dirtyParts = Object.values(parts).filter((p) => p.dirty);
  const dirty = dirtyParts.length > 0;
  useEffect(() => {
    if (dirty) setSaved(false);
  }, [dirty]);
  useEffect(() => {
    if (!saved) return;
    const t = window.setTimeout(() => setSaved(false), SAVED_MS);
    return () => window.clearTimeout(t);
  }, [saved]);

  async function saveAll() {
    setSaving(true);
    setError(null);
    // All at once, each with what is typed now: one part's save refreshing
    // shared data never wipes another part's typing first.
    const results = await Promise.allSettled(dirtyParts.map((p) => p.save()));
    setSaving(false);
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) {
      const why = failed.reason instanceof Error && failed.reason.message ? failed.reason.message : "";
      setError(`Couldn't save. ${why || "Try again."}`.trim());
    } else {
      setSaved(true);
    }
  }

  function discardAll() {
    setError(null);
    for (const p of dirtyParts) p.discard();
  }

  return (
    <ScopeContext.Provider value={scope}>
      {children}
      <SaveBar dirty={dirty} saving={saving} error={error} onSave={saveAll} onDiscard={discardAll} />
      {saved && !dirty && <SavedTick className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-40 rounded-full border bg-raised px-3 py-1.5 shadow-md md:bottom-6" />}
      <LeaveGuard dirty={dirty} />
    </ScopeContext.Provider>
  );
}

/** Asks before leaving for another page with changes not saved. Only in the
 * app's data router (tests with a plain MemoryRouter skip it). */
function LeaveGuard({ dirty }: { dirty: boolean }) {
  const dataRouter = useContext(UNSAFE_DataRouterContext);
  return dataRouter ? <BlockingGuard dirty={dirty} /> : null;
}

function BlockingGuard({ dirty }: { dirty: boolean }) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  const open = blocker.state === "blocked";
  return (
    <Dialog open={open} onOpenChange={(o) => !o && blocker.reset?.()}>
      <DialogContent className="max-w-sm">
        <DialogTitle>Leave without saving?</DialogTitle>
        <DialogDescription>The changes you typed on this page will be lost.</DialogDescription>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={() => blocker.reset?.()}>
            Stay
          </Button>
          <Button variant="destructive" onClick={() => blocker.proceed?.()}>
            Leave
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
