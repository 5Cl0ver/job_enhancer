// "Save this page for testing" (spec 053): record this page for the owner's
// tests. The press only prepares it (every personal detail taken out in the
// background); the user sees how many were replaced, and of what kind, and
// nothing leaves until they press Send.
import * as React from "react";
import { FlaskConical, Send, X } from "lucide-react";
import { Alert, Button, InfoBubble, Muted } from "@/ui";
import { HELP } from "@/lib/help";
import { send } from "@/lib/chrome";

type Preview = { replaced: number; kinds: string[]; frames: number; boxes: number; kb: number };
type State =
  | { at: "idle" }
  | { at: "reading" }
  | { at: "ready"; preview: Preview }
  | { at: "sending"; preview: Preview }
  | { at: "sent" }
  | { at: "failed"; error: string; preview?: Preview };

/** "12 personal details replaced", in plain words. */
export function replacedSays(n: number): string {
  if (!n) return "No personal details found to replace.";
  return `${n} personal detail${n === 1 ? "" : "s"} replaced.`;
}

export function SavePage({ tabId }: { tabId: number }) {
  const [state, setState] = React.useState<State>({ at: "idle" });
  // A new page (another tab) starts over: a preview is for the page it was made on.
  React.useEffect(() => setState({ at: "idle" }), [tabId]);

  async function prepare() {
    setState({ at: "reading" });
    const res = await send({ type: "recordPage", tabId });
    if (res?.ok && res.preview) setState({ at: "ready", preview: res.preview });
    else setState({ at: "failed", error: res?.error || "Couldn't save this page. Try again." });
  }

  async function sendIt(preview: Preview) {
    setState({ at: "sending", preview });
    const res = await send({ type: "sendRecording", tabId });
    if (res?.ok) setState({ at: "sent" });
    else setState({ at: "failed", error: res?.error || "Couldn't send it. Try again.", preview });
  }

  async function cancel() {
    await send({ type: "cancelRecording", tabId });
    setState({ at: "idle" });
  }

  const preview = state.at === "ready" || state.at === "sending" ? state.preview : state.at === "failed" ? state.preview : undefined;

  return (
    <div className="flex flex-col gap-2" data-testid="save-page">
      {!preview && (
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" busy={state.at === "reading"} onClick={prepare}>
            {state.at !== "reading" && <FlaskConical />}
            Save this page for testing
          </Button>
          <InfoBubble help={HELP.savePage} />
        </div>
      )}
      {preview && (
        <div className="flex flex-col gap-2 rounded-lg border p-3" data-testid="save-page-preview">
          <p className="text-sm font-medium">{replacedSays(preview.replaced)}</p>
          {preview.kinds.length > 0 && (
            <ul className="flex flex-wrap gap-1 text-xs text-muted-foreground" aria-label="What was replaced">
              {preview.kinds.map((k) => (
                <li key={k} className="rounded bg-muted px-1.5 py-0.5">
                  {k}
                </li>
              ))}
            </ul>
          )}
          <Muted>
            {preview.boxes} boxes on {preview.frames} {preview.frames === 1 ? "page part" : "page parts"}, {preview.kb} KB. Only the owner can open it.
          </Muted>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" busy={state.at === "sending"} onClick={() => sendIt(preview)}>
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
      {state.at === "sent" && (
        <Alert tone="success">
          Sent. Thanks! The owner can test on this page now.
        </Alert>
      )}
      {state.at === "failed" && <Alert tone="error">{state.error}</Alert>}
    </div>
  );
}
