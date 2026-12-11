import { useRef, useState } from "react";
import { Crown, FileText, Loader2, Pencil, Replace, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FileButton } from "@/components/common/FileButton";
import { RenameResumeButton } from "@/components/common/RenameResumeButton";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { RESUME_ACCEPT, ResumeUpload, UploadNoteLine, useResumeUploader } from "@/components/ai/ResumeUpload";
import { errorText } from "@/components/scout/errorText";
import { type ResumeRecord, useResumes } from "@/hooks/useAI";
import { useUsesClaude } from "@/hooks/useUsesClaude";
import {
  useDeleteFact,
  useDeleteResume,
  useEditFact,
  useFacts,
  useMakeUsualResume,
  useSetMasterResume,
} from "@/hooks/useApply";
import { resumeFile, useFileViewer, type ViewFile } from "@/components/common/FileViewer";
import { deletePlan, mainResume, sentResume, splitRoles } from "@/lib/resumeChoice";

const badge = "shrink-0 rounded px-1.5 text-xs";

function ResumeRow({
  r,
  all,
  onView,
  replacer,
}: {
  r: ResumeRecord;
  all: ResumeRecord[];
  onView: (f: ViewFile) => void;
  replacer: Replacer;
}) {
  const setMaster = useSetMasterResume();
  const makeUsual = useMakeUsualResume();
  const del = useDeleteResume();
  const made = !!r.document_id;
  const split = splitRoles(all);
  const isMain = !made && mainResume(all)?.id === r.id;
  const isSent = !made && sentResume(all)?.id === r.id;
  const plan = deletePlan(all, r);
  const busy = setMaster.isPending || makeUsual.isPending || del.isPending;

  const makeMain = () => {
    // Main and sent the same résumé: both move together (the server's rule).
    if (split) {
      setMaster.mutate(r.id, {
        onSuccess: () => toast.success(`${r.filename} is your main résumé`),
        onError: (e) => toast.error(errorText(e, "Couldn't change your main résumé")),
      });
    } else {
      makeUsual.mutate(r.id, {
        onSuccess: () => toast.success(`${r.filename} is your main résumé`),
        onError: (e) => toast.error(errorText(e, "Couldn't change your main résumé")),
      });
    }
  };
  const send = () =>
    makeUsual.mutate(r.id, {
      onSuccess: () => toast.success(`${r.filename} is sent with applications`),
      onError: (e) => toast.error(errorText(e, "Couldn't change that")),
    });
  const remove = () => {
    if (!window.confirm(plan.text)) return;
    del.mutate(r.id, {
      onSuccess: () => toast.success(`Deleted ${r.filename}`),
      onError: (e) => toast.error(errorText(e, "Couldn't delete it")),
    });
  };

  return (
    <li className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
      <button
        type="button"
        className="flex min-h-11 min-w-0 items-center gap-1.5 text-left text-sm hover:underline md:min-h-0"
        title={`Open ${r.filename}`}
        onClick={() => onView(resumeFile(r.id, r.filename))}
      >
        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">{r.filename}</span>
        {isMain && <span className={`${badge} bg-primary/10 text-primary`}>Main résumé</span>}
        {split && isSent && <span className={`${badge} bg-muted`}>Sent with applications</span>}
      </button>
      <span className="flex shrink-0 flex-wrap gap-1">
        {!made && !isMain && (
          <Button size="sm" variant="ghost" className="h-11 gap-1 md:h-8" disabled={busy} onClick={makeMain}>
            <Crown className="h-3.5 w-3.5" aria-hidden /> Make main
          </Button>
        )}
        {!made && split && !isSent && (
          <Button size="sm" variant="ghost" className="h-11 gap-1 md:h-8" disabled={busy} onClick={send}>
            <Send className="h-3.5 w-3.5" aria-hidden /> Send this one
          </Button>
        )}
        {/* Your own files only: a made one's name follows its job. */}
        {!made && <RenameResumeButton resume={r} />}
        {plan.blocked ? (
          <ReplaceButton r={r} replacer={replacer} />
        ) : (
          <Button
            size="icon"
            variant="ghost"
            className="h-11 w-11 text-destructive hover:text-destructive md:h-8 md:w-8"
            disabled={busy}
            aria-label={`Delete ${r.filename}`}
            onClick={remove}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
          </Button>
        )}
      </span>
    </li>
  );
}

interface Replacer {
  replace: (r: ResumeRecord, file: File) => void;
  busy: boolean;
}

/**
 * The only résumé can't just go: pick a new file, then the old one is
 * deleted. Kept by the card, not the row (spec 055): the row goes away once
 * it's replaced, and what the pick came to stays under the list.
 */
function useReplacer() {
  const del = useDeleteResume();
  const target = useRef<ResumeRecord | null>(null);
  const { handleFile, pending, note } = useResumeUploader((added) => {
    const r = target.current;
    if (!r || added.id === r.id) return; // the same file: nothing to replace
    del.mutate(r.id, {
      onSuccess: () => toast.success(`Replaced ${r.filename}`),
      onError: (e) => toast.error(errorText(e, `Couldn't delete ${r.filename}`)),
    });
  });
  const replace = (r: ResumeRecord, file: File) => {
    target.current = r;
    handleFile(file);
  };
  return { replace, busy: pending || del.isPending, note };
}

function ReplaceButton({ r, replacer }: { r: ResumeRecord; replacer: Replacer }) {
  const busy = replacer.busy;
  return (
    <FileButton
      label={`Replace ${r.filename}`}
      accept={RESUME_ACCEPT}
      variant="ghost"
      className="h-11 gap-1 md:h-8"
      disabled={busy}
      title="Your only résumé: upload a new one to replace it"
      testId={`replace-${r.id}`}
      onFile={(file) => replacer.replace(r, file)}
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Replace className="h-3.5 w-3.5" aria-hidden />}
      Replace
    </FileButton>
  );
}

/**
 * Me › Résumés (spec 022, 050 B): your main résumé (the full one titles,
 * scores, pieces and Claude read; also the one sent with applications unless
 * you split them), your others, and the ones Claude made for a job. Every one
 * opens to look at; any can be deleted (the next one takes over).
 */
export function ResumesCard() {
  const { data: resumes = [], isError, isFetching, refetch } = useResumes({ withMade: true });
  const own = resumes.filter((r) => !r.document_id);
  const made = resumes.filter((r) => r.document_id);
  const { view, viewer } = useFileViewer();
  const replacer = useReplacer();
  const usesClaude = useUsesClaude();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Résumés</CardTitle>
        <CardDescription>
          Your <strong>main résumé</strong> is the full one with everything you've done: titles, scores,
          résumé pieces{usesClaude ? " and Claude all read it" : " and your AI all read it"}. Open a résumé to
          look at it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {splitRoles(resumes) && (
          <p className="text-xs text-muted-foreground">
            Job Catcher attaches the one marked “Sent with applications”, not your main résumé.
          </p>
        )}
        {/* A list that didn't load says so (spec 054): never an empty card
            that looks like no résumés, or like an upload that went nowhere. */}
        {isError && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
            <span>Couldn't load your résumés.</span>
            <Button size="sm" variant="outline" className="h-11 md:h-8" disabled={isFetching} onClick={() => void refetch()}>
              {isFetching && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
              Try again
            </Button>
          </div>
        )}
        {own.length > 0 && (
          <ul className="divide-y">
            {own.map((r) => (
              <ResumeRow key={r.id} r={r} all={resumes} onView={view} replacer={replacer} />
            ))}
          </ul>
        )}
        <UploadNoteLine note={replacer.note} />
        <ResumeUpload />
        {made.length > 0 && (
          <div>
            <p className="text-sm font-medium">Made for a job</p>
            <ul className="divide-y">
              {made.map((r) => (
                <ResumeRow key={r.id} r={r} all={resumes} onView={view} replacer={replacer} />
              ))}
            </ul>
          </div>
        )}
        <FactsList />
        {viewer}
      </CardContent>
    </Card>
  );
}

function FactRow({ id, question, answer }: { id: string; question: string; answer: string }) {
  const edit = useEditFact();
  const del = useDeleteFact();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(answer);
  return (
    <li className="space-y-1 py-2 text-sm">
      <p className="font-medium">{question}</p>
      {editing ? (
        <div className="space-y-2">
          <Textarea aria-label={`Answer to: ${question}`} value={text} rows={2} maxLength={1900} onChange={(e) => setText(e.target.value)} />
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={!text.trim() || edit.isPending}
              onClick={() =>
                edit.mutate(
                  { id, answer: text.trim() },
                  {
                    onSuccess: () => {
                      setEditing(false);
                      toast.success("Saved");
                    },
                    onError: (e) => toast.error(errorText(e, "Couldn't save it")),
                  },
                )
              }
            >
              {edit.isPending && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />}
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-start justify-between gap-2">
          <p className="whitespace-pre-wrap text-muted-foreground">{answer}</p>
          <span className="flex shrink-0">
            <Button
              size="icon"
              variant="ghost"
              aria-label={`Edit the answer to: ${question}`}
              onClick={() => {
                setText(answer);
                setEditing(true);
              }}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              aria-label={`Delete: ${question}`}
              disabled={del.isPending}
              onClick={() => {
                if (!window.confirm("Forget this? It won't be used for later jobs.")) return;
                del.mutate(id, {
                  onSuccess: () => toast.success("Forgotten"),
                  onError: (e) => toast.error(errorText(e, "Couldn't delete it")),
                });
              }}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
            </Button>
          </span>
        </div>
      )}
    </li>
  );
}

/** What you told Claude (or your AI) that your résumé doesn't say: used for
 * every job. Claude is named only for someone who uses it (spec 069 B). */
function FactsList() {
  const { data: facts = [] } = useFacts();
  const usesClaude = useUsesClaude();
  return (
    <div>
      <p className="text-sm font-medium">{usesClaude ? "Things you've told Claude" : "Things you've told your AI"}</p>
      <p className="text-xs text-muted-foreground">
        {usesClaude
          ? "Your answers to Claude's questions. Claude uses them for every job and never asks them again."
          : "Your answers to your AI's questions. They're used for every job and never asked again."}
      </p>
      {facts.length ? (
        <ul className="divide-y">
          {facts.map((f) => (
            <FactRow key={f.id} {...f} />
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">Nothing yet.</p>
      )}
    </div>
  );
}
