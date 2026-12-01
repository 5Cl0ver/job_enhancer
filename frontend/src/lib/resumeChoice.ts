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
