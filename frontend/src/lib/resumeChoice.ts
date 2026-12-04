/**
 * Which résumé is which (spec 050 B), the same rules the server uses
 * (backend services/resume_choice.py):
 *
 * - **Main résumé**: the full one titles, scores, pieces and Claude read. The
 *   one picked, else the one sent.
 * - **Sent with applications**: the file Job Catcher attaches.
 *
 * For most people they're the same résumé and the app shows one label.
 */
import type { ResumeRecord } from "@/hooks/useAI";

/** Your own résumés (not the ones Claude made for one job). */
export function ownResumes(rows: ResumeRecord[]): ResumeRecord[] {
  return rows.filter((r) => !r.document_id);
}

export function mainResume(rows: ResumeRecord[]): ResumeRecord | undefined {
  const own = ownResumes(rows);
  return own.find((r) => r.is_master) ?? own.find((r) => r.is_active);
}

export function sentResume(rows: ResumeRecord[]): ResumeRecord | undefined {
  return ownResumes(rows).find((r) => r.is_active);
}

/** Main and sent are different résumés (the person picked them apart). */
export function splitRoles(rows: ResumeRecord[]): boolean {
  const main = mainResume(rows);
  const sent = sentResume(rows);
  return !!main && !!sent && main.id !== sent.id;
}

/** Who takes over when `leaving` is deleted: the newest other own résumé, a
 * Settings upload before one added on a job's page. */
export function successor(rows: ResumeRecord[], leaving: ResumeRecord): ResumeRecord | undefined {
  const own = ownResumes(rows)
    .filter((r) => r.id !== leaving.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  return own.find((r) => !r.uploaded_for_job) ?? own[0];
}

export type DeletePlan =
  | { blocked: true; text: string }
  | { blocked: false; text: string };

/** What deleting `leaving` does, in words for the confirm. */
export function deletePlan(rows: ResumeRecord[], leaving: ResumeRecord): DeletePlan {
  const sent = sentResume(rows);
  const main = mainResume(rows);
  const isSent = sent?.id === leaving.id;
  const isMain = main?.id === leaving.id;
  const base = `Delete ${leaving.filename}?`;
  if (leaving.document_id) return { blocked: false, text: `${base} It was made for one job.` };
  if (!isSent && !isMain) {
    return { blocked: false, text: `${base} Jobs that used it go back to ${sent?.filename ?? "your main résumé"}.` };
  }
  if (!isSent && sent) {
    // A main résumé picked apart from the sent one: the sent one is main again.
    return { blocked: false, text: `${base} ${sent.filename} becomes your main résumé.` };
  }
  // The sent one (or a main one with nothing sent): the server hands its
  // place to the same successor.
  const next = successor(rows, leaving);
  if (!next) {
    return { blocked: true, text: "This is your only résumé. Upload a new one to replace it." };
  }
  if (isMain) return { blocked: false, text: `${base} ${next.filename} becomes your main résumé.` };
  return { blocked: false, text: `${base} ${next.filename} is sent with applications instead.` };
}

/**
 * The file Job Catcher uploads for one saved job (spec 053), in the server's
 * own order (services/saved_jobs.effective_resume_id): the job's own résumé,
 * else its résumé type's (unless "your usual résumé" was picked on purpose),
 * else the usual one. `from` says which, so the picker and its View agree.
 */
export function jobResumeShown(
  job: { resume_id?: string | null; resume_usual?: boolean; track_id?: string | null },
  rows: ResumeRecord[],
  tracks: { id: string; name: string; resume_id: string | null }[] = [],
): { resume: ResumeRecord | undefined; from: "job" | "type" | "usual"; typeName?: string } {
  if (job.resume_id) return { resume: rows.find((r) => r.id === job.resume_id), from: "job" };
  const track = job.track_id ? tracks.find((t) => t.id === job.track_id) : undefined;
  const typed = !job.resume_usual && track?.resume_id ? rows.find((r) => r.id === track.resume_id) : undefined;
  if (typed) return { resume: typed, from: "type", typeName: track?.name };
  return { resume: sentResume(rows), from: "usual" };
}

/**
 * A name for each résumé that tells it apart (spec 053): two files with one
 * name get the day each was added ("Resume.pdf · added Mar 3"), and more on
 * the same day a number too.
 */
export function resumeNames(rows: ResumeRecord[]): Map<string, string> {
  const byName = new Map<string, ResumeRecord[]>();
  for (const r of rows) byName.set(r.filename, [...(byName.get(r.filename) ?? []), r]);
  const out = new Map<string, string>();
  for (const [name, same] of byName) {
    if (same.length === 1) {
      out.set(same[0].id, name);
      continue;
    }
    const seen = new Map<string, number>();
    for (const r of [...same].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
      const day = new Date(r.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
      const n = (seen.get(day) ?? 0) + 1;
      seen.set(day, n);
      out.set(r.id, `${name} · added ${day}${n > 1 ? ` (${n})` : ""}`);
    }
  }
  return out;
}
