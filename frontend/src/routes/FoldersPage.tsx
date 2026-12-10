/**
 * Folders (spec 049 F, 051 US4): every folder with how many jobs are in it.
 * New folder, a ⋯ menu on each (always there: Rename in place, Delete with
 * Undo; the jobs stay in My Jobs), and "Pick jobs to move" to pick jobs in My
 * Jobs and move them in one go. The same on a phone and a computer.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Folder } from "lucide-react";
import { EmptyState } from "@/components/common/EmptyState";
import { Page } from "@/components/kit";
import { FolderMenu, InlineFolderName, NewFolderButton } from "@/components/jobs/Folders";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCollections, useSavedJobs } from "@/hooks/useSavedJobs";

export default function FoldersPage() {
  const { data: folders = [], isLoading } = useCollections();
  const { data: jobs = [] } = useSavedJobs();
  const [renaming, setRenaming] = useState<string | null>(null);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const j of jobs) if (j.collection_id) m.set(j.collection_id, (m.get(j.collection_id) ?? 0) + 1);
    return m;
  }, [jobs]);

  return (
    <Page
      title="Folders"
      subtitle="Group your jobs. Pick many and move them in one go."
      width="read"
      eyebrow={
        <Link
          to="/jobs"
          className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground max-md:hidden"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> My Jobs
        </Link>
      }
      // The phone's top bar already says Folders.
      className="max-md:[&>header_h1]:hidden"
    >
      <div className="flex gap-2">
        <NewFolderButton className="flex-1 md:flex-none" />
        <Button asChild variant="outline" className="h-11 flex-1 md:h-9 md:flex-none">
          <Link to="/jobs?select=1">Pick jobs to move</Link>
        </Button>
      </div>
      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-16 rounded-card" />
          ))}
        </div>
      ) : folders.length === 0 ? (
        <EmptyState icon={Folder} title="No folders yet">
          Make one with New folder, then pick jobs to put in it.
        </EmptyState>
      ) : (
        <ul
          className="overflow-hidden rounded-card border bg-card [&>li+li]:border-t [&>li+li]:border-divider"
          aria-label="Your folders"
        >
          {folders.map((f) => {
            const n = counts.get(f.id) ?? 0;
            return (
              <li key={f.id} className="flex min-h-16 items-center gap-3 pl-4 pr-2 md:pl-6">
                <Folder className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                {renaming === f.id ? (
                  <InlineFolderName folder={f} onDone={() => setRenaming(null)} className="py-2" />
                ) : (
                  <Link to={`/jobs?folder=${f.id}`} className="flex min-h-14 min-w-0 flex-1 flex-col justify-center">
                    <span className="truncate font-semibold">{f.name}</span>
                    <span className="text-sm text-muted-foreground">
                      {n} {n === 1 ? "job" : "jobs"}
                    </span>
                  </Link>
                )}
                <FolderMenu folder={f} onRename={() => setRenaming(f.id)} />
              </li>
            );
          })}
        </ul>
      )}
    </Page>
  );
}
