/**
 * Sorting a run's results (spec 046 E, FR-027). On a phone: a card stack —
 * swipe right to save (into My Jobs or a folder), left to skip with a reason
 * chip. On a computer: a list with Save / Skip buttons, and K / S keys for
 * the selected job (↑ ↓ to move). Every card shows its score, "why" chips
 * from the score's parts, soft flags, freshness, and the other sources that
 * listed it. Skip reasons teach the bot (offers, no AI).
 */
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ExternalLink, Heart, X } from "lucide-react";
import { toast } from "sonner";
import { AiNote } from "@/components/bots/AiNote";
import { ScoreRing } from "@/components/bots/BotBits";
import { FolderSelect, OWN, type Where, whereBody } from "@/components/scout/FolderSelect";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useIsPhone } from "@/hooks/useIsPhone";
import { savedToast } from "@/hooks/useSaveWithUndo";
import { useFindings, usePassFinding, useSaveFinding, useUnsaveFinding } from "@/hooks/useScout";
import { useSwipe } from "@/hooks/useSwipe";
import { freshness, siteLabel, SKIP_REASONS, whyChips } from "@/lib/bots";
import type { FindingItem } from "@/lib/scout";
import { cn } from "@/lib/utils";

function JobFace({ f, stack = false }: { f: FindingItem; stack?: boolean }) {
  const chips = whyChips(f);
  const fresh = freshness(f);
  return (
    <div className="space-y-2">
      <div className="flex items-start gap-3">
        <ScoreRing score={f.fit} />
        <div className="min-w-0 flex-1">
          {/* In the stack, two lines kept for the title either way, so
              the buttons don't jump when the next title wraps. */}
          <h3 className={cn("font-semibold leading-snug", stack && "line-clamp-2 min-h-[2lh] break-words")} title={f.title}>
            {f.title}
          </h3>
          <p className={cn("text-sm text-muted-foreground", stack && "truncate")}>
            {f.company}
            {f.location ? ` · ${f.location}` : ""}
          </p>
        </div>
      </div>
      {chips.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Why">
          {chips.map((c) => (
            <li
              key={c.text}
              className={cn(
                "rounded-full px-2 py-0.5 text-xs",
                c.plus
                  ? "bg-done-soft text-done"
                  : "bg-needs-soft text-needs",
              )}
            >
              {c.plus ? "+" : "−"} {c.text}
            </li>
          ))}
        </ul>
      )}
      <AiNote note={f.ai_note} />
      <div className="space-y-0.5 text-xs text-muted-foreground">
        {fresh.map((line) => (
          <p key={line}>{line}</p>
        ))}
        {f.also_on && f.also_on.length > 0 && (
          <p>Also on {f.also_on.map(siteLabel).join(", ")}</p>
        )}
        {f.attribution && <p>{f.attribution}</p>}
      </div>
      <a
        href={f.url}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
      >
        Open posting <ExternalLink className="h-3.5 w-3.5" aria-hidden />
      </a>
    </div>
  );
}

function ReasonChips({
  onPick,
  onCancel,
}: {
  onPick: (reason: string | undefined) => void;
  onCancel: () => void;
}) {
  return (
    <div role="group" aria-label="Why skip?" className="space-y-2">
      <p className="text-sm font-medium">Why skip? (helps the bot learn)</p>
      <div className="flex flex-wrap gap-1.5">
        {SKIP_REASONS.map((r) => (
          <Button key={r.value} size="sm" variant="outline" onClick={() => onPick(r.value)}>
            {r.label}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={() => onPick(undefined)}>
          Just skip
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** The one toast a results list shows at a time (069 A). */
const RESULT_TOAST = "bot-result";

/** Save / skip with the mutations, removing the job from view at once. */
function useTriage(where: Where) {
  const navigate = useNavigate();
  const save = useSaveFinding();
  const unsave = useUnsaveFinding();
  const pass = usePassFinding();
  const [gone, setGone] = useState<Set<string>>(new Set());
  const hide = (id: string) => setGone((s) => new Set(s).add(id));
  const unhide = (id: string) =>
    setGone((s) => {
      const n = new Set(s);
      n.delete(id);
      return n;
    });
  // Each action waits on its own promise, not on the shared mutation's
  // callbacks: those only fire for the latest call, so a Skip made while an
  // Undo was still out lost the Undo (069 A). One toast id for the list: a
  // new Saved or Skipped replaces the last, so an old one can't resurface.
  const keep = (f: FindingItem) => {
    hide(f.id);
    save
      .mutateAsync({ findingId: f.id, ...whereBody(where) })
      .then((r) =>
        r.already
          ? toast("Already in My Jobs", { id: RESULT_TOAST, description: f.title })
          : savedToast({
              id: RESULT_TOAST,
              folder: r.folder.name,
              listingId: r.job_listing_id,
              title: f.title,
              open: navigate,
              onUndo: () =>
                unsave
                  .mutateAsync(f.id)
                  .then(() => unhide(f.id))
                  .catch((e) => toast.error(errorText(e, "Couldn't undo"))),
            }),
      )
      .catch((e) => {
        unhide(f.id);
        toast.error(errorText(e, "Couldn't save it"));
      });
  };
  const skip = (f: FindingItem, reason?: string) => {
    hide(f.id);
    pass
      .mutateAsync({ id: f.id, reason })
      .then(() =>
        toast("Skipped", {
          id: RESULT_TOAST,
          description: f.title,
          action: {
            label: "Undo",
            onClick: () => {
              // Back on the list at once; hidden again if the undo fails.
              unhide(f.id);
              pass.mutateAsync({ id: f.id, undo: true }).catch((e) => {
                hide(f.id);
                toast.error(errorText(e, "Couldn't undo"));
              });
            },
          },
        }),
      )
      .catch((e) => {
        unhide(f.id);
        toast.error(errorText(e, "Couldn't skip it"));
      });
  };
  return { gone, keep, skip };
}

export function Triage({ runId, folderLabel }: { runId: string; folderLabel: string }) {
  const phone = useIsPhone();
  const { data, isLoading, isError } = useFindings({
    run: runId,
    track: null,
    status: "new",
    sort: "fit",
  });
  const [where, setWhere] = useState<Where>(OWN);
  const t = useTriage(where);
  const items = (data?.items ?? []).filter((f) => !t.gone.has(f.id));

  if (isLoading) return <Skeleton className="h-48 w-full" />;
  if (isError) return <p className="text-sm text-destructive">Couldn't load the results.</p>;
  if (items.length === 0) {
    return (
      <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
        All sorted. New finds land here as the bot works.
      </p>
    );
  }
  return (
    <div className="space-y-4">
      <FolderSelect value={where} onChange={setWhere} ownLabel={folderLabel} label="Folder" />
      {phone ? <Stack items={items} t={t} /> : <List items={items} t={t} />}
    </div>
  );
}

type T = ReturnType<typeof useTriage>;

/** The phone's card stack: the top card follows the finger. Swipe right
 * saves it to My Jobs, left skips it; the Save / Skip buttons below
 * do the same with a tap. */
export function Stack({ items, t }: { items: FindingItem[]; t: T }) {
  const top = items[0];
  const [asking, setAsking] = useState(false);
  const swipe = useSwipe({
    enabled: !asking,
    onRight: () => t.keep(top),
    onLeft: () => setAsking(true),
  });

  useEffect(() => {
    setAsking(false);
  }, [top?.id]);

  const { dx } = swipe;
  return (
    <div className="space-y-3">
      <p className="text-center text-xs text-muted-foreground">
        {items.length} to sort · swipe right to save it to My Jobs, left to skip
      </p>
      <div className="relative">
        {items[1] && (
          <div className="absolute inset-x-2 top-2 h-full rounded-xl border bg-card opacity-60" aria-hidden />
        )}
        <article
          aria-label={top.title}
          data-testid="swipe-card"
          className={cn(
            "relative min-h-64 touch-pan-y select-none rounded-xl border bg-card p-4 shadow-md",
            !swipe.dragging && "transition-transform",
          )}
          style={swipe.style}
          {...swipe.handlers}
        >
          {dx > 30 && (
            <span className="absolute right-3 top-3 rounded bg-done px-2 py-0.5 text-xs font-bold text-background">
              KEEP
            </span>
          )}
          {dx < -30 && (
            <span className="absolute right-3 top-3 rounded bg-muted-foreground px-2 py-0.5 text-xs font-bold text-background">
              SKIP
            </span>
          )}
          <JobFace f={top} stack />
        </article>
      </div>
      {asking ? (
        <ReasonChips
          onPick={(reason) => {
            setAsking(false);
            t.skip(top, reason);
          }}
          onCancel={() => setAsking(false)}
        />
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Button variant="outline" size="lg" className="h-12 pointer-coarse:h-12" onClick={() => setAsking(true)}>
            <X aria-hidden /> Skip
          </Button>
          <Button
            size="lg"
            className="h-12 pointer-coarse:h-12"
            onClick={() => t.keep(top)}
          >
            <Heart aria-hidden /> Save
          </Button>
        </div>
      )}
    </div>
  );
}

/** The computer's list: Save / Skip buttons, K / S on the selected job. */
export function List({ items, t }: { items: FindingItem[]; t: T }) {
  const [sel, setSel] = useState(0);
  const [asking, setAsking] = useState<string | null>(null);
  const at = Math.min(sel, items.length - 1);

  const onKey = useCallback(
    (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const f = items[at];
      if (!f) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        t.keep(f);
      } else if (key === "s") {
        e.preventDefault();
        setAsking(f.id);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSel(Math.min(items.length - 1, at + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSel(Math.max(0, at - 1));
      }
    },
    [items, at, t],
  );

  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onKey]);

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {items.length} to sort · K save · S skip · ↑ ↓ move
      </p>
      <ul className="space-y-2">
        {items.map((f, i) => (
          <li
            key={f.id}
            aria-current={i === at}
            onClick={() => setSel(i)}
            className={cn(
              "rounded-xl border bg-card p-4",
              i === at && "ring-2 ring-primary",
            )}
          >
            <div className="flex flex-col gap-3 md:flex-row md:items-start">
              <div className="min-w-0 flex-1">
                <JobFace f={f} />
              </div>
              <div className="flex shrink-0 gap-2">
                <Button size="sm" variant="outline" onClick={() => setAsking(f.id)}>
                  Skip
                </Button>
                <Button size="sm" onClick={() => t.keep(f)}>
                  Save
                </Button>
              </div>
            </div>
            {asking === f.id && (
              <div className="mt-3 border-t pt-3">
                <ReasonChips
                  onPick={(reason) => {
                    setAsking(null);
                    t.skip(f, reason);
                  }}
                  onCancel={() => setAsking(null)}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
