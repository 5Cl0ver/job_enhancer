import { useEffect, useId, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Download, Eye, Loader2, Mail, Pencil, Plus, Wand2 } from "lucide-react";
import { LetterBuilderSheet } from "@/components/jobs/LetterBuilderSheet";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { documentFile, pdfName, useFileViewer } from "@/components/common/FileViewer";
import { saveBlob } from "@/components/common/PdfViewer";
import { UploadFileButton, UploadNote } from "@/components/jobs/UploadFileButton";
import { useUpdateDocument } from "@/hooks/useAI";
import {
  useCoverLetters,
  useSetJobCoverLetter,
  useUploadJobCoverLetter,
  useWriteJobCoverLetter,
  type CoverLetterItem,
} from "@/hooks/useCoverLetters";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import { api } from "@/lib/api";
import { localDay } from "@/lib/dates";
import { groupLetters } from "@/lib/jobFiles";
import { useUsesClaude } from "@/hooks/useUsesClaude";
import { cn } from "@/lib/utils";
import type { GeneratedDocument } from "@/types/api";

const MAX_CHARS = 10_000;

/** What the job page and Settings say when there's no letter at all. Claude
 * is named only for someone who uses it (spec 069 B, `useUsesClaude`). */
export function noLetterYet(usesClaude: boolean): string {
  return usesClaude
    ? "None yet. Claude writes one when an application asks for it."
    : "None yet. Write a draft, or upload a letter of your own.";
}

const day = (iso: string) => localDay(iso);

/** "Cover letter - Northwind Labs.pdf": the name it's shown and downloaded under. */
export const letterFileName = (company?: string | null) => pdfName("Cover letter", company);

/** "For this job · Nov 25", or the job it was written for. An uploaded
 * letter goes by its own file name (spec 060). */
function labelOf(letter: CoverLetterItem, jobListingId: string) {
  if (letter.file_name) return `${letter.file_name} · ${day(letter.created_at)}`;
  return jobLabel(letter, jobListingId);
}

/** The job a letter is for, and its day (never the file name). */
function jobLabel(letter: CoverLetterItem, jobListingId: string) {
  if (letter.job_listing_id === jobListingId) return `For this job · ${day(letter.created_at)}`;
  return `${letter.company || letter.job_title || "Another job"} · ${day(letter.created_at)}`;
}

/**
 * View a cover letter in the app, download it, and change its text (the PDF
 * is drawn from the text, so it's remade). Returns the buttons and the editor
 * separately, so the editor can take the row's full width.
 */
function useLetterActions(id: string, filename: string, uploaded: boolean) {
  const [text, setText] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const update = useUpdateDocument();
  const { view, viewer } = useFileViewer();
  const editing = text !== null;

  // The letter as it is now (with the user's last edit), fetched on Edit.
  const edit = async () => {
    setOpening(true);
    setOpenFailed(false);
    try {
      const doc = await api.get<GeneratedDocument>(`/v1/ai/documents/${id}`);
      setText(doc.edited_content ?? doc.content);
    } catch {
      setOpenFailed(true);
    } finally {
      setOpening(false);
    }
  };
  // Straight to the phone or computer's downloads, under its readable name.
  const download = async () => {
    setSaving(true);
    setSaveFailed(false);
    try {
      saveBlob(await api.getBlob(documentFile(id, filename).path), filename);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  };
  const tooLong = (text ?? "").length > MAX_CHARS;
  const words = (text ?? "").trim() ? (text ?? "").trim().split(/\s+/).length : 0;
  const button = "h-9 gap-1.5 pointer-coarse:h-11";

  const buttons = (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        size="sm"
        className={button}
        aria-label={`View ${filename}`}
        onClick={() => view(documentFile(id, filename))}
      >
        <Eye className="h-3.5 w-3.5" aria-hidden /> View
      </Button>
      <Button
        variant="outline"
        size="sm"
        className={button}
        aria-label={`Download ${filename}`}
        disabled={saving}
        onClick={download}
      >
        {saving ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        ) : (
          <Download className="h-3.5 w-3.5" aria-hidden />
        )}
        Download
      </Button>
      {/* An uploaded letter is its own file: it goes out as it is (spec 042). */}
      {!editing && !uploaded && (
        <Button variant="outline" size="sm" className={button} disabled={opening} onClick={edit}>
          {opening ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <Pencil className="h-3.5 w-3.5" aria-hidden />
          )}
          Edit text
        </Button>
      )}
    </div>
  );

  const editor = (
    <>
      {openFailed && <p className="text-sm text-destructive">Couldn't open the letter. Try again.</p>}
      {saveFailed && <p className="text-sm text-destructive">Couldn't download the letter. Try again.</p>}
      {editing && (
        <div className="space-y-2">
          <Textarea
            aria-label="Cover letter text"
            className="min-h-56 text-sm"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              className="gap-1.5"
              disabled={update.isPending || !text.trim() || tooLong}
              onClick={() => update.mutate({ id, edited_content: text }, { onSuccess: () => setText(null) })}
            >
              {update.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
              Save and remake the PDF
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setText(null)}>
              Cancel
            </Button>
            <span className="text-xs text-muted-foreground">{words} words</span>
          </div>
          {tooLong && <p className="text-sm text-destructive">That's too long for a cover letter.</p>}
          {update.isError && <p className="text-sm text-destructive">Couldn't save that. Try again.</p>}
        </div>
      )}
      {viewer}
    </>
  );
  return { buttons, editor };
}

/**
 * One cover letter, shaped like a résumé row (spec 039): its name and date,
 * then View (in the app), Download and Edit text. The same row on the job
 * page, the application page and Settings.
 */
export function CoverLetterRow({
  id,
  filename,
  sub,
  uploaded = false,
}: {
  id: string;
  filename: string;
  sub?: string;
  /** Your own file (spec 042): View and Download, never Edit text. */
  uploaded?: boolean;
}) {
  const { buttons, editor } = useLetterActions(id, filename, uploaded);
  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-1.5">
          <Mail className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0">
            <p className="break-words text-sm">{filename}</p>
            {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
          </div>
        </div>
        {buttons}
      </div>
      {editor}
    </div>
  );
}

/**
 * "Write your own" (spec 040): type or paste a letter, and it is this job's,
 * its PDF drawn like Claude's, so Job Catcher attaches it. No AI, no Docs.
 */
function WriteLetter({
  savedJobId,
  replaces,
  beside,
}: {
  savedJobId: string;
  replaces: boolean;
  /** Shown next to "Write your own" while it's closed ("Upload a file"). */
  beside?: ReactNode;
}) {
  const [text, setText] = useState<string | null>(null);
  const write = useWriteJobCoverLetter();
  if (text === null) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          className="h-9 gap-1.5 pointer-coarse:h-11"
          onClick={() => {
            write.reset();
            setText("");
          }}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden /> Write your own
        </Button>
        {beside}
      </div>
    );
  }
  const tooLong = text.length > MAX_CHARS;
  return (
    <div className="space-y-2">
      <Textarea
        aria-label="Your cover letter"
        placeholder="Type or paste your cover letter. Your name and contact go on top by themselves."
        className="min-h-56 text-sm"
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
      />
      {replaces && (
        <p className="text-xs text-muted-foreground">
          It becomes this job's letter in place of the one above.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          className="gap-1.5 pointer-coarse:h-11"
          disabled={write.isPending || !text.trim() || tooLong}
          onClick={() => write.mutate({ savedJobId, text }, { onSuccess: () => setText(null) })}
        >
          {write.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
          Save for this job
        </Button>
        <Button size="sm" variant="ghost" className="pointer-coarse:h-11" onClick={() => setText(null)}>
          Cancel
        </Button>
      </div>
      {tooLong && <p className="text-sm text-destructive">That's too long for a cover letter.</p>}
      {write.isError && <p className="text-sm text-destructive">Couldn't save that. Try again.</p>}
    </div>
  );
}

/**
 * "Cover letter for this job" (spec 031; spec 039 made it always there): the
 * letter Job Catcher attaches to a cover-letter upload box, or pastes into a
 * cover-letter text box, on this job's application. View it, download it,
 * change its text, or pick another (or None). With no letter yet it says so.
 *
 * On the application page (`bare`, inside its card) the run's `letter` (null
 * = none) stands in until the saved jobs are in.
 */
export function JobCoverLetterPicker({
  jobListingId,
  company,
  letter,
  bare = false,
}: {
  jobListingId: string;
  /** The job's company, for the file name. */
  company?: string | null;
  letter?: { id: string; filename: string } | null;
  bare?: boolean;
}) {
  const { data: saved } = useSavedJobs();
  const usesClaude = useUsesClaude();
  const { data: listed, isError: listFailed } = useCoverLetters();
  const letters = listed ?? [];
  const setLetter = useSetJobCoverLetter();
  const upload = useUploadJobCoverLetter();
  const [building, setBuilding] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [picking, setPicking] = useState("");
  const selectId = useId();
  const job = saved?.find((sj) => sj.job_listing_id === jobListingId);
  // `?build=letter` (the Ask bar's "write my letter for …", spec 048 B)
  // opens the builder once, like `?build=resume` does for the résumé.
  const [params, setParams] = useSearchParams();
  const askedToBuild = !bare && params.get("build") === "letter";
  useEffect(() => {
    if (!askedToBuild || !job) return;
    setBuilding(true);
    setParams(
      (p) => {
        p.delete("build");
        return p;
      },
      { replace: true },
    );
  }, [askedToBuild, job, setParams]);
  // Not a saved job (and no run to speak for it): nothing to show.
  if (!job && letter === undefined) return null;
  // Nothing until the letters are in: never a flash of "None yet".
  if (listed === undefined && !listFailed) return null;
  const chosen = job ? (job.cover_letter_id ?? "") : (letter?.id ?? "");
  const picked = letters.find((l) => l.id === chosen);
  // This job's own letters first, then the newest few others; the rest
  // behind "Show all" (spec 052: one list had ~90 letters).
  const groups = groupLetters(letters, jobListingId, chosen, showAll);
  const own = !picked || picked.job_listing_id === jobListingId;
  const uploaded = !!picked?.file_name;
  // Your own file keeps its own name (spec 042).
  const filename = picked?.file_name || letterFileName(own ? company || picked?.company : picked?.company);
  const verb = uploaded ? "Uploaded" : "Written";
  const sub =
    picked && (own ? `${verb} ${day(picked.created_at)}` : `${verb} for ${jobLabel(picked, jobListingId)}`);

  return (
    <section className={cn("space-y-3", !bare && "rounded-lg border p-4")}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          {!bare &&
            (job && letters.length > 0 ? (
              <label htmlFor={selectId} className="text-sm font-medium">
                Cover letter for this job
              </label>
            ) : (
              <p className="text-sm font-medium">Cover letter for this job</p>
            ))}
          <p className="text-xs text-muted-foreground">Job Catcher attaches it, or pastes it into a cover-letter box.</p>
          {setLetter.isError && <p className="text-xs text-destructive">Couldn't save that. Try again.</p>}
          <UploadNote upload={upload} name={picking} done="It's this job's cover letter now." />
        </div>
        {job && letters.length > 0 && (
          <div className="flex w-full min-w-0 flex-col gap-1 sm:w-56">
          <select
            id={selectId}
            aria-label="Cover letter for this job"
            className="h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-sm shadow-sm pointer-coarse:h-11 pointer-coarse:text-base sm:w-56"
            value={chosen}
            disabled={setLetter.isPending}
            onChange={(e) => {
              upload.reset();
              setLetter.mutate({ savedJobId: job.id, coverLetterId: e.target.value || null });
            }}
          >
            <option value="">None</option>
            {groups.thisJob.length > 0 && (
              <optgroup label="For this job">
                {groups.thisJob.map((l) => (
                  <option key={l.id} value={l.id}>
                    {labelOf(l, jobListingId)}
                  </option>
                ))}
              </optgroup>
            )}
            {groups.others.length > 0 && (
              <optgroup label={showAll ? "All other letters" : "Recent letters"}>
                {groups.others.map((l) => (
                  <option key={l.id} value={l.id}>
                    {labelOf(l, jobListingId)}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {(groups.hidden > 0 || showAll) && (
            <button
              type="button"
              className="min-h-11 self-start text-xs text-primary underline-offset-2 hover:underline sm:min-h-0"
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? "Show fewer letters" : `Show all ${letters.length} letters`}
            </button>
          )}
          </div>
        )}
      </div>
      {chosen && (picked || letter) ? (
        <CoverLetterRow key={chosen} id={chosen} filename={filename} sub={sub || undefined} uploaded={uploaded} />
      ) : (
        <p className="text-sm text-muted-foreground">
          {letters.length
            ? "None for this job: Job Catcher leaves the cover-letter box."
            : listFailed
              ? "Couldn't load your cover letters. Try again later."
              : job
                ? usesClaude
                  ? "None yet. Write your own or upload a file, or Claude writes one when an application asks for it."
                  : "None yet. Write your own, build one, or upload a file."
                : noLetterYet(usesClaude)}
        </p>
      )}
      {job && (
        <WriteLetter
          savedJobId={job.id}
          replaces={!!chosen}
          beside={
            <>
              {/* Spec 047 C: from your own hooks and stories, no AI. */}
              <Button
                variant="outline"
                size="sm"
                className="h-9 gap-1.5 pointer-coarse:h-11"
                onClick={() => setBuilding(true)}
              >
                <Wand2 className="h-3.5 w-3.5" aria-hidden /> Build my letter
              </Button>
              <UploadFileButton
                label="Upload a cover letter for this job"
                busy={upload.isPending}
                onFile={(file) => {
                  setLetter.reset();
                  setPicking(file.name);
                  upload.mutate({
                    savedJobId: job.id,
                    file,
                    job: {
                      listingId: jobListingId,
                      title: job.job_listing?.title,
                      company: company ?? job.job_listing?.company,
                    },
                  });
                }}
              />
            </>
          }
        />
      )}
      {job && (
        <LetterBuilderSheet
          savedJobId={job.id}
          open={building}
          replaces={!!chosen}
          onClose={() => setBuilding(false)}
        />
      )}
    </section>
  );
}
