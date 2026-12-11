/**
 * Report a problem (spec 044, FR-020): anyone signed in tells us what went
 * wrong, in their own words. It's sent with the page (its path, never the
 * query) and the app's version and device, to the owner's Bugs & ideas.
 * Nothing comes back but "Sent": the inbox is the owner's to read.
 *
 * Up to 3 screenshots go with it (spec 070 C): pasted (the Paste button, or
 * Ctrl+V anywhere in the form) or picked, each shown with a remove button.
 * Only the sender and the owner can open them again.
 */
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { Check, ClipboardPaste, ImagePlus, Loader2, MessageSquareWarning, Send, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { REPORT_SHOTS_MAX, REPORT_SHOT_ACCEPT, REPORT_SHOT_TYPES, reportShotProblem } from "@/lib/bugs";
import { appContext } from "@/lib/catchErrors";
import { cn } from "@/lib/utils";

const MAX = 2000;

/** A picture waiting to go with the report, with its preview. */
interface Shot {
  key: string;
  blob: Blob;
  url: string;
}

let nextShot = 0;

/** Pictures from a paste or a pick: the ones that can go, and why any can't. */
export function takeShots(
  files: (Blob & { name?: string })[],
  have: number,
): { ok: Blob[]; problem: string | null } {
  const room = REPORT_SHOTS_MAX - have;
  const ok: Blob[] = [];
  let problem: string | null = null;
  for (const f of files) {
    const why = reportShotProblem(f);
    if (why) problem = why;
    else if (ok.length < room) ok.push(f);
    else problem = `Up to ${REPORT_SHOTS_MAX} screenshots.`;
  }
  return { ok, problem };
}

/** The pictures on the clipboard, read when Paste is pressed; null when the
 * browser can't read them from a button (Firefox). */
async function clipboardPictures(): Promise<Blob[] | null> {
  const clip = navigator.clipboard as Clipboard | undefined;
  if (!clip || typeof clip.read !== "function") return null;
  const items = await clip.read();
  const out: Blob[] = [];
  for (const item of items) {
    const type = item.types.find((t) => (REPORT_SHOT_TYPES as readonly string[]).includes(t));
    if (type) out.push(await item.getType(type));
  }
  return out;
}

const PASTE_KEYS = "Press Ctrl+V (⌘V on a Mac) in the box to paste it.";

export function ReportProblemDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { pathname } = useLocation();
  const [what, setWhat] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
  const [shots, setShots] = useState<Shot[]>([]);
  const [shotProblem, setShotProblem] = useState<string | null>(null);
  // Pictures that didn't go with a sent report, in words.
  const [shotsFailed, setShotsFailed] = useState<string | null>(null);
  const live = useRef<Shot[]>([]);
  useEffect(() => {
    live.current = shots;
  }, [shots]);
  useEffect(() => () => live.current.forEach((s) => URL.revokeObjectURL(s.url)), []);

  const addShots = (files: (Blob & { name?: string })[]) => {
    if (!files.length) return;
    const { ok, problem } = takeShots(files, shots.length);
    setShotProblem(problem);
    if (!ok.length) return;
    setShots((have) => [
      ...have,
      ...ok.map((blob) => {
        nextShot += 1;
        return { key: `report-shot-${nextShot}`, blob, url: URL.createObjectURL(blob) };
      }),
    ]);
  };

  const removeShot = (key: string) => {
    const gone = shots.find((s) => s.key === key);
    if (gone) URL.revokeObjectURL(gone.url);
    setShots(shots.filter((s) => s.key !== key));
    setShotProblem(null);
  };

  const paste = async () => {
    try {
      const found = await clipboardPictures();
      if (found === null) return setShotProblem(`This browser can't paste from a button. ${PASTE_KEYS}`);
      if (!found.length) return setShotProblem("No picture on the clipboard. Copy a screenshot first.");
      addShots(found);
    } catch {
      setShotProblem(`The browser didn't let us read the clipboard. ${PASTE_KEYS}`);
    }
  };

  // Ctrl+V anywhere in the form: a picture is added, text pastes as text.
  const onPaste = (e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    addShots(files);
  };

  const clear = () => {
    shots.forEach((s) => URL.revokeObjectURL(s.url));
    setShots([]);
    setShotProblem(null);
    setShotsFailed(null);
    setWhat("");
  };

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next && state === "sent") {
      setState("idle");
      clear();
    }
  };

  const send = async () => {
    if (!what.trim() || state === "sending") return;
    setState("sending");
    setError("");
    setShotsFailed(null);
    let sent: { sent: boolean; id?: string | null } | null;
    try {
      sent = await api.post<{ sent: boolean; id?: string | null }>("/v1/bugs/report", {
        what: what.trim(),
        section: "app",
        place: pathname,
        context: appContext(),
      });
    } catch (err) {
      setState("idle");
      setError(
        (err as { status?: number } | null)?.status === 429
          ? "That's a lot of reports. Try again in an hour."
          : "Couldn't send it. Try again.",
      );
      return;
    }
    // The report is in; a picture that fails doesn't undo it, and says so.
    let failed = 0;
    let why = "";
    for (const shot of shots) {
      if (!sent?.id) {
        failed += 1;
        continue;
      }
      try {
        await api.upload(`/v1/bugs/report/${encodeURIComponent(sent.id)}/shots`, shot.blob);
      } catch (err) {
        failed += 1;
        why = (err as Error | null)?.message ?? "";
      }
    }
    if (failed)
      setShotsFailed(`${failed === 1 ? "1 picture" : `${failed} pictures`} didn't go${why ? `: ${why}` : "."}`);
    setState("sent");
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Report a problem</DialogTitle>
          <DialogDescription>
            Say what happened and what you expected. We see this page&apos;s address and
            your device, never your answers or passwords.
          </DialogDescription>
        </DialogHeader>
        {state === "sent" ? (
          <div className="grid gap-2">
            <p role="status" className="flex items-center gap-2 text-sm font-medium text-done">
              <Check className="h-4 w-4" aria-hidden /> Sent. Thank you: we&apos;ll look into it.
            </p>
            {shotsFailed && (
              <p role="alert" className="text-sm text-destructive">
                {shotsFailed}
              </p>
            )}
          </div>
        ) : (
          <div className="grid gap-3" onPaste={onPaste}>
            <Textarea
              aria-label="What happened?"
              placeholder="The Save button did nothing on a job"
              rows={5}
              maxLength={MAX}
              autoFocus
              value={what}
              onChange={(e) => setWhat(e.target.value)}
            />
            <div className="grid gap-2">
              {shots.length > 0 && (
                <ul className="flex flex-wrap gap-2" aria-label="Screenshots">
                  {shots.map((s, i) => (
                    <li key={s.key} className="relative">
                      <img
                        src={s.url}
                        alt={`Screenshot ${i + 1}`}
                        className="h-16 w-16 rounded-md border object-cover pointer-coarse:h-20 pointer-coarse:w-20"
                      />
                      <button
                        type="button"
                        onClick={() => removeShot(s.key)}
                        aria-label={`Remove screenshot ${i + 1}`}
                        className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full border bg-background shadow-sm"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {shots.length < REPORT_SHOTS_MAX && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" size="sm" className="max-md:min-h-11" onClick={paste}>
                    <ClipboardPaste aria-hidden /> Paste screenshot
                  </Button>
                  <label
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                      "cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring max-md:min-h-11",
                    )}
                  >
                    <ImagePlus aria-hidden /> {shots.length ? "Add another" : "Add a picture"}
                    <input
                      type="file"
                      accept={REPORT_SHOT_ACCEPT}
                      multiple
                      className="sr-only"
                      aria-label="Add a screenshot"
                      onChange={(e) => {
                        addShots(Array.from(e.target.files ?? []));
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                Up to {REPORT_SHOTS_MAX} screenshots (PNG, JPEG or WebP, 5 MB each). Only you and the team
                can see them.
              </p>
              {shotProblem && (
                <p role="alert" className="text-xs text-destructive">
                  {shotProblem}
                </p>
              )}
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        )}
        <DialogFooter className="flex-row justify-end gap-2">
          {state === "sent" ? (
            <Button onClick={() => close(false)}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button onClick={send} disabled={!what.trim() || state === "sending"} className="gap-1.5">
                {state === "sending" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Send className="h-4 w-4" aria-hidden />
                )}
                Send
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Report a problem, from anywhere (spec 050): the sidebar's foot on a
 * computer, the top bar on a phone, the crash screen. The report carries the
 * page you were on when you pressed it.
 */
export function ReportProblemButton({
  variant,
  className,
}: {
  variant: "sidebar" | "icon" | "button";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const show = () => setOpen(true);
  return (
    <>
      {variant === "icon" ? (
        <button
          type="button"
          aria-label="Report a problem"
          onClick={show}
          className={cn(
            "flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground active:bg-accent",
            className,
          )}
        >
          <MessageSquareWarning className="h-5 w-5" aria-hidden />
        </button>
      ) : variant === "sidebar" ? (
        <button
          type="button"
          onClick={show}
          className={cn(
            "flex min-h-11 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
            className,
          )}
        >
          <MessageSquareWarning className="h-4 w-4 shrink-0" aria-hidden />
          Report a problem
        </button>
      ) : (
        <Button variant="outline" className={cn("gap-2", className)} onClick={show}>
          <MessageSquareWarning className="h-4 w-4" aria-hidden /> Report a problem
        </Button>
      )}
      <ReportProblemDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
