// "What the AI saw" (071 C): a sheet over the panel with exactly what the one
// sealed AI pass of this fill was sent — the page's questions and their
// choices, the résumé chosen for this job, the job posting, and the message
// itself, word for word, and (085 A) the few profile answers those questions
// needed, listed one by one. Never the whole profile. Reached by a small
// link, only when the AI was asked.
import * as React from "react";
import { FileText, X } from "lucide-react";
import { Button } from "@/ui";
import { aiSeenKey, postingLine, readSeen, type AiSeenData } from "@/lib/aiSeen";

/** The tab's last AI pass, as the background kept it (null: none). Follows changes. */
export function useAiSeen(tabId: number | null | undefined): AiSeenData | null {
  const [seen, setSeen] = React.useState<AiSeenData | null>(null);
  React.useEffect(() => {
    setSeen(null);
    if (tabId == null) return;
    const store = globalThis.chrome?.storage;
    if (!store?.session) return;
    const key = aiSeenKey(tabId);
    let live = true;
    store.session
      .get(key)
      .then((v) => live && setSeen(readSeen((v as Record<string, unknown>)[key])))
      .catch(() => {});
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "session" && changes[key]) setSeen(readSeen(changes[key].newValue));
    };
    store.onChanged?.addListener(onChanged);
    return () => {
      live = false;
      store.onChanged?.removeListener(onChanged);
    };
  }, [tabId]);
  return seen;
}

/** The small link, and the sheet it opens. Nothing at all when the AI wasn't asked. */
export function AiSeenLink({ tabId }: { tabId: number | null | undefined }) {
  const seen = useAiSeen(tabId);
  const [open, setOpen] = React.useState(false);
  if (!seen) return null;
  return (
    <>
      <button type="button" data-testid="ai-seen-link" onClick={() => setOpen(true)} className="min-h-11 cursor-pointer self-start text-left text-[13px] text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground">
        What the AI saw
      </button>
      {open && <AiSeen seen={seen} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The sheet: one short screen, read top to bottom; Close (or Escape) goes back. */
export function AiSeen({ seen, onClose }: { seen: AiSeenData; onClose: () => void }) {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const n = seen.questions.length;
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-foreground/30" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="What the AI saw"
        data-testid="ai-seen"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full flex-col gap-4 overflow-y-auto rounded-t-[20px] bg-card p-5 text-sm text-foreground shadow-lg"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold leading-snug">What the AI saw</h2>
            <p className="text-[13px] text-muted-foreground">
              {seen.facts.length ? "Only this was sent: the questions, and just the profile answers they needed." : "Only this was sent. Nothing from your profile."}
            </p>
          </div>
          <Button autoFocus variant="ghost" size="icon" aria-label="Close" className="-mr-2 -mt-1 size-11 shrink-0" onClick={onClose}>
            <X />
          </Button>
        </div>

        <section className="flex flex-col gap-1.5" data-testid="ai-seen-questions">
          <h3 className="text-[13px] font-medium text-quiet">{n === 1 ? "1 question from this page" : `${n} questions from this page`}</h3>
          <ol className="flex flex-col gap-2">
            {seen.questions.map((q, i) => (
              <li key={i} className="rounded-xl border p-3">
                <p className="break-words font-medium">{q.text}</p>
                {q.options.length > 0 && <p className="mt-1 break-words text-xs text-muted-foreground">Choices: {q.options.join(" · ")}</p>}
              </li>
            ))}
          </ol>
        </section>

        <section className="flex flex-col gap-1" data-testid="ai-seen-sources">
          <h3 className="text-[13px] font-medium text-quiet">What it read</h3>
          <p className="flex items-center gap-2 break-words">
            <FileText className="size-4 shrink-0 text-quiet" aria-hidden />
            {seen.resume ? <span>Résumé: {seen.resume.filename}</span> : <span>No résumé was sent</span>}
          </p>
          <p className="break-words pl-6">{postingLine(seen.posting)}</p>
        </section>

        {seen.facts.length > 0 && (
          <section className="flex flex-col gap-1.5" data-testid="ai-seen-facts">
            <h3 className="text-[13px] font-medium text-quiet">From your profile</h3>
            <ul className="flex flex-col gap-1">
              {seen.facts.map((f) => (
                <li key={f} className="break-words">
                  {f}
                </li>
              ))}
            </ul>
          </section>
        )}

        <details className="rounded-xl border p-3" data-testid="ai-seen-prompt">
          <summary className="min-h-11 cursor-pointer content-center text-[13px] font-medium">The exact message{seen.tokens ? ` (about ${seen.tokens.toLocaleString()} tokens)` : ""}</summary>
          <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words text-xs">{seen.prompt || "—"}</pre>
        </details>
      </div>
    </div>
  );
}
