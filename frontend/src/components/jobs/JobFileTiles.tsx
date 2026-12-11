/**
 * "Sending with this job" (spec 061, US3): the résumé and the cover letter
 * that go with this job, as two tiles, each with its buttons. Everything is
 * the job's existing pickers, builders and uploads (no new backend):
 *   • Résumé: View · Change (the full picker: pick, upload, replace, remove,
 *     rename, résumé type) · Tailor (Build my résumé for this job).
 *   • Cover letter: View · Change (the full picker: edit text, download, pick
 *     another, write your own) once there is one; Write a draft (Build my
 *     letter) · Upload one while there isn't.
 * A link ending in `?build=resume` or `?build=letter` (Job Catcher's Write
 * tab, the Ask bar) opens that builder straight away, once.
 */
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { documentFile, resumeFile, useFileViewer } from "@/components/common/FileViewer";
import { LetterAllowanceNote } from "@/components/common/LetterAllowanceNote";
import { JobCoverLetterPicker, letterFileName } from "@/components/jobs/JobCoverLetterPicker";
import { JobResumePicker } from "@/components/jobs/JobResumePicker";
import { LetterBuilderSheet } from "@/components/jobs/LetterBuilderSheet";
import { ResumeBuilderSheet } from "@/components/jobs/ResumeBuilderSheet";
import { UploadFileButton, UploadNote } from "@/components/jobs/UploadFileButton";
import { Section, Tile } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useResumes } from "@/hooks/useAI";
import { useCoverLetters, useSetJobCoverLetter, useUploadJobCoverLetter } from "@/hooks/useCoverLetters";
import { useMatch } from "@/hooks/useMatch";
import { useTracks } from "@/hooks/useScout";
import { localDay } from "@/lib/dates";
import { NAMES } from "@/lib/names";
import { jobResumeShown, resumeNames } from "@/lib/resumeChoice";
import type { JobListing, SavedJob } from "@/types/api";

/** Where this job's résumé comes from, in words. */
function resumeFrom(from: "job" | "type" | "usual", typeName?: string): string {
  if (from === "job") return "This job's own";
  if (from === "type") return typeName ? `From ${typeName}` : "From its résumé type";
  return NAMES.mainResume;
}

function ResumeTile({ job, savedJob }: { job: JobListing; savedJob: SavedJob }) {
  const { data: all = [], isLoading } = useResumes({ withMade: true });
  const { data: tracks = [] } = useTracks();
  const { data: match } = useMatch(job.id);
  const { view, viewer } = useFileViewer();
  const [changing, setChanging] = useState(false);
  const [building, setBuilding] = useState(false);
  const [params, setParams] = useSearchParams();
  const askedToBuild = params.get("build") === "resume";
  useEffect(() => {
    if (!askedToBuild) return;
    setBuilding(true);
    setParams(
      (p) => {
        p.delete("build");
        return p;
      },
      { replace: true },
    );
  }, [askedToBuild, setParams]);

  const { resume, from, typeName } = jobResumeShown(savedJob, all, tracks);
  const name = resume ? (resumeNames(all).get(resume.id) ?? resume.filename) : null;
  const fit = match?.has_resume && match.has_description && match.matched.length + match.missing.length > 0;
  // Dated like the letter's tile (spec 066): "Added Nov 2", "Made Dec 3".
  const added = resume?.created_at ? `${resume.document_id ? "Made" : "Added"} ${localDay(resume.created_at)}` : null;
  const detail = [fit ? `${match!.score}% fit` : null, resume ? resumeFrom(from, typeName) : null, added]
    .filter(Boolean)
    .join(" · ");
  const sheets = (
    <>
      <Dialog open={changing} onOpenChange={setChanging}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogTitle>Résumé for this job</DialogTitle>
          <DialogDescription>Job Catcher uploads it and fills this application from it.</DialogDescription>
          <JobResumePicker jobListingId={job.id} skills={false} />
        </DialogContent>
      </Dialog>
      <ResumeBuilderSheet
        savedJobId={savedJob.id}
        jobTitle={job.title}
        open={building}
        onClose={() => setBuilding(false)}
      />
      {viewer}
    </>
  );

  // Never a flash of "No résumé yet" while the list is on its way.
  if (isLoading) return <Tile kind="Résumé" name="…" />;
  if (!resume) {
    return (
      <>
        <Tile
          kind="Résumé"
          empty
          name="No résumé yet"
          detail="Add your Main résumé, or build one for this job."
          actions={
            <>
              <Button onClick={() => setBuilding(true)}>Build one</Button>
              <Button variant="secondary" onClick={() => setChanging(true)}>
                Add a file
              </Button>
            </>
          }
        />
        {sheets}
      </>
    );
  }
  return (
    <>
      <Tile
        kind="Résumé"
        name={<span title={name ?? undefined}>{name}</span>}
        detail={detail}
        tone={fit && match!.score >= 70 ? "done" : "default"}
        actions={
          <>
            <Button
              variant="secondary"
              aria-label={`View ${name}`}
              onClick={() => view(resumeFile(resume.id, resume.filename))}
            >
              View
            </Button>
            <Button variant="secondary" onClick={() => setChanging(true)}>
              Change
            </Button>
            <Button variant="ghost" onClick={() => setBuilding(true)}>
              Tailor
            </Button>
          </>
        }
      />
      {sheets}
    </>
  );
}

function LetterTile({ job, savedJob }: { job: JobListing; savedJob: SavedJob }) {
  const { data: letters, isError } = useCoverLetters();
  const upload = useUploadJobCoverLetter();
  const setLetter = useSetJobCoverLetter();
  const { view, viewer } = useFileViewer();
  const [changing, setChanging] = useState(false);
  const [building, setBuilding] = useState(false);
  const [picked, setPicked] = useState("");
  const [params, setParams] = useSearchParams();
  const askedToBuild = params.get("build") === "letter";
  useEffect(() => {
    if (!askedToBuild) return;
    setBuilding(true);
    setParams(
      (p) => {
        p.delete("build");
        return p;
      },
      { replace: true },
    );
  }, [askedToBuild, setParams]);

  const chosen = savedJob.cover_letter_id ?? "";
  const letter = letters?.find((l) => l.id === chosen);
  const sheets = (
    <>
      <Dialog open={changing} onOpenChange={setChanging}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogTitle>Cover letter for this job</DialogTitle>
          <DialogDescription>Job Catcher attaches it, or pastes it into a cover-letter box.</DialogDescription>
          <JobCoverLetterPicker jobListingId={job.id} company={job.company} bare />
        </DialogContent>
      </Dialog>
      <LetterBuilderSheet
        savedJobId={savedJob.id}
        open={building}
        replaces={!!chosen}
        onClose={() => setBuilding(false)}
      />
      {viewer}
    </>
  );

  if (!chosen || (!letter && letters !== undefined)) {
    const others = (letters ?? []).length > 0;
    return (
      <>
        <Tile
          kind="Cover letter"
          empty
          name="Not added yet"
          detail={
            isError ? (
              "Couldn't load your cover letters."
            ) : upload.isIdle ? (
              <>
                Job Catcher leaves the cover-letter box empty.
                {/* What Write a draft will give, before it's pressed (069 B). */}
                <LetterAllowanceNote inline className="mt-0.5" />
              </>
            ) : (
              <UploadNote upload={upload} name={picked} done="It's this job's cover letter now." />
            )
          }
          actions={
            <>
              <Button onClick={() => setBuilding(true)}>Write a draft</Button>
              <UploadFileButton
                label="Upload a cover letter for this job"
                busy={upload.isPending}
                onFile={(file) => {
                  setLetter.reset();
                  setPicked(file.name);
                  upload.mutate({
                    savedJobId: savedJob.id,
                    file,
                    job: { listingId: job.id, title: job.title, company: job.company },
                  });
                }}
              >
                Upload one
              </UploadFileButton>
              {others && (
                <Button variant="ghost" onClick={() => setChanging(true)}>
                  Pick or type one
                </Button>
              )}
            </>
          }
        />
        {sheets}
      </>
    );
  }
  if (!letter) return null; // the letters are still loading
  const filename = letter.file_name || letterFileName(job.company || letter.company);
  const verb = letter.file_name ? "Uploaded" : "Written";
  const forOther = letter.job_listing_id && letter.job_listing_id !== job.id;
  return (
    <>
      <Tile
        kind="Cover letter"
        name={<span title={filename}>{filename}</span>}
        detail={`${verb} ${localDay(letter.created_at)}${forOther ? ` for ${letter.company || "another job"}` : ""}`}
        actions={
          <>
            <Button
              variant="secondary"
              aria-label={`View ${filename}`}
              onClick={() => view(documentFile(letter.id, filename))}
            >
              View
            </Button>
            <Button variant="secondary" onClick={() => setChanging(true)}>
              Change
            </Button>
            <Button variant="ghost" onClick={() => setBuilding(true)}>
              Write a new draft
            </Button>
          </>
        }
      />
      {sheets}
    </>
  );
}

export function JobFileTiles({ job, savedJob }: { job: JobListing; savedJob: SavedJob }) {
  return (
    <Section label="Sending with this job" action={<Link to="/me/resumes">My résumés</Link>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <ResumeTile job={job} savedJob={savedJob} />
        <LetterTile job={job} savedJob={savedJob} />
      </div>
    </Section>
  );
}
