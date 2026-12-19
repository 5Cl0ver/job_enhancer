// What Use AI and Write a draft say when nothing came back (spec 090
// FR-206, FR-207, FR-208, US6): one plain line, one button, never a dead
// end. Shared by UseAi and EssayDraft.
//
// - refused: "AI doesn't answer pay questions. Answer it yourself." [Show me]
// - no_job: "Which job is this for?" with the job list, then asked again.
// - off: "Turn on Smart boost to use AI." [Turn on]
// - why no_resume_text: "Your résumé hasn't been read yet." [Read my résumé]
// - why timeout: "AI didn't answer in time." [Try again]
// - why invented / empty / no_pick: what went wrong. [Try again]

import { Button, Muted } from "@/ui";
import { appUrl, send } from "@/lib/chrome";
import { JobPick } from "@/views/JobPick";

export type AiStatus = "ok" | "no_job" | "needs_tap" | "refused" | "off" | "ai_failed" | "limit" | "no_history";
export type AiButton = "show" | "again" | "read" | "boost" | "pick" | null;

export interface AiOutcome {
  status?: AiStatus;
  why?: string | null;
  topic?: string | null;
}

// What a refused question asks, in a few words (090 FR-206).
export const TOPIC_WORDS: Record<string, string> = {
  pay: "pay",
  work_rights: "work-rights",
  background: "background-check",
  age: "age",
  self_id: "self-ID",
  health: "health",
  secret: "code or ID",
  signature: "signature",
  acknowledgement: "agreement",
  how_heard: '"how did you hear"',
  contact: "contact-detail",
  private: "personal",
  gap: "employment-gap",
};

/** The waiting line while the AI writes (090 FR-203; the app gives an essay 42 s). */
export const AI_WAIT = "Writing… this can take up to 45 s.";

/** The one line and button for an outcome that isn't an answer. */
export function aiSaid(r: AiOutcome): { text: string; button: AiButton; label?: string } {
  switch (r.status) {
    case "refused": {
      const w = r.topic ? TOPIC_WORDS[r.topic] : "";
      return w ? { text: `AI doesn't answer ${w} questions. Answer it yourself.`, button: "show", label: "Show me" } : { text: "Private question: you answer it on the page.", button: "show", label: "Show me" };
    }
    case "no_job":
      return { text: "Which job is this for?", button: "pick" };
    case "off":
      return { text: "Turn on Smart boost to use AI.", button: "boost", label: "Turn on" };
    case "limit":
      return { text: "That's today's AI answers. Try again tomorrow.", button: null };
    case "no_history":
      return { text: "Your résumé hasn't been read yet.", button: "read", label: "Read my résumé" };
    default:
      break;
  }
  switch (r.why) {
    case "no_resume_text":
      return { text: "Your résumé hasn't been read yet.", button: "read", label: "Read my résumé" };
    case "timeout":
    case "busy":
      return { text: "AI didn't answer in time.", button: "again", label: "Try again" };
    case "invented":
      return { text: "AI named a company or school your résumé doesn't have, so it was left out.", button: "again", label: "Try again" };
    case "no_pick":
      return { text: "AI's answer wasn't one of this box's choices.", button: "again", label: "Try again" };
    case "empty":
      return { text: "AI didn't find an answer your résumé backs.", button: "again", label: "Try again" };
    default:
      return { text: "AI didn't answer.", button: "again", label: "Try again" };
  }
}

/** The line, its one button, and the job list for "Which job is this for?". */
export function AiSaidLine({ outcome, need, tabId, onAgain, testId = "ai-said" }: { outcome: AiOutcome; need: { frameId: number; id: string }; tabId: number; onAgain: () => void; testId?: string }) {
  const s = aiSaid(outcome);
  const press = async () => {
    if (s.button === "again") return onAgain();
    if (s.button === "show") return void send({ type: "fillAction", tabId, frameId: need.frameId, action: "show", id: need.id });
    const base = appUrl();
    if (s.button === "read" && base) return void chrome.tabs.create({ url: `${base}/me/resumes` });
    if (s.button === "boost" && base) return void chrome.tabs.create({ url: `${base}/me/boost` });
  };
  if (s.button === "pick") {
    return (
      <div className="pt-1" data-testid={testId}>
        <JobPick usual={false} action="Write it" onDone={() => onAgain()} />
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Muted data-testid={testId}>{s.text}</Muted>
      {s.button && s.label && (
        <Button size="sm" variant="outline" onClick={() => void press()} data-testid={`${testId}-go`}>
          {s.label}
        </Button>
      )}
    </div>
  );
}
