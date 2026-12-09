/**
 * Rename a résumé file (spec 059): a visible Rename by its name, on a phone
 * and a computer, never tucked away in a menu. The box changes the name only;
 * its .pdf or .docx ending stays (the server keeps it too).
 */
import { useEffect, useId, useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorText } from "@/components/scout/errorText";
import { useRenameResume } from "@/hooks/useApply";
import { cn } from "@/lib/utils";

const ENDING = /\.(pdf|docx?)$/i;

export function RenameResumeButton({
  resume,
  className,
}: {
  resume: { id: string; filename: string };
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rename = useRenameResume();
  const inputId = useId();
  const ending = resume.filename.match(ENDING)?.[0] ?? "";
  const stem = resume.filename.slice(0, resume.filename.length - ending.length);
  const [name, setName] = useState(stem);
  useEffect(() => {
    if (open) setName(stem);
  }, [open, stem]);
  const typed = name.trim();
  const problem = !typed ? "Give it a name." : typed.length > 115 ? "Shorter, please." : null;

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className={cn("h-11 shrink-0 gap-1 md:h-8", className)}
        aria-label={`Rename ${resume.filename}`}
        onClick={() => setOpen(true)}
      >
        <Pencil className="h-3.5 w-3.5" aria-hidden /> Rename
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) rename.reset();
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename résumé</DialogTitle>
            <DialogDescription>Job Catcher uploads it under this name.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (problem) return;
              if (typed === stem) return setOpen(false);
              rename.mutate(
                { id: resume.id, filename: typed + ending },
                {
                  onSuccess: (r) => {
                    setOpen(false);
                    toast.success(`Renamed to ${r.filename}`);
                  },
                },
              );
            }}
          >
            <div className="space-y-1">
              <Label htmlFor={inputId}>Name</Label>
              <div className="flex items-center gap-1.5">
                <Input
                  id={inputId}
                  className="h-11 md:h-9"
                  value={name}
                  maxLength={200}
                  onChange={(e) => setName(e.target.value)}
                  autoFocus
                />
                {ending && <span className="shrink-0 text-sm text-muted-foreground">{ending}</span>}
              </div>
              {typed && problem && <p className="text-xs text-destructive">{problem}</p>}
              {rename.isError && (
                <p role="alert" className="text-xs text-destructive">
                  {errorText(rename.error, "Couldn't rename it")}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button type="submit" className="h-11 md:h-9" disabled={!!problem || rename.isPending}>
                {rename.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                Rename
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
