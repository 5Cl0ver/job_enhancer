import { useEffect, useId, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Eye, FileText, Wand2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { resumeFile, useFileViewer } from "@/components/common/FileViewer";
import { RenameResumeButton } from "@/components/common/RenameResumeButton";
import { ResumeBuilderSheet } from "@/components/jobs/ResumeBuilderSheet";
import { JobSkillCards } from "@/components/jobs/SkillCards";
import { UploadFileButton, UploadNote } from "@/components/jobs/UploadFileButton";
import { useResumes } from "@/hooks/useAI";
import { useSetJobResume, useUploadJobResume } from "@/hooks/useResumeDetails";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import { useTracks } from "@/hooks/useScout";
import { jobResumeShown, resumeNames } from "@/lib/resumeChoice";

/**
 * "Résumé for this job" (spec 020): the résumé Job Catcher uploads for this
 * job's application AND fills its job, school and skills sections from.
 * Empty = the résumé type's résumé, else your usual one. "Upload a file"
 * (spec 042) puts your own file on this job only. "Build my résumé" (spec
 * 047 B) makes one from your own résumé pieces; a link ending in
 * `?build=resume` (Job Catcher's Write tab) opens it straight away.
 */
export function JobResumePicker({
  jobListingId,
  skills = true,
}: {
  jobListingId: string;
  /** "Do you have these?" under it; off on the job page, which asks them
   * in its own section (spec 061). */
  skills?: boolean;
}) {
  const { data: saved } = useSavedJobs();
  const { data: all = [] } = useResumes({ withMade: true });
  const { data: tracks = [] } = useTracks();
  const setResume = useSetJobResume();
  const upload = useUploadJobResume();
  const { view, viewer } = useFileViewer();
  const [building, setBuilding] = useState(false);
  const [params, setParams] = useSearchParams();
  const job = saved?.find((sj) => sj.job_listing_id === jobListingId);
  const askedToBuild = params.get("build") === "resume";
  useEffect(() => {
    if (!askedToBuild || !job) return;
    setBuilding(true);
    // Once: closing it and reloading the page doesn't open it again.
    setParams(
      (p) => {
        p.delete("build");
        return p;
      },
      { replace: true },
    );
  }, [askedToBuild, job, setParams]);
  const selectId = useId();
  const [picked, setPicked] = useState("");
  const chosen = job?.resume_id ?? "";
  // Your general résumés, plus THIS job's own file (one Claude made or one
  // uploaded here), never one made or uploaded for another job (spec 059).
  const resumes = all.filter((r) => (!r.document_id && !r.uploaded_for_job) || r.id === chosen);
  // Two files with one name are told apart (spec 053).
  const names = resumeNames(resumes);
  if (!job) return null;
  // What Job Catcher will upload (spec 053): the one picked, else its résumé
  // type's, else your usual one. The list's first choice and View name it.
  const { resume: shown, from } = jobResumeShown(job, all, tracks);
  // The list shows that same file: its résumé type's when that's the one
  // used, and the first choice names the usual file it means.
  const value = chosen || (from === "type" && shown ? shown.id : "");
  const usual = jobResumeShown({}, all).resume;
  const usualName = usual ? (names.get(usual.id) ?? usual.filename) : "";
  const defaultLabel = `Your usual résumé${usualName ? ` (${usualName})` : ""}`;
  const viewButton = (r: { id: string; filename: string }) => (
    <Button
      variant="outline"
      size="sm"
      className="h-9 shrink-0 gap-1.5 pointer-coarse:h-11"
      aria-label={`View ${names.get(r.id) ?? r.filename}`}
      onClick={() => view(resumeFile(r.id, r.filename))}
    >
      <Eye className="h-3.5 w-3.5" aria-hidden /> View
    </Button>
  );
  const uploadButton = (text: string) => (
    <UploadFileButton
      label="Upload a résumé for this job"
      busy={upload.isPending}
      onFile={(file) => {
        setResume.reset();
        setPicked(file.name);
        upload.mutate({ savedJobId: job.id, file });
      }}
    >
      {text}
    </UploadFileButton>
  );
  return (
    // Text, then its buttons on their own line: with up to four controls the
    // row never squeezes, in the job pop-up or on a phone (spec 042).
    <section className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="min-w-0">
        {resumes.length > 0 ? (
          <label htmlFor={selectId} className="text-sm font-medium">
            Résumé for this job
          </label>
        ) : (
          <p className="text-sm font-medium">Résumé for this job</p>
        )}
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />
          Job Catcher uploads it and fills this application from it.
        </p>
        {setResume.isError && <p className="text-xs text-destructive">Couldn't save that. Try again.</p>}
        <UploadNote upload={upload} name={picked} done="It's this job's résumé now." />
      </div>
      <div className="flex w-full flex-wrap gap-2">
        {resumes.length > 0 && (
          <select
            id={selectId}
            aria-label="Résumé for this job"
            className="h-9 min-w-0 basis-full rounded-md border border-input bg-transparent px-3 text-sm shadow-sm pointer-coarse:h-11 pointer-coarse:text-base sm:basis-56 sm:flex-none"
            value={value}
            disabled={setResume.isPending || upload.isPending}
            onChange={(e) => {
              upload.reset();
              setResume.mutate({
                savedJobId: job.id,
                resumeId: e.target.value || null,
              });
            }}
          >
            <option value="">{defaultLabel}</option>
            {resumes.map((r) => (
              <option key={r.id} value={r.id}>
                {names.get(r.id) ?? r.filename}
              </option>
            ))}
          </select>
        )}
        {shown && !chosen && viewButton(shown)}
        <Button
          variant="outline"
          size="sm"
          className="h-9 shrink-0 gap-1.5 pointer-coarse:h-11"
          onClick={() => setBuilding(true)}
        >
          <Wand2 className="h-3.5 w-3.5" aria-hidden /> Build my résumé
        </Button>
        {!chosen && uploadButton("Upload a file")}
      </div>
      {/* This job's own file in a box of its own (spec 053): Replace and
          Remove act on it, apart from picking or building another. */}
      {chosen && shown && (
        <div
          role="group"
          aria-label="This job's résumé"
          className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-2"
        >
          <span className="flex min-w-0 basis-full items-center gap-1.5 text-sm sm:flex-1 sm:basis-auto">
            <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="truncate" title={names.get(shown.id) ?? shown.filename}>
              {names.get(shown.id) ?? shown.filename}
            </span>
          </span>
          {viewButton(shown)}
          {!shown.document_id && <RenameResumeButton resume={shown} className="h-9 md:h-9 pointer-coarse:h-11" />}
          {uploadButton("Replace")}
          <Button
            variant="ghost"
            size="sm"
            className="h-9 shrink-0 gap-1.5 pointer-coarse:h-11"
            aria-label="Remove it from this job"
            disabled={setResume.isPending}
            onClick={() => setResume.mutate({ savedJobId: job.id, resumeId: null })}
          >
            <X className="h-3.5 w-3.5" aria-hidden /> Remove
          </Button>
        </div>
      )}
      {/* Spec 047 C: this job's skills your résumé doesn't show, asked once. */}
      {skills && <JobSkillCards savedJobId={job.id} />}
      {viewer}
      <ResumeBuilderSheet
        savedJobId={job.id}
        jobTitle={job.job_listing?.title ?? ""}
        open={building}
        onClose={() => setBuilding(false)}
      />
    </section>
  );
}
