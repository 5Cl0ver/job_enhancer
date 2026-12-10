/**
 * Job Catcher's state at the foot of the sidebar (spec 061): on or not seen
 * lately, its version, and whether that's the newest. Built from what the app
 * already knows (this browser's copy, the copies that said hello, the newest
 * release); with nothing known it shows nothing. Opens Me › Job Catcher.
 */
import { Link } from "react-router-dom";
import { useJobCatcherHere, useJobCatcherInstalls, useJobCatcherRelease } from "@/hooks/useJobCatcher";
import { RECENT_MS, isOlder } from "@/lib/jobCatcher";
import { ME } from "@/lib/me";
import { cn } from "@/lib/utils";

export function JobCatcherStatusCard() {
  const { data: here } = useJobCatcherHere();
  const { data: installs } = useJobCatcherInstalls();
  const { data: release } = useJobCatcherRelease();
  const now = Date.now();
  const newestSeen = (installs ?? [])
    .filter((i) => now - new Date(i.last_seen_at).getTime() < RECENT_MS)
    .sort((a, b) => new Date(b.last_seen_at).getTime() - new Date(a.last_seen_at).getTime())[0];
  const version = here?.version ?? newestSeen?.version;
  if (!version) return null;
  const latest = release?.version ?? null;
  const behind = isOlder(version, latest);
  return (
    <Link
      to={ME.jobCatcher}
      className="mb-2 flex flex-col gap-1 rounded-xl border bg-card px-3 py-3.5 transition-colors hover:bg-accent/60"
    >
      <span className="flex items-center gap-2 text-[13px] font-semibold">
        <span aria-hidden className={cn("h-2 w-2 rounded-full", behind ? "bg-needs" : "bg-done")} />
        {here ? "Job Catcher on" : "Job Catcher"}
      </span>
      <span className="text-xs text-quiet">
        {version}
        {latest ? (behind ? ` · ${latest} is out` : " · up to date") : ""}
      </span>
    </Link>
  );
}
