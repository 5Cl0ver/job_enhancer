/**
 * Remove with an Undo (spec 050): the item leaves the list at once and a
 * toast offers Undo; the real delete runs only when the toast goes away
 * unpressed. Nothing is deleted and put back, so Undo loses nothing (a saved
 * job keeps its stage, notes and emails).
 *
 * What's waiting lives outside any one page, so a job removed on its own page
 * stays hidden in My Jobs too, and a tab closed (or put away on a phone)
 * inside the Undo window still deletes: the waiting removes go out then as
 * keepalive requests.
 */
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { errorText } from "@/components/scout/errorText";
import { getAccessToken, sendOnExit } from "@/lib/api";

/** How long Undo is offered. */
export const UNDO_MS = 6000;

/** What a list removes: saved jobs, saved searches. */
export type UndoScope = "saved-jobs" | "saved-searches";

interface Waiting {
  /** The API path that deletes it, for the keepalive on the way out. */
  path: string;
  token: string | null;
  toastId: string | number | undefined;
  /** The normal delete, through the list's own mutation. */
  commit: () => void;
}

const EMPTY: ReadonlySet<string> = new Set();
const hidden = new Map<UndoScope, ReadonlySet<string>>();
const waiting = new Map<string, Waiting>();
const listeners = new Set<() => void>();

const key = (scope: UndoScope, id: string) => `${scope}:${id}`;

function setHidden(scope: UndoScope, id: string, on: boolean) {
  const now = hidden.get(scope) ?? EMPTY;
  if (now.has(id) === on) return;
  const next = new Set(now);
  if (on) next.add(id);
  else next.delete(id);
  hidden.set(scope, next);
  listeners.forEach((l) => l());
}

/** The tab is going away: send every waiting remove now. */
export function flushWaitingRemoves() {
  const all = [...waiting.values()];
  // Cleared first: the toasts closing below must not send them twice.
  waiting.clear();
  for (const w of all) {
    sendOnExit(w.path, "DELETE", w.token);
    toast.dismiss(w.toastId);
  }
}

let watching = false;
function watchExit() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  window.addEventListener("pagehide", flushWaitingRemoves);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushWaitingRemoves();
  });
}

/** For tests: forget everything waiting and hidden. */
export function resetUndoRemoves() {
  waiting.clear();
  hidden.clear();
  listeners.forEach((l) => l());
}

export function useUndoRemove({
  scope,
  path,
  remove,
  failText = "Couldn't remove it",
}: {
  scope: UndoScope;
  /** The DELETE path for one item (used if the tab closes first). */
  path: (id: string) => string;
  /** The normal delete (the list's own mutation, with its cache updates). */
  remove: (id: string) => Promise<unknown>;
  failText?: string;
}) {
  const shown = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => hidden.get(scope) ?? EMPTY,
  );

  /** Undo: back in the list, nothing sent. */
  const undoRemove = (id: string) => {
    const w = waiting.get(key(scope, id));
    if (w) {
      waiting.delete(key(scope, id));
      toast.dismiss(w.toastId);
    }
    setHidden(scope, id, false);
  };

  const removeWithUndo = (id: string, text: string) => {
    watchExit();
    const k = key(scope, id);
    if (waiting.has(k)) return;
    setHidden(scope, id, true);
    const w: Waiting = {
      path: path(id),
      token: null,
      toastId: undefined,
      commit: () => {
        // Undone, or already sent on the way out.
        if (waiting.get(k) !== w) return;
        waiting.delete(k);
        remove(id).catch((e: unknown) => {
          setHidden(scope, id, false);
          toast.error(errorText(e, failText));
        });
      },
    };
    waiting.set(k, w);
    // Read now: a closing tab has no time to wait for it.
    void Promise.resolve()
      .then(() => getAccessToken())
      .then((t) => {
        w.token = t;
      })
      .catch(() => {});
    w.toastId = toast(text, {
      duration: UNDO_MS,
      action: { label: "Undo", onClick: () => undoRemove(id) },
      onAutoClose: w.commit,
      onDismiss: w.commit,
    });
  };

  return { hidden: shown, removeWithUndo, undoRemove };
}
