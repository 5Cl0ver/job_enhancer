/**
 * Folders (spec 049 F, US6): every folder with how many jobs are in it. New
 * folder, Rename, Delete (with Undo), and "Select jobs" to pick jobs in My
 * Jobs and move them in one go. The same on a phone and a computer.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Folder, Pencil, Trash2 } from "lucide-react";
import { EmptyState } from "@/components/common/EmptyState";
import { PageHeader } from "@/components/common/PageHeader";
import { NewFolderButton, RenameFolderDialog } from "@/components/jobs/Folders";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useDeleteFolder } from "@/hooks/useFolders";
import { useCollections, useSavedJobs } from "@/hooks/useSavedJobs";
import type { Collection } from "@/types/api";

export default function FoldersPage() {
  const { data: folders = [], isLoading } = useCollections();
  const { data: jobs = [] } = useSavedJobs();
  const deleteFolder = useDeleteFolder();
  const [renaming, setRenaming] = useState<Collection | null>(null);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const j of jobs) if (j.collection_id) m.set(j.collection_id, (m.get(j.collection_id) ?? 0) + 1);
    return m;
  }, [jobs]);

  return (
    <div className="container mx-auto flex max-w-2xl flex-col gap-4 md:px-4 md:py-6">
      <Link
        to="/jobs"
        className="inline-flex min-h-11 items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground max-md:hidden"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> My Jobs
      </Link>
      <PageHeader title="Folders" purpose="Group your jobs. Pick many and move them in one go." />
      <div className="flex gap-2">
        <NewFolderButton className="flex-1 md:flex-none" />
        <Button asChild variant="outline" className="h-11 flex-1 md:h-9 md:flex-none">
          <Link to="/jobs?select=1">Select jobs</Link>
        </Button>
      </div>
      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-16 rounded-xl" />
          ))}
        </div>
      ) : folders.length === 0 ? (
        <EmptyState icon={Folder} title="No folders yet">
          Make one with New folder, then pick jobs to put in it.
        </EmptyState>
      ) : (
        <ul className="space-y-2" aria-label="Your folders">
          {folders.map((f) => {
            const n = counts.get(f.id) ?? 0;
            return (
              <li key={f.id} className="flex min-h-16 items-center gap-2 rounded-xl border bg-card pl-4 pr-1">
                <Link to={`/jobs?folder=${f.id}`} className="flex min-h-14 min-w-0 flex-1 flex-col justify-center">
                  <span className="truncate font-semibold">{f.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {n} {n === 1 ? "job" : "jobs"}
                  </span>
                </Link>
                <Button
                  variant="ghost"
                  className="h-11 w-11 p-0"
                  aria-label={`Rename ${f.name}`}
                  onClick={() => setRenaming(f)}
                >
                  <Pencil className="h-4 w-4" aria-hidden />
                </Button>
                {!f.is_default && (
                  <Button
                    variant="ghost"
                    className="h-11 w-11 p-0 text-muted-foreground hover:text-destructive"
                    aria-label={`Delete ${f.name}`}
                    onClick={() => deleteFolder(f)}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <RenameFolderDialog folder={renaming} onOpenChange={(o) => !o && setRenaming(null)} />
    </div>
  );
}
