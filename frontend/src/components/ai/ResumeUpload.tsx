import { useRef, useState } from "react";
import { FileText, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { type ResumeRecord, useResumes, useUploadResume } from "@/hooks/useAI";
import { useSetMasterResume } from "@/hooks/useApply";
import { errorText } from "@/components/scout/errorText";
import { mainResume } from "@/lib/resumeChoice";
import { cn } from "@/lib/utils";

const ALLOWED_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];
const MAX_SIZE_MB = 10;
export const RESUME_ACCEPT =
  ".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * Upload one résumé file, once (spec 050 B): a second pick or drop while one
 * is on its way is ignored, the same file again is the one already there, and
 * every outcome says so in a toast. When the main résumé is a different one
 * the person picked, the toast asks before moving it.
 */
export function useResumeUploader(onUploaded?: (resume: ResumeRecord) => void) {
  const upload = useUploadResume();
  const setMaster = useSetMasterResume();
  const busy = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const handleFile = (file: File) => {
    if (busy.current) return;
    setError(null);
    if (!ALLOWED_TYPES.includes(file.type)) {
      setError("Only PDF and DOCX files are supported.");
      return;
    }
    if (file.size > MAX_SIZE_MB * 1024 * 1024) {
      setError(`File must be under ${MAX_SIZE_MB} MB.`);
      return;
    }
    busy.current = true;
    upload.mutate(file, {
      onSuccess: (resume) => {
        if (resume.already_had) toast.success("You already have this résumé", { description: resume.filename });
        else toast.success("Résumé added", { description: resume.filename });
        if (resume.ask_master) {
          toast("Make it your main résumé too?", {
            description: "Your main résumé is a different one you picked.",
            action: {
              label: "Make main",
              onClick: () =>
                setMaster.mutate(resume.id, {
                  onSuccess: () => toast.success("Main résumé changed"),
                  onError: (e) => toast.error(errorText(e, "Couldn't change your main résumé")),
                }),
            },
          });
        }
        onUploaded?.(resume);
      },
      onError: (e) => toast.error(errorText(e, "Upload failed. Try again.")),
      onSettled: () => {
        busy.current = false;
      },
    });
  };

  return { handleFile, pending: upload.isPending, error, failed: upload.isError };
}

/** `onUploaded`: told about the new résumé once it's saved (the Welcome reads it next).
 * `showMain`: say which résumé is the main one above the drop zone. */
export function ResumeUpload({
  onUploaded,
  showMain = false,
}: { onUploaded?: (resume: ResumeRecord) => void; showMain?: boolean } = {}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const { handleFile, pending, error, failed } = useResumeUploader(onUploaded);
  const { data: resumes = [] } = useResumes();
  const main = showMain ? mainResume(resumes) : undefined;

  const pick = () => {
    if (!pending) inputRef.current?.click();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  };

  return (
    <div className="space-y-3">
      {main && (
        <p className="flex min-w-0 items-center gap-2 text-sm">
          <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate font-medium" title={main.filename}>
            {main.filename}
          </span>
          <span className="shrink-0 rounded bg-primary/10 px-1.5 text-xs text-primary">Main résumé</span>
        </p>
      )}

      <div
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed p-8 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          dragOver ? "border-primary bg-primary/5" : "border-muted-foreground/25 hover:border-primary/50",
          pending && "pointer-events-none opacity-50",
        )}
        onClick={pick}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            pick();
          }
        }}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        role="button"
        tabIndex={0}
        aria-disabled={pending}
        aria-label="Upload résumé"
      >
        {pending ? (
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        ) : (
          <Upload className="h-8 w-8 text-muted-foreground" />
        )}
        <div>
          <p className="text-sm font-medium">
            {pending ? "Uploading…" : "Drop your résumé here or click to browse"}
          </p>
          <p className="text-xs text-muted-foreground">PDF or DOCX, up to 10 MB</p>
        </div>
      </div>
      {/* Outside the drop zone: its own click never bubbles into a second pick. */}
      <input
        ref={inputRef}
        type="file"
        accept={RESUME_ACCEPT}
        className="hidden"
        data-testid="resume-file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = ""; // the same file can be picked again later
          if (f) handleFile(f);
        }}
      />

      {error && <p className="text-xs text-destructive">{error}</p>}
      {failed && <p className="text-xs text-destructive">Upload failed. Please try again.</p>}
    </div>
  );
}
