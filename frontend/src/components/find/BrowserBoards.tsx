/**
 * "Job boards in your browser" (spec 082 US1): the optional extra. Indeed,
 * ZipRecruiter and LinkedIn don't allow automatic reading; Job Catcher can
 * read them in the user's own Chrome, slowly, only while the computer is on.
 * Off by default, one switch for the account (GET/PATCH /v1/me/smart-boost,
 * `browser_boards`); each bot keeps its own board choices for when it's on.
 *
 * BoardsNote is the one-time note for accounts whose bots used the boards
 * before they went off for everyone (`browser_boards_notice`).
 */
import { X } from "lucide-react";
import { toast } from "sonner";
import { InstantSwitch, StatusChip } from "@/components/kit";
import { errorText } from "@/components/scout/errorText";
import { useSetBrowserBoards, useSmartBoost } from "@/hooks/useSmartBoost";

export const BOARDS_ID = "browser-boards";

/** Bring the extra's card into view (and focus its switch). */
export function showBoards() {
  const card = document.getElementById(BOARDS_ID);
  card?.scrollIntoView({ behavior: "smooth", block: "center" });
  card
    ?.querySelector<HTMLElement>("[role=switch]")
    ?.focus({ preventScroll: true });
}

export function BrowserBoards() {
  const { data } = useSmartBoost();
  const set = useSetBrowserBoards();
  if (!data) return null;
  const on = !!data.browser_boards;
  return (
    <section
      id={BOARDS_ID}
      aria-label="Job boards in your browser"
      className="scroll-mt-20 space-y-3 rounded-card border bg-card p-4 md:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <h2 className="text-[17px] font-semibold">
            Job boards in your browser
          </h2>
          <div className="flex flex-wrap gap-1.5">
            <StatusChip tone="needs">Needs your computer</StatusChip>
            <StatusChip tone="neutral">Your choice</StatusChip>
          </div>
        </div>
        <InstantSwitch
          checked={on}
          label="Job boards in your browser"
          onSave={(next) => set.mutateAsync({ browser_boards: next })}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        {
          "Job Catcher reads Indeed, ZipRecruiter and LinkedIn in Chrome on your computer, slowly, as you. These sites don't allow automatic reading and may ask you to prove you're human. Only works while your computer is on."
        }
      </p>
      {on && (
        <p className="text-sm text-muted-foreground">
          Each bot chooses its boards in Edit. If one asks you to confirm
          it&rsquo;s you, its bot card shows what to do; the other sources keep
          going.
        </p>
      )}
    </section>
  );
}

export function BoardsNote() {
  const { data } = useSmartBoost();
  const set = useSetBrowserBoards();
  if (!data?.browser_boards_notice) return null;
  return (
    <div
      role="status"
      aria-label="Job boards note"
      className="flex items-start gap-3 rounded-card bg-needs-soft px-4 py-3 text-sm"
    >
      <p className="min-w-0 flex-1">
        Job boards in your browser are now off.{" "}
        <button
          type="button"
          className="font-medium underline underline-offset-2"
          onClick={showBoards}
        >
          Turn them back on here.
        </button>
      </p>
      <button
        type="button"
        aria-label="Dismiss note"
        className="-m-1.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-black/5 pointer-coarse:h-11 pointer-coarse:w-11"
        disabled={set.isPending}
        onClick={() =>
          set.mutate(
            { browser_boards_notice: false },
            {
              onError: (e) =>
                toast.error(
                  errorText(e, "Couldn't close the note. Try again."),
                ),
            },
          )
        }
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}
