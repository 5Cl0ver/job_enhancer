import { useRef, useState } from "react";
import { Check, FileText, Loader2, Upload } from "lucide-react";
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
 * A PDF or Word file, by its type or, when the browser gives none or another
 * name for it, by its name (spec 054): the server reads what the file really
 * is either way.
 */
export function looksLikeResume(file: File): boolean {
  return ALLOWED_TYPES.includes(file.type) || /\.(pdf|docx)$/i.test(file.name);
}

/** What the last pick came to, in words that stay under the box (spec 055). */
export interface UploadNote {
  tone: "busy" | "done" | "error";
  text: string;
}

/**
 * Upload one résumé file, once (spec 050 B): the same file again is the one
 * already there, and every outcome says so (spec 054: never nothing). A pick
 * while one is on its way says to wait. When the main résumé is a different
 * one the person picked, the toast asks before moving it. `note` keeps what
 * the last pick came to until the next one (spec 055): a toast fades.
 */
export function useResumeUploader(onUploaded?: (resume: ResumeRecord) => void) {
  const upload = useUploadResume();
  const setMaster = useSetMasterResume();
  const busy = useRef(false);
  const [note, setNote] = useState<UploadNote | null>(null);

  const refuse = (text: string) => {
    setNote({ tone: "error", text });
    toast.error(text);
  };

  const handleFile = (file: File) => {
    if (busy.current) {
      toast("Still uploading your last file", { description: "Pick this one again once it's in." });
      return;
    }
    setNote(null);
    if (!looksLikeResume(file)) return refuse(`${file.name} isn't a PDF or Word (.docx) file.`);
    if (file.size === 0) return refuse(`${file.name} is empty.`);
    if (file.size > MAX_SIZE_MB * 1024 * 1024) return refuse(`${file.name} is over ${MAX_SIZE_MB} MB.`);
    busy.current = true;
    setNote({ tone: "busy", text: `Uploading ${file.name}…` });
    upload.mutate(file, {
      onSuccess: (resume) => {
        if (resume.already_had) {
          setNote({ tone: "done", text: `You already have ${resume.filename}` });
          toast.success("You already have this résumé", { description: resume.filename });
        } else {
          setNote({ tone: "done", text: `Added ${resume.filename}` });
          toast.success("Résumé added", { description: resume.filename });
        }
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
      onError: (e) => refuse(errorText(e, "Upload failed. Try again.")),
      onSettled: () => {
        busy.current = false;
      },
    });
  };

  return { handleFile, pending: upload.isPending, note };
}

/** The line under an upload control: what the last pick came to (spec 055). */
export function UploadNoteLine({ note }: { note: UploadNote | null }) {
  if (!note) return null;
  if (note.tone === "error")
    return (
      <p role="alert" className="break-words text-sm text-destructive">
        {note.text}
      </p>
    );
  return (
    <p role="status" aria-live="polite" className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
      {note.tone === "busy" ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
      ) : (
        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden />
      )}
      <span className="break-words">{note.text}</span>
    </p>
  );
}

/** `onUploaded`: told about the new résumé once it's saved (the Welcome reads it next).
 * `showMain`: say which résumé is the main one above the drop zone. */
export function ResumeUpload({
  onUploaded,
  showMain = false,
}: { onUploaded?: (resume: ResumeRecord) => void; showMain?: boolean } = {}) {
  const [dragOver, setDragOver] = useState(false);
  const { handleFile, pending, note } = useResumeUploader(onUploaded);
  const { data: resumes = [] } = useResumes();
  const main = showMain ? mainResume(resumes) : undefined;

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

      {/* The drop zone is the file box's own label (spec 054): a click or a
          tap opens the browser's file chooser itself, no script in between,
          and the box is a real one inside it (Tab, then Enter or Space). */}
      <label
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed p-8 text-center transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
          dragOver ? "border-primary bg-primary/5" : "border-muted-foreground/25 hover:border-primary/50",
          pending && "pointer-events-none opacity-50",
        )}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
      >
        <input
          type="file"
          accept={RESUME_ACCEPT}
          className="sr-only"
          aria-label="Upload résumé"
          data-testid="resume-file"
          disabled={pending}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = ""; // the same file can be picked again later
            if (f) handleFile(f);
          }}
        />
        {pending ? (
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" aria-hidden />
        ) : (
          <Upload className="h-8 w-8 text-muted-foreground" aria-hidden />
        )}
        <span>
          <span className="block text-sm font-medium">
            {pending ? "Uploading…" : "Drop your résumé here or click to browse"}
          </span>
          <span className="block text-xs text-muted-foreground">PDF or DOCX, up to 10 MB</span>
        </span>
      </label>

      {/* What the last pick came to, until the next one (spec 055). */}
      <UploadNoteLine note={note} />
    </div>
  );
}
