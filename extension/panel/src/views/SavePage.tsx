// "Save this page for testing" (spec 053): record this page for the owner's
// tests. The press only prepares it (every personal detail taken out in the
// background); the user sees how many were replaced, and of what kind, can
// open exactly what will be sent, and nothing leaves until they press Send.
import * as React from "react";
import { ChevronDown, ChevronUp, FlaskConical, Send, X } from "lucide-react";
import { Alert, Button, InfoBubble, Muted } from "@/ui";
import { HELP } from "@/lib/help";
import { send, targetTab } from "@/lib/chrome";
import { usePanel } from "@/lib/store";

type Preview = { replaced: number; kinds: string[]; frames: number; boxes: number; kb: number };
type SentPage = { url: string; html: string; boxes: string[] };
type Ready = { preview: Preview; sent: SentPage[] };
type State =
  | { at: "idle" }
  | { at: "reading" }
  | ({ at: "ready" } & Ready)
  | ({ at: "sending" } & Ready)
  | { at: "sent" }
  | ({ at: "failed"; error: string } & Partial<Ready>);

/** "12 personal details replaced", in plain words. */
export function replacedSays(n: number): string {
  if (!n) return "No personal details found to replace.";
  return `${n} personal detail${n === 1 ? "" : "s"} replaced.`;
}

/** Exactly what Send sends: each page part as it will look (no scripts run), and its boxes. */
function WhatIsSent({ pages }: { pages: SentPage[] }) {
  return (
    <div className="flex flex-col gap-3" data-testid="save-page-sent">
      {pages.map((p, i) => (
        <div key={i} className="flex flex-col gap-1">
          <p className="break-all text-xs font-medium">{p.url || "A part of the page with no address of its own"}</p>
          {/* sandbox="" : nothing in it runs, loads a form or opens anything. */}
          <iframe title={`What will be sent, part ${i + 1}`} sandbox="" srcDoc={p.html} className="h-72 w-full rounded border bg-white" />
          {p.boxes.length > 0 && (
            <details className="text-xs">
              <summary className="min-h-11 cursor-pointer py-3">The {p.boxes.length} boxes Job Catcher read</summary>
              <ul className="flex flex-col gap-1 text-muted-foreground">
                {p.boxes.map((b, j) => (
                  <li key={j} className="break-words">
                    {b}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      ))}
    </div>
  );
}

// Each page's save, kept outside the card (089): the panel redraws the card
// as the page's form is read (the fill card one moment, "Something not
// filled?" the next), and a press must never be lost with it — the preview
// lands where the user is looking. Per tab and address: a preview is for the
// page it was made on, never another one.
const saves = new Map<string, State>();
const watchers = new Set<() => void>();
const pageKey = (tabId: number, url: string) => `${tabId}|${url}`;
function putSave(key: string, state: State) {
  if (state.at === "idle") saves.delete(key);
  else saves.set(key, state);
  watchers.forEach((w) => w());
}
function useSave(key: string): State {
  const [, redraw] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    watchers.add(redraw);
    return () => {
      watchers.delete(redraw);
    };
  }, []);
  return saves.get(key) || { at: "idle" };
}

export function SavePage({ tabId }: { tabId: number }) {
  const { tab, refreshTab } = usePanel();
  const url = tab.id === tabId ? tab.url : "";
  const key = pageKey(tabId, url);
  const state = useSave(key);
  const [open, setOpen] = React.useState(false);
  // A new page (another tab) starts over: a preview is for the page it was made on.
  React.useEffect(() => setOpen(false), [key]);

  async function prepare() {
    // The page in front now (089): never a tab the panel hasn't caught up with.
    const now = await targetTab();
    if (now?.id != null && now.id !== tabId) {
      refreshTab();
      putSave(key, { at: "failed", error: "The page changed. Press Save this page again." });
      return;
    }
    setOpen(false);
    putSave(key, { at: "reading" });
    const res = await send({ type: "recordPage", tabId });
    if (res?.ok && res.preview) putSave(key, { at: "ready", preview: res.preview, sent: res.sent || [] });
    else putSave(key, { at: "failed", error: res?.error || "Couldn't save this page. Try again." });
  }

  async function sendIt(ready: Ready) {
    putSave(key, { at: "sending", ...ready });
    const res = await send({ type: "sendRecording", tabId });
    if (res?.ok) putSave(key, { at: "sent" });
    else putSave(key, { at: "failed", error: res?.error || "Couldn't send it. Try again.", ...ready });
  }

  async function cancel() {
    await send({ type: "cancelRecording", tabId });
    putSave(key, { at: "idle" });
  }

  const ready: Ready | null =
    state.at === "ready" || state.at === "sending" || (state.at === "failed" && state.preview)
      ? { preview: state.preview as Preview, sent: (state.sent as SentPage[]) || [] }
      : null;

  return (
    <div className="flex flex-col gap-2" data-testid="save-page">
      {!ready && (
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" busy={state.at === "reading"} onClick={prepare}>
            {state.at !== "reading" && <FlaskConical />}
            Save this page for testing
          </Button>
          <InfoBubble help={HELP.savePage} />
        </div>
      )}
      {ready && (
        <div className="flex flex-col gap-2 rounded-lg border p-3" data-testid="save-page-preview">
          <p className="text-sm font-medium">{replacedSays(ready.preview.replaced)}</p>
          {ready.preview.kinds.length > 0 && (
            <ul className="flex flex-wrap gap-1 text-xs text-muted-foreground" aria-label="What was replaced">
              {ready.preview.kinds.map((k) => (
                <li key={k} className="rounded bg-muted px-1.5 py-0.5">
                  {k}
                </li>
              ))}
            </ul>
          )}
          <Muted>
            {ready.preview.boxes} boxes on {ready.preview.frames} {ready.preview.frames === 1 ? "page part" : "page parts"}, {ready.preview.kb} KB.
          </Muted>
          <Muted>
            The copy is tied to your account and only the owner can open it. It's kept until the owner deletes it (or you delete your account).
          </Muted>
          <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? <ChevronUp /> : <ChevronDown />}
            {open ? "Hide what will be sent" : "See what will be sent"}
          </Button>
          {open && <WhatIsSent pages={ready.sent} />}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" busy={state.at === "sending"} onClick={() => sendIt(ready)}>
              {state.at !== "sending" && <Send />}
              Send
            </Button>
            <Button variant="outline" size="sm" disabled={state.at === "sending"} onClick={cancel}>
              <X />
              Cancel
            </Button>
          </div>
        </div>
      )}
      {state.at === "sent" && <Alert tone="success">Sent. Thanks! The owner can test on this page now.</Alert>}
      {state.at === "failed" && <Alert tone="error">{state.error}</Alert>}
    </div>
  );
}
