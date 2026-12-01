/**
 * Remove with an Undo (spec 050): the item leaves the list at once and a
 * toast offers Undo; the real delete runs only when the toast goes away
 * unpressed. Nothing is deleted and put back, so Undo loses nothing (a saved
 * job keeps its stage, notes and emails).
 */
import { useState } from "react";
import { toast } from "sonner";
import { errorText } from "@/components/scout/errorText";

/** How long Undo is offered. */
export const UNDO_MS = 6000;

export function useUndoRemove(
  remove: (id: string) => Promise<unknown>,
  failText = "Couldn't remove it",
) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const show = (id: string) =>
    setHidden((s) => {
      const n = new Set(s);
      n.delete(id);
      return n;
    });

  const removeWithUndo = (id: string, text: string) => {
    setHidden((s) => new Set(s).add(id));
    let settled = false;
    const commit = () => {
      if (settled) return;
      settled = true;
      remove(id).catch((e: unknown) => {
        show(id);
        toast.error(errorText(e, failText));
      });
    };
    toast(text, {
      duration: UNDO_MS,
      action: {
        label: "Undo",
        onClick: () => {
          settled = true;
          show(id);
        },
      },
      onAutoClose: commit,
      onDismiss: commit,
    });
  };

  return { hidden, removeWithUndo };
}
