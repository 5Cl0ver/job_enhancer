import { useState } from "react";
import { Check, Eye, FileText, Loader2, Mail, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { documentFile, resumeFile, useFileViewer } from "@/components/common/FileViewer";
import { JobCoverLetterPicker, letterFileName } from "@/components/jobs/JobCoverLetterPicker";
import { JobResumePicker } from "@/components/jobs/JobResumePicker";
import { LetterBuilderSheet } from "@/components/jobs/LetterBuilderSheet";
import { useResumes } from "@/hooks/useAI";
import { useFilesOk } from "@/hooks/useApply";
import { useCoverLetters } from "@/hooks/useCoverLetters";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import type { ApplyRun, RunFile } from "@/lib/apply";
import { FROM_LABEL, type LetterChoice, filesOkBody, pickLetter, pickResume } from "@/lib/applyForMe";
import { cn } from "@/lib/utils";

function FileRow({
  icon,
  label,
  file,
  sub,
  onView,
}: {
  icon: React.ReactNode;
  label: string;
  file: RunFile | null;
  sub?: string;
  onView?: () => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="truncate text-sm font-medium">{file ? file.filename : "None"}</p>
        {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
      </div>
      {file && onView && (
        <Button variant="ghost" size="sm" className="shrink-0 gap-1.5 pointer-coarse:h-11" onClick={onView} aria-label={`View ${file.filename}`}>
          <Eye className="h-3.5 w-3.5" aria-hidden /> View
        </Button>
      )}
    </div>
  );
}

function Choice({ on, onPick, children }: { on: boolean; onPick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onPick}
      className={cn(
        "flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors",
        on ? "border-primary bg-primary/10 font-medium" : "hover:bg-muted",
      )}
    >
      {on && <Check className="h-3.5 w-3.5" aria-hidden />}
      {children}
    </button>
  );
}

/**
 * Step 1 of Apply for me (spec 045): the résumé and letter the app picked,
 * with "Use these". Change the résumé (pick, upload or build one) or the
 * letter (this job's, Build one, Write my own, or No letter) right here.
 * Nothing fills until the OK.
 */
export function AppFiles({ run }: { run: ApplyRun }) {
  const { data: saved } = useSavedJobs();
  const { data: resumes = [] } = useResumes({ withMade: true });
  const { data: letters = [] } = useCoverLetters();
  const ok = useFilesOk();
  const { view, viewer } = useFileViewer();
  const [changing, setChanging] = useState<"resume" | "letter" | null>(null);
  const [building, setBuilding] = useState(false);
  const [choice, setChoice] = useState<LetterChoice | null>(null);
  const files = run.files;
  if (!files) return null;

  const job = saved?.find((sj) => sj.job_listing_id === run.job.listing_id);
  const jobResumeId = (job as { resume_id?: string | null } | undefined)?.resume_id ?? null;
  const usualRow = resumes.find((r) => r.is_active && !r.document_id);
  const resume = pickResume({
    proposed: files.resume,
    jobResumeId,
    jobResumeName: resumes.find((r) => r.id === jobResumeId)?.filename,
    usual: usualRow ? { id: usualRow.id, filename: usualRow.filename, from: "master" } : null,
  });
  // The job's letter now (written, built or picked here), else the one proposed.
  const jobLetterId = job ? (job.cover_letter_id ?? null) : (files.letter?.id ?? null);
  const picked = letters.find((l) => l.id === jobLetterId);
  const letter = pickLetter(files.letter, jobLetterId, picked?.file_name || (picked ? letterFileName(run.job.company) : null));
  const decided: LetterChoice | null = choice === "none" ? "none" : letter ? "use" : null;
  const body = filesOkBody({ files, resume, letter, choice: decided });

  return (
    <div className="space-y-4">
      <FileRow
        icon={<FileText className="h-4 w-4" />}
        label="Résumé"
        file={resume}
        sub={resume?.from ? FROM_LABEL[resume.from] : "Job Catcher leaves the résumé box for you."}
        onView={resume ? () => view(resumeFile(resume.id, resume.filename)) : undefined}
      />
      {changing === "resume" ? (
        <JobResumePicker jobListingId={run.job.listing_id} />
      ) : (
        <Button variant="link" className="h-auto p-0 text-sm" onClick={() => setChanging("resume")}>
          Change résumé
        </Button>
      )}

      <div className="space-y-2 border-t pt-4">
        <FileRow
          icon={<Mail className="h-4 w-4" />}
          label="Cover letter"
          file={decided === "none" ? null : letter}
          sub={decided === "none" ? "No letter: Job Catcher leaves the cover-letter box." : letter ? undefined : "Pick one below."}
          onView={letter && decided !== "none" ? () => view(documentFile(letter.id, letter.filename)) : undefined}
        />
        <div role="radiogroup" aria-label="Cover letter" className="flex flex-wrap gap-2">
          {letter && (
            <Choice on={decided === "use"} onPick={() => setChoice("use")}>
              This job's letter
            </Choice>
          )}
          <Choice on={false} onPick={() => setBuilding(true)}>
            <Wand2 className="h-3.5 w-3.5" aria-hidden /> Build one
          </Choice>
          <Choice on={changing === "letter"} onPick={() => setChanging(changing === "letter" ? null : "letter")}>
            Write my own
          </Choice>
          <Choice on={decided === "none"} onPick={() => setChoice("none")}>
            No letter
          </Choice>
        </div>
        {changing === "letter" && (
          <div className="rounded-lg border p-3">
            <JobCoverLetterPicker
              jobListingId={run.job.listing_id}
              company={run.job.company}
              letter={files.letter}
              bare
            />
          </div>
        )}
      </div>

      <Button
        className="w-full gap-1.5"
        size="lg"
        disabled={!body || ok.isPending}
        onClick={() => body && ok.mutate({ runId: run.id, body }, { onSuccess: () => setChanging(null) })}
      >
        {ok.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
        Use these
      </Button>
      {!body && <p className="text-center text-xs text-muted-foreground">Pick a cover letter, or No letter.</p>}
      {ok.isError && <p className="text-sm text-destructive">Couldn't save that. Try again.</p>}
      {job && (
        <LetterBuilderSheet
          savedJobId={job.id}
          open={building}
          replaces={!!letter}
          onClose={() => {
            setBuilding(false);
            // An approved letter becomes the job's: use it.
            setChoice(null);
          }}
        />
      )}
      {viewer}
    </div>
  );
}
