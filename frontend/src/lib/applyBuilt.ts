/**
 * Apply for me builds the job's files (spec 049 C): when the job had no
 * résumé of its own, the run starts with one built for it (and a letter from
 * the user's stories) as the proposal. These are the small rules behind the
 * Files step's "Built for this job" choices. Pure (tested on its own).
 *
 * Nothing built is saved until the OK: the files-ok body then simply leaves
 * out a résumé (or letter) id, and the server saves the built one as the
 * job's. Any other pick sends its id, even the proposal underneath it (the
 * master résumé), so the built one is never saved by mistake.
 */
import type { RunFile, RunFiles } from "@/lib/apply";
import type { LetterChoice } from "@/lib/applyForMe";

/** "Built for this job: match 54% → 78%" */
export function matchLine(built: { before: number; after: number }): string {
  return `Built for this job: match ${built.before}% → ${built.after}%`;
}

/** A built résumé's markdown as plain lines to read (no #, ** or >). */
export function plainText(markdown: string): string {
  return markdown
    .split("\n")
    .map((line) =>
      line
        .replace(/^#{1,6}\s+/, "")
        .replace(/^>\s?/, "")
        .replace(/^[-*]\s+/, "• ")
        .replace(/\*\*(.+?)\*\*/g, "$1"),
    )
    .join("\n");
}

/** Is the built résumé the one going? Only while the user hasn't swapped it
 * (Use my master résumé, or picked another for the job). */
export function builtResumeOn(files: RunFiles, declined: boolean, jobResumeId: string | null): boolean {
  return !!files.built?.resume && !declined && !jobResumeId;
}

/** Is the built letter the one going? Only while the job has no letter of
 * its own since (one written or built in the sheet wins) and the user hasn't
 * picked No letter. */
export function builtLetterOn(
  files: RunFiles,
  { jobLetterId, choice }: { jobLetterId: string | null; choice: LetterChoice | null },
): boolean {
  return !!files.built?.letter && !jobLetterId && choice !== "none";
}

export type FilesOkBody = { resume_id?: string; cover_letter_id?: string; no_letter?: boolean };

/**
 * The files-ok body when something was built, or null while the letter
 * isn't decided. ``resume``/``letter``: the user's other picks (used when the
 * built one is off).
 */
export function builtFilesOkBody({
  resumeOn,
  letterOn,
  resume,
  letter,
  choice,
}: {
  resumeOn: boolean;
  letterOn: boolean;
  resume: RunFile | null;
  letter: RunFile | null;
  choice: LetterChoice | null;
}): FilesOkBody | null {
  const body: FilesOkBody = {};
  if (!resumeOn && resume) body.resume_id = resume.id;
  if (choice === "none") return { ...body, no_letter: true };
  if (letterOn) return body;
  if (!letter) return null;
  return { ...body, cover_letter_id: letter.id };
}
