/**
 * A cover letter from the first day (spec 061, US9), in Me › Cover letters.
 * Two ways in, neither needing stories:
 * - "Upload a letter": your own PDF, Word or .txt file.
 * - "Write a draft": pick a job; Smart boost writes a draft from the job and
 *   your Main résumé, or (no Smart boost, or it can't right now) a plain
 *   letter to fill in. The note above it says which, in plain words. Fill in
 *   the parts in [brackets], then keep it.
 * Which job uses a letter is picked on the job's page, as before.
 */
import { useEffect, useState } from "react";
import { Loader2, PenLine, Upload } from "lucide-react";
import { toast } from "sonner";
import { FileButton } from "@/components/common/FileButton";
import { LetterAllowanceNote } from "@/components/common/LetterAllowanceNote";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/components/scout/errorText";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import {
  type LetterDraft,
  hasBlanks,
  useDraftCoverLetter,
  useSaveCoverLetter,
  useUploadCoverLetter,
} from "@/hooks/useCoverLetters";

export const LETTER_ACCEPT =
  ".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain";

export function LetterStartCard({ startJob }: { startJob?: string | null }) {
  const upload = useUploadCoverLetter();
  const draft = useDraftCoverLetter();
  const keep = useSaveCoverLetter();
  const { data: jobs } = useSavedJobs();
  const [job, setJob] = useState<string>(startJob ?? "");
  const [open, setOpen] = useState(!!startJob);
  const [got, setGot] = useState<LetterDraft | null>(null);
  const [text, setText] = useState("");
  const live = (jobs ?? []).filter((j) => !j.is_archived);

  // Opened from a job ("Write a draft without stories"): that job, picked.
  useEffect(() => {
    if (startJob) {
      setJob(startJob);
      setOpen(true);
    }
  }, [startJob]);

  const write = () =>
    draft.mutate(job || null, {
      onSuccess: (d) => {
        setGot(d);
        setText(d.text);
      },
    });
  const blanks = hasBlanks(text);

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 py-4">
        <div className="flex flex-wrap gap-2">
          <FileButton
            label="Upload a cover letter"
            accept={LETTER_ACCEPT}
            size="default"
            disabled={upload.isPending}
            onFile={(file) =>
              upload.mutate(file, {
                onSuccess: () => toast.success(`${file.name} is in your cover letters`),
                onError: (e) => toast.error(errorText(e, "Couldn't upload that letter. Try again.")),
              })
            }
          >
            {upload.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />}
            Upload a letter
          </FileButton>
          <Button variant={open ? "secondary" : "outline"} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            <PenLine aria-hidden /> Write a draft
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          A PDF, Word or .txt file. No stories needed for a draft: it starts from the job and your Main résumé.
        </p>
        <LetterAllowanceNote className="-mt-2" />

        {open && (
          <div className="flex flex-col gap-3 border-t border-divider pt-4">
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              For which job?
              <select
                className="h-11 w-full min-w-0 rounded-lg border border-input bg-card px-3 text-base font-normal md:h-9 md:text-sm"
                value={job}
                onChange={(e) => setJob(e.target.value)}
              >
                <option value="">No job yet (a general letter)</option>
                {live.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.job_listing.title} · {j.job_listing.company}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Button onClick={write} disabled={draft.isPending}>
                {draft.isPending && <Loader2 className="animate-spin" aria-hidden />}
                {got ? "Start over" : "Write my draft"}
              </Button>
              {draft.isPending ? (
                <p role="status" className="text-xs text-muted-foreground">
                  Writing… this can take up to a minute.
                </p>
              ) : (
                <LetterAllowanceNote />
              )}
            </div>
            {draft.isError && (
              <p role="alert" className="text-sm text-problem">
                {errorText(draft.error, "Couldn't start a draft. Try again.")}
              </p>
            )}
            {got && (
              <>
                <p
                  role="status"
                  className={got.how === "smart_boost" ? "text-sm text-boost" : "text-sm text-muted-foreground"}
                >
                  {got.note}
                </p>
                <Textarea
                  aria-label="Your letter"
                  rows={14}
                  className="text-base leading-relaxed md:text-sm"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                {blanks && (
                  <p className="text-sm text-needs">Fill in the parts in [brackets], then keep it.</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={blanks || !text.trim() || keep.isPending}
                    onClick={() =>
                      keep.mutate(text, {
                        onSuccess: () => {
                          toast.success("Kept in your cover letters. Pick it for a job on the job's page.");
                          setGot(null);
                          setText("");
                          setOpen(false);
                        },
                      })
                    }
                  >
                    {keep.isPending && <Loader2 className="animate-spin" aria-hidden />}
                    Keep this letter
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setGot(null);
                      setText("");
                    }}
                  >
                    Throw it away
                  </Button>
                </div>
                {keep.isError && (
                  <p role="alert" className="text-sm text-problem">
                    {errorText(keep.error, "Couldn't keep it. Try again.")}
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
