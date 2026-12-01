/**
 * Folders (spec 049 F, US6), the pieces used on My Jobs and the Folders page,
 * on a phone and a computer: New folder, Rename, "Move to…" for the jobs you
 * picked, the bar that shows while picking, and a job's folder on its card.
 */
import { useEffect, useState } from "react";
import { Folder, FolderPlus, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMoveJobs, useRenameFolder } from "@/hooks/useFolders";
import { useCollections, useCreateCollection } from "@/hooks/useSavedJobs";
import { errorText } from "@/components/scout/errorText";
import { cn } from "@/lib/utils";
import type { Collection, SavedJob } from "@/types/api";

/** A folder's name: something typed, not just spaces, and not too long. */
function nameProblem(name: string, taken: string[]): string | null {
  const n = name.trim();
  if (!n) return "Give it a name.";
  if (n.length > 100) return "Shorter, please (100 letters at most).";
  if (taken.some((t) => t.toLowerCase() === n.toLowerCase())) return "You have a folder with that name.";
  return null;
}

/** Name a folder: New folder and Rename both use this box. */
function NameDialog({
  open,
  onOpenChange,
  title,
  initial = "",
  submitLabel,
  taken,
  pending,
  error,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  initial?: string;
  submitLabel: string;
  taken: string[];
  pending: boolean;
  error?: string | null;
  onSubmit: (name: string) => void;
}) {
  const [name, setName] = useState(initial);
  useEffect(() => {
    if (open) setName(initial);
  }, [open, initial]);
  const problem = nameProblem(name, taken);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">Type the folder&apos;s name</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!problem) onSubmit(name.trim());
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="folder-name">Name</Label>
            <Input
              id="folder-name"
              className="h-11 md:h-9"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Dream jobs"
              autoFocus
            />
            {name.trim() && problem && <p className="text-xs text-destructive">{problem}</p>}
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="submit" className="h-11 md:h-9" disabled={!!problem || pending}>
              {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** "+ New folder": the button and its box. `onCreated` gets the new folder. */
export function NewFolderButton({
  className,
  variant = "default",
  onCreated,
}: {
  className?: string;
  variant?: "default" | "outline" | "ghost";
  onCreated?: (folder: Collection) => void;
}) {
  const [open, setOpen] = useState(false);
  const { data: folders = [] } = useCollections();
  const create = useCreateCollection();
  return (
    <>
      <Button variant={variant} className={cn("h-11 gap-1.5 md:h-9", className)} onClick={() => setOpen(true)}>
        <FolderPlus className="h-4 w-4" aria-hidden /> New folder
      </Button>
      <NameDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) create.reset();
        }}
        title="New folder"
        submitLabel="Create"
        taken={folders.map((f) => f.name)}
        pending={create.isPending}
        error={create.isError ? errorText(create.error, "Couldn't create it") : null}
        onSubmit={(name) =>
          create.mutate(
            { name },
            {
              onSuccess: (folder) => {
                setOpen(false);
                onCreated?.(folder);
              },
            },
          )
        }
      />
    </>
  );
}

/** Rename a folder: the box, opened by its row's Rename. */
export function RenameFolderDialog({
  folder,
  onOpenChange,
}: {
  folder: Collection | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { data: folders = [] } = useCollections();
  const rename = useRenameFolder();
  return (
    <NameDialog
      open={!!folder}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) rename.reset();
      }}
      title="Rename folder"
      initial={folder?.name ?? ""}
      submitLabel="Rename"
      taken={folders.filter((f) => f.id !== folder?.id).map((f) => f.name)}
      pending={rename.isPending}
      error={rename.isError ? errorText(rename.error, "Couldn't rename it") : null}
      onSubmit={(name) =>
        folder && rename.mutate({ id: folder.id, name }, { onSuccess: () => onOpenChange(false) })
      }
    />
  );
}

/** "Move to…": every folder (and a new one), for the jobs you picked. */
export function MoveToDialog({
  open,
  onOpenChange,
  jobs,
  onMoved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobs: Pick<SavedJob, "id" | "collection_id">[];
  onMoved?: () => void;
}) {
  const { data: folders = [] } = useCollections();
  const moveJobs = useMoveJobs();
  const [busy, setBusy] = useState<string | null>(null);
  const move = async (to: Collection) => {
    setBusy(to.id);
    const ok = await moveJobs(jobs, to);
    setBusy(null);
    if (ok) {
      onOpenChange(false);
      onMoved?.();
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Move to…</DialogTitle>
          <DialogDescription>
            {jobs.length} {jobs.length === 1 ? "job" : "jobs"} picked. Pick a folder.
          </DialogDescription>
        </DialogHeader>
        <ul className="-mx-2" aria-label="Folders">
          {folders.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => move(f)}
                className="flex min-h-12 w-full items-center gap-3 rounded-md px-2 text-left text-base font-medium hover:bg-accent active:bg-accent disabled:opacity-60"
              >
                <Folder className="h-5 w-5 text-muted-foreground" aria-hidden />
                <span className="flex-1 truncate">{f.name}</span>
                {busy === f.id && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
        <NewFolderButton variant="outline" className="w-full" onCreated={(f) => move(f)} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * While picking jobs: how many, Pick all, Move to…, and Done. Pinned above
 * the phone's tab bar; at the bottom of the window on a computer.
 */
export function SelectBar({
  count,
  total,
  onPickAll,
  onMove,
  onDone,
}: {
  count: number;
  /** How many are shown, for "Pick all". */
  total: number;
  onPickAll: () => void;
  onMove: () => void;
  onDone: () => void;
}) {
  return (
    <div
      role="region"
      aria-label="Picked jobs"
      className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 flex items-center gap-2 border-t bg-foreground px-4 py-2 text-background md:sticky md:bottom-4 md:mt-4 md:rounded-xl md:border-0"
    >
      <button
        type="button"
        aria-label="Stop picking"
        onClick={onDone}
        className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md"
      >
        <X className="h-5 w-5" aria-hidden />
      </button>
      <span className="min-w-0 flex-1 truncate text-sm font-medium" aria-live="polite">
        {count} {count === 1 ? "job" : "jobs"} picked
      </span>
      {count < total && (
        <Button
          variant="ghost"
          className="h-11 px-3 text-background hover:bg-background/15 hover:text-background md:h-9"
          onClick={onPickAll}
        >
          Pick all {total}
        </Button>
      )}
      <Button
        variant="secondary"
        className="h-11 md:h-9"
        disabled={count === 0}
        onClick={onMove}
      >
        Move to…
      </Button>
    </div>
  );
}

/** "In Dream jobs": the folder a job is in, on its card or row. */
export function FolderTag({
  collectionId,
  folders,
  className,
}: {
  collectionId: string | null | undefined;
  folders: Pick<Collection, "id" | "name">[] | undefined;
  className?: string;
}) {
  const folder = collectionId ? folders?.find((f) => f.id === collectionId) : undefined;
  if (!folder) return null;
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground", className)}>
      <Folder className="h-3 w-3 shrink-0" aria-hidden />
      <span className="truncate">{folder.name}</span>
    </span>
  );
}
