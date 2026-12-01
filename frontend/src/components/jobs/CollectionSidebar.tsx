import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Folder, FolderOpen, Pencil, Trash2 } from "lucide-react";
import { NewFolderButton, RenameFolderDialog } from "@/components/jobs/Folders";
import { useDeleteFolder } from "@/hooks/useFolders";
import { useCollections } from "@/hooks/useSavedJobs";
import { cn } from "@/lib/utils";
import type { Collection } from "@/types/api";

interface CollectionSidebarProps {
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** The job being dragged on this page, if any (spec 043). */
  dragging?: { id: string; collection_id: string | null } | null;
  /** A dragged job was dropped on this folder. */
  onDropJob?: (collection: Collection) => void;
}

interface CollectionItemProps {
  collection: Collection;
  isSelected: boolean;
  onSelect: () => void;
  /** A job is being dragged and could be dropped here (not its own folder). */
  canDrop: boolean;
  onDropJob?: () => void;
  onRename: () => void;
}

function CollectionItem({ collection, isSelected, onSelect, canDrop, onDropJob, onRename }: CollectionItemProps) {
  const deleteFolder = useDeleteFolder();
  const Icon = isSelected ? FolderOpen : Folder;
  // Entering a child (the icon, the name) fires leave on the parent, so the
  // highlight counts enters and leaves instead of flickering.
  const depth = useRef(0);
  const [over, setOver] = useState(false);
  const drop = canDrop
    ? {
        onDragEnter: (e: React.DragEvent) => {
          e.preventDefault();
          if (!over) depth.current = 0;
          depth.current += 1;
          setOver(true);
        },
        onDragOver: (e: React.DragEvent) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
        },
        onDragLeave: () => {
          depth.current = Math.max(0, depth.current - 1);
          if (depth.current === 0) setOver(false);
        },
        onDrop: (e: React.DragEvent) => {
          e.preventDefault();
          depth.current = 0;
          setOver(false);
          onDropJob?.();
        },
      }
    : {};
  // Only while a drag is on: a drag that ended elsewhere leaves no highlight.
  const lit = canDrop && over;

  return (
    <div
      className={cn(
        "group flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md border px-3 py-1.5 text-sm transition-colors hover:bg-muted md:w-full md:justify-between md:border-0 md:px-2",
        isSelected && "bg-muted font-medium",
        canDrop && "outline-dashed outline-1 -outline-offset-1 outline-primary/50",
        lit && "bg-primary/15 ring-2 ring-primary",
      )}
      onClick={onSelect}
      data-drop-target={canDrop ? "true" : undefined}
      data-drop-over={lit ? "true" : undefined}
      {...drop}
    >
      <span className="flex items-center gap-2 truncate">
        <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">{collection.name}</span>
        {collection.is_default && (
          <span className="text-xs text-muted-foreground">(default)</span>
        )}
      </span>
      <span className="hidden shrink-0 items-center md:inline-flex md:invisible md:group-hover:visible md:group-focus-within:visible">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRename();
          }}
          className="rounded p-0.5 text-muted-foreground hover:text-foreground"
          aria-label={`Rename ${collection.name}`}
        >
          <Pencil className="h-3 w-3" />
        </button>
        {!collection.is_default && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              deleteFolder(collection);
            }}
            className="rounded p-0.5 text-muted-foreground hover:text-destructive"
            aria-label={`Delete ${collection.name}`}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </span>
    </div>
  );
}

/** My Jobs' folders on a computer (spec 043, 049 F): pick one to see its
 * jobs, drop a job on one to move it, rename or delete (with Undo) on hover. */
export function CollectionSidebar({ selectedId, onSelect, dragging, onDropJob }: CollectionSidebarProps) {
  const { data: collections = [], isLoading } = useCollections();
  const [renaming, setRenaming] = useState<Collection | null>(null);

  return (
    // Desktop: a fixed-width vertical sidebar. Mobile: a full-width horizontal
    // scroll of chips so it never steals width from the job cards.
    <aside className="w-full shrink-0 md:sticky md:top-4 md:w-52 md:self-start">
      <div className="hidden items-center justify-between px-2 pb-1 md:flex">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Folders</p>
        <Link to="/jobs/folders" className="text-xs font-medium text-primary hover:underline">
          Manage
        </Link>
      </div>

      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 md:mx-0 md:flex-col md:gap-1 md:overflow-visible md:px-0 md:pb-0">
        <button
          type="button"
          onClick={() => onSelect(null)}
          className={cn(
            "shrink-0 cursor-pointer whitespace-nowrap rounded-md border px-3 py-1.5 text-sm transition-colors hover:bg-muted md:w-full md:border-0 md:px-2 md:text-left",
            selectedId === null && "bg-muted font-medium",
          )}
        >
          All jobs
        </button>

        {isLoading ? (
          <div className="py-2 text-center text-xs text-muted-foreground">Loading…</div>
        ) : (
          collections.map((col) => (
            <CollectionItem
              key={col.id}
              collection={col}
              isSelected={selectedId === col.id}
              onSelect={() => onSelect(col.id)}
              canDrop={!!dragging && dragging.collection_id !== col.id}
              onDropJob={() => onDropJob?.(col)}
              onRename={() => setRenaming(col)}
            />
          ))
        )}

        <div className="shrink-0 md:pt-1">
          <NewFolderButton variant="ghost" className="justify-start text-xs md:h-7 md:w-full md:px-2" />
        </div>
      </div>
      <RenameFolderDialog folder={renaming} onOpenChange={(o) => !o && setRenaming(null)} />
    </aside>
  );
}
