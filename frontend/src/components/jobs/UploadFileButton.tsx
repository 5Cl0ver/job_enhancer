import { useRef } from "react";
import { Check, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";

/** What a job's own file may be (spec 042): a PDF or a Word file. */
const ACCEPT =
  ".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** The server's words when it refused the file (400), else a plain retry. */
export function uploadError(error: unknown): string {
  const e = error as { status?: number; message?: string } | null;
  return e?.status === 400 && e.message ? e.message : "Couldn't upload that. Try again.";
}

/**
 * What one upload box is doing, in words (spec 052): "Uploading …",
 * "Uploaded …" or why it failed. Read out by screen readers as it changes.
 */
export function UploadNote({
  upload,
  name,
  done,
}: {
  upload: { isPending: boolean; isSuccess: boolean; isError: boolean; error: unknown };
  /** The picked file's name. */
  name: string;
  /** What the finished upload means ("It's this job's résumé now."). */
  done: string;
}) {
  let text = "";
  let tone = "text-muted-foreground";
  if (upload.isPending) text = `Uploading ${name}…`;
  else if (upload.isSuccess) text = `Uploaded ${name}. ${done}`;
  else if (upload.isError) {
    text = uploadError(upload.error);
    tone = "text-destructive";
  }
  return (
    <p role="status" aria-live="polite" className={`flex items-center gap-1.5 break-words text-xs ${tone}`}>
      {upload.isPending && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />}
      {upload.isSuccess && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden />}
      {text}
    </p>
  );
}

/**
 * "Upload a file" (spec 042): pick a PDF or Word file from the phone or
 * computer. `label` names it for screen readers ("Upload a résumé for this job").
 */
export function UploadFileButton({
  label,
  busy,
  onFile,
  children = "Upload a file",
}: {
  label: string;
  busy: boolean;
  onFile: (file: File) => void;
  children?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="hidden"
        aria-label={label}
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Cleared, so picking the same file again still uploads it.
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
      <Button
        variant="outline"
        size="sm"
        className="h-9 shrink-0 gap-1.5 pointer-coarse:h-11"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        ) : (
          <Upload className="h-3.5 w-3.5" aria-hidden />
        )}
        {busy ? "Uploading…" : children}
      </Button>
    </>
  );
}
