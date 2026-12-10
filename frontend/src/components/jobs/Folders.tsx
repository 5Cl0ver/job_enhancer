/**
 * Folders (spec 049 F, 051 US4), the pieces used on My Jobs and the Folders
 * page, on a phone and a computer: New folder, Rename in place, a folder's ⋯
 * menu, "Move to folder" (search, recent first, "Create '…'"), the bar that
 * shows while picking, the chip that says which folder you're in, and a job's
 * folder on its card. Folders are the API's "collections".
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Folder, FolderPlus, Loader2, Plus, Search, X } from "lucide-react";
import { ActionMenu } from "@/components/kit";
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
import { useDeleteFolder, useMoveJobs, useRenameFolder } from "@/hooks/useFolders";
import { useCollections, useCreateCollection } from "@/hooks/useSavedJobs";
import { errorText } from "@/components/scout/errorText";
import { readPref, writePref } from "@/lib/prefs";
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

/** Rename a folder where its name is: Enter or leaving the box saves,
 * Escape puts it back. */
export function InlineFolderName({
  folder,
  onDone,
  className,
}: {
  folder: Pick<Collection, "id" | "name">;
  onDone: () => void;
  className?: string;
}) {
  const { data: folders = [] } = useCollections();
  const rename = useRenameFolder();
  const [name, setName] = useState(folder.name);
  const finished = useRef(false);
  const problem = nameProblem(
    name,
    folders.filter((f) => f.id !== folder.id).map((f) => f.name),
  );
  const finish = () => {
    finished.current = true;
    onDone();
  };
  /** Enter: save, or stay open saying why it can't. */
  const save = () => {
    if (finished.current || rename.isPending) return;
    if (name.trim() === folder.name) return finish();
    if (problem) return;
    rename.mutate({ id: folder.id, name: name.trim() }, { onSuccess: finish });
  };
  /** Leaving the box: save a good new name; anything else puts it back. */
  const leave = () => {
    if (finished.current || rename.isPending || rename.isError) return;
    if (problem || name.trim() === folder.name) return finish();
    save();
  };
  return (
    <span className={cn("flex min-w-0 flex-1 flex-col gap-0.5", className)}>
      <Input
        aria-label={`New name for ${folder.name}`}
        value={name}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          setName(e.target.value);
          rename.reset();
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          } else if (e.key === "Escape") {
            e.preventDefault();
            finish();
          }
        }}
        onBlur={leave}
        readOnly={rename.isPending}
        className="h-11 md:h-8"
      />
      {problem && name.trim() !== folder.name && <span className="text-xs text-problem">{problem}</span>}
      {rename.isError && (
        <span role="alert" className="text-xs text-problem">
          {errorText(rename.error, "Couldn't rename it")}
        </span>
      )}
    </span>
  );
}

/** A folder's ⋯ menu, always visible: Rename (in place) and Delete (its
 * jobs stay in My Jobs; Undo in the note that follows). */
export function FolderMenu({
  folder,
  onRename,
  className,
}: {
  folder: Pick<Collection, "id" | "name" | "is_default">;
  onRename: () => void;
  className?: string;
}) {
  const deleteFolder = useDeleteFolder();
  // Rename puts a box where the name was: focus stays there, not on ⋯.
  const renaming = useRef(false);
  return (
    <ActionMenu
      label={`${folder.name} options`}
      className={className}
      onCloseAutoFocus={(e) => {
        if (renaming.current) e.preventDefault();
        renaming.current = false;
      }}
      items={[
        {
          label: "Rename",
          onSelect: () => {
            renaming.current = true;
            // Once the menu has let go of focus.
            window.setTimeout(onRename, 0);
          },
        },
        ...(folder.is_default
          ? []
          : [{ label: "Delete folder (jobs stay)", onSelect: () => deleteFolder(folder), destructive: true }]),
      ]}
    />
  );
}

/** "Remote West ✕": the folder you're in, next to My Jobs' title. ✕ goes
 * back to All jobs. */
export function FolderChip({ name, onClear, className }: { name: string; onClear: () => void; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-9 min-w-0 max-w-full items-center gap-1.5 rounded-full bg-secondary pl-3 text-base font-medium md:h-10",
        className,
      )}
    >
      <Folder className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="truncate">{name}</span>
      <button
        type="button"
        onClick={onClear}
        aria-label={`Leave ${name}: show all jobs`}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground md:h-10 md:w-10"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </span>
  );
}

/** Folders moved into lately, newest first (this device). */
function recentFolderIds(): string[] {
  return (readPref("recentFolders") ?? "").split(",").filter(Boolean);
}
function rememberFolder(id: string) {
  writePref("recentFolders", [id, ...recentFolderIds().filter((x) => x !== id)].slice(0, 8).join(","));
}

/** Recent folders first (in the order used), then the rest by name. */
export function foldersForPicker<T extends Pick<Collection, "id" | "name">>(
  folders: T[],
  recent: string[],
  query = "",
): T[] {
  const q = query.trim().toLowerCase();
  const rank = (f: T) => {
    const i = recent.indexOf(f.id);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  return folders
    .filter((f) => !q || f.name.toLowerCase().includes(q))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** "Move to folder": every folder, recent first, with a search and
 * "Create '<name>'", for one job or the jobs you picked. */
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
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-sm">
        {open && <MoveToBody jobs={jobs} onClose={() => onOpenChange(false)} onMoved={onMoved} />}
      </DialogContent>
    </Dialog>
  );
}

function MoveToBody({
  jobs,
  onClose,
  onMoved,
}: {
  jobs: Pick<SavedJob, "id" | "collection_id">[];
  onClose: () => void;
  onMoved?: () => void;
}) {
  const { data: folders = [] } = useCollections();
  const moveJobs = useMoveJobs();
  const create = useCreateCollection();
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [recent] = useState(recentFolderIds);
  const shown = useMemo(() => foldersForPicker(folders, recent, query), [folders, recent, query]);
  const typed = query.trim();
  const exists = folders.some((f) => f.name.toLowerCase() === typed.toLowerCase());
  const tooLong = typed.length > 100;
  // Where these jobs already are (all in one folder): marked, not offered.
  const here =
    jobs.length > 0 && jobs.every((j) => j.collection_id === jobs[0].collection_id) ? jobs[0].collection_id : null;

  const move = async (to: Collection) => {
    setBusy(to.id);
    const ok = await moveJobs(jobs, to);
    setBusy(null);
    if (ok) {
      rememberFolder(to.id);
      onClose();
      onMoved?.();
    }
  };
  const createAndMove = () => {
    if (!typed || exists || tooLong) return;
    setBusy("new");
    create.mutate(
      { name: typed },
      {
        onSuccess: (folder) => void move(folder),
        onError: () => setBusy(null),
      },
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Move to folder</DialogTitle>
        <DialogDescription>
          {jobs.length === 1 ? "Pick a folder for this job." : `${jobs.length} jobs picked. Pick a folder.`}
        </DialogDescription>
      </DialogHeader>
      <form
        className="relative"
        onSubmit={(e) => {
          e.preventDefault();
          if (shown.length === 1 && shown[0].id !== here) void move(shown[0]);
          else createAndMove();
        }}
      >
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          aria-label="Find or name a folder"
          placeholder="Find or name a folder"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-11 pl-9 md:h-10"
        />
      </form>
      <ul className="-mx-2" aria-label="Folders">
        {shown.map((f) => (
          <li key={f.id}>
            <button
              type="button"
              disabled={!!busy || f.id === here}
              onClick={() => move(f)}
              className="flex min-h-12 w-full items-center gap-3 rounded-md px-2 text-left text-base font-medium hover:bg-accent active:bg-accent disabled:opacity-60"
            >
              <Folder className="h-5 w-5 text-muted-foreground" aria-hidden />
              <span className="flex-1 truncate">{f.name}</span>
              {f.id === here && <span className="text-sm font-normal text-muted-foreground">Here now</span>}
              {busy === f.id && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            </button>
          </li>
        ))}
        {typed && !exists && (
          <li>
            <button
              type="button"
              disabled={!!busy || tooLong}
              onClick={createAndMove}
              className="flex min-h-12 w-full items-center gap-3 rounded-md px-2 text-left text-base font-medium hover:bg-accent active:bg-accent disabled:opacity-60"
            >
              <Plus className="h-5 w-5 text-muted-foreground" aria-hidden />
              <span className="flex-1 truncate">Create “{typed}”</span>
              {busy === "new" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            </button>
          </li>
        )}
        {!typed && folders.length === 0 && (
          <li className="px-2 py-3 text-sm text-muted-foreground">No folders yet. Type a name to make one.</li>
        )}
      </ul>
      {tooLong && <p className="text-xs text-problem">Shorter, please (100 letters at most).</p>}
      {create.isError && (
        <p role="alert" className="text-xs text-problem">
          {errorText(create.error, "Couldn't create it")}
        </p>
      )}
    </>
  );
}

/**
 * While picking jobs: how many, Pick all, Move to folder, and Done. Pinned
 * above the phone's tab bar; at the bottom of the window on a computer. In the
 * app's own ink, with the one lime action.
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
      className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 flex items-center gap-2 border-t bg-primary px-4 py-2 text-primary-foreground md:sticky md:bottom-4 md:mt-4 md:rounded-card md:border-0"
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
          className="h-11 px-3 text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground md:h-9"
          onClick={onPickAll}
        >
          Pick all {total}
        </Button>
      )}
      <Button
        className="h-11 bg-new text-new-foreground hover:bg-new/90 md:h-9"
        disabled={count === 0}
        onClick={onMove}
      >
        Move to folder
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
