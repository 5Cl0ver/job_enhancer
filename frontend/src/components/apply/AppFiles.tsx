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
import { FROM_LABEL, type LetterChoice, filesOkBody, letterOptions, pickLetter, pickResume } from "@/lib/applyForMe";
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
  const [otherId, setOtherId] = useState<string | null>(null);
  const [showOthers, setShowOthers] = useState(false);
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
  const jobLetter = pickLetter(files.letter, jobLetterId, picked?.file_name || (picked ? letterFileName(run.job.company) : null));
  // The user's other letters (0.55.1): this job's saved ones first, then the rest.
  const { forJob, others } = letterOptions(letters, run.job.listing_id, jobLetter?.id);
  const otherRow = letters.find((l) => l.id === otherId && l.id !== jobLetter?.id);
  const letter: RunFile | null = otherRow
    ? { id: otherRow.id, filename: otherRow.file_name || letterFileName(otherRow.company || run.job.company), from: "you" }
    : jobLetter;
  const decided: LetterChoice | null = choice === "none" ? "none" : letter ? "use" : null;
  const body = filesOkBody({ files, resume, letter, choice: decided });
  const pickOther = (id: string) => {
    setOtherId(id);
    setChoice(null);
  };
  const when = (at: string) => {
    const d = new Date(at);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  };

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
          {jobLetter && (
            <Choice
              on={decided === "use" && !otherRow}
              onPick={() => {
                setOtherId(null);
                setChoice("use");
              }}
            >
              This job's letter
            </Choice>
          )}
          {forJob.map((l) => (
            <Choice key={l.id} on={decided === "use" && otherRow?.id === l.id} onPick={() => pickOther(l.id)}>
              {jobLetter ? "Another letter for this job" : "This job's letter"}
              {when(l.created_at) && <span className="text-xs text-muted-foreground">· {when(l.created_at)}</span>}
            </Choice>
          ))}
          {others.length > 0 && (
            <Choice
              on={decided === "use" && !!otherRow && otherRow.job_listing_id !== run.job.listing_id}
              onPick={() => setShowOthers((v) => !v)}
            >
              One of my letters
            </Choice>
          )}
          <Choice on={false} onPick={() => setBuilding(true)}>
            <Wand2 className="h-3.5 w-3.5" aria-hidden /> Build one
          </Choice>
          <Choice on={changing === "letter"} onPick={() => setChanging(changing === "letter" ? null : "letter")}>
            Write my own
          </Choice>
          <Choice
            on={decided === "none"}
            onPick={() => {
              setOtherId(null);
              setChoice("none");
            }}
          >
            No letter
          </Choice>
        </div>
        {showOthers && others.length > 0 && (
          <ul role="radiogroup" aria-label="My letters" className="max-h-60 divide-y overflow-y-auto rounded-lg border">
            {others.map((l) => (
              <li key={l.id}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={otherRow?.id === l.id}
                  onClick={() => {
                    pickOther(l.id);
                    setShowOthers(false);
                  }}
                  className={cn(
                    "flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted",
                    otherRow?.id === l.id && "bg-primary/10 font-medium",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{[l.company, l.job_title].filter(Boolean).join(" · ") || l.file_name || "Cover letter"}</span>
                  {when(l.created_at) && <span className="shrink-0 text-xs text-muted-foreground">{when(l.created_at)}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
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
