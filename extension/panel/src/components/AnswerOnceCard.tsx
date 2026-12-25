// Answer once (spec 086 A): the user's own past answer to the same question,
// asked in other words on another site, offered on the box's row. "Use it"
// puts it in and tells the app it is the same question (the user's own
// link: an exact fill from then on); "Not the same question" makes sure it
// is never offered for this question again; "Dismiss" only hides it.
//
// `OnceFrom`: on a filled row, where a reused answer came from and when.
import * as React from "react";
import { Button } from "@/ui";
import { send } from "@/lib/chrome";
import { cardText, onceVerdictBody, shortDate } from "../../../src/autofill/answerOnce.js";
import { siteName } from "../../../src/autofill/siteName.js";

/** A past answer as the page's row carries it (session.js `answerOnce`). */
export interface OnceCard {
  field_key: string;
  value: string;
  site: string | null;
  wording: string | null;
  answered_at: string | null;
  question?: string;
  /** 087 PR 4: the card's likeness and whether the AI raised it (a weak link waits for a second "Use it"). */
  score?: number;
  from_ai?: boolean;
  source?: string;
}
/** Where a reused answer came from (`origin`, kind `your_answer`). */
export interface OnceOrigin {
  kind: string;
  site?: string;
  answered_at?: string;
}

type Row = { id: string; frameId: number; label: string };

const cut = (s: string, n = 28) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** What the card says (090 FR-302, FR-604): the value on the button, the failure with it. */
export const onceSays = {
  use: (v: string) => `Use '${cut(v)}'`,
  failed: (v: string) => `This box didn't take '${cut(v)}'. Pick it on the page.`,
};

/** The card under a box left for the user, when it has a past answer. */
export function AnswerOnceCard({ need, tabId }: { need: Row & { once?: OnceCard }; tabId?: number | null }) {
  const card = need.once;
  const [gone, setGone] = React.useState<false | "used" | "not_same" | "dismissed">(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [more, setMore] = React.useState(false);
  if (!card || gone === "dismissed") return null;
  if (gone) {
    return (
      <p className="mt-1 text-[11px] text-muted-foreground" data-testid="once-said">
        {gone === "used" ? "Used. Next time this question fills by itself." : "Got it: never offered for this question again."}
      </p>
    );
  }
  const question = card.question || need.label;
  const verdict = (v: "same" | "different") => send(onceVerdictBody(card, v, question, tabId ?? undefined));
  async function use() {
    if (tabId == null) return;
    setBusy(true);
    setError("");
    const r = await send({ type: "fillAction", tabId, frameId: need.frameId, action: "useText", id: need.id, value: card!.value });
    setBusy(false);
    if (!r?.ok) {
      setError(onceSays.failed(card!.value));
      return;
    }
    await verdict("same");
    setGone("used");
  }
  return (
    <div className="mt-1.5 rounded-md bg-info-soft px-2.5 py-2" data-testid="once-card">
      <p className="break-words text-xs text-foreground">{cardText(card)}</p>
      {/* 090 FR-602: one main button; the rest behind "⋯". */}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="outline" busy={busy} disabled={busy} onClick={use} data-testid="once-use">
          {onceSays.use(card.value)}
        </Button>
        <Button size="sm" variant="ghost" aria-label="More" aria-expanded={more} disabled={busy} onClick={() => setMore((m) => !m)} data-testid="once-more">
          ⋯
        </Button>
        {more && (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={async () => {
                await verdict("different");
                setGone("not_same");
              }}
            >
              Not the same question
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setGone("dismissed")}>
              Dismiss
            </Button>
          </>
        )}
      </div>
      {error && (
        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-destructive" data-testid="once-failed">
          {error}
          <Button size="sm" variant="outline" onClick={() => tabId != null && void send({ type: "fillAction", tabId, frameId: need.frameId, action: "show", id: need.id })}>
            Show me
          </Button>
        </p>
      )}
    </div>
  );
}

/** On a filled row: "Your answer on <site> (<date>)". Nothing for any other fill. */
export function OnceFrom({ entry }: { entry: object }) {
  const o = (entry as { origin?: OnceOrigin }).origin;
  if (!o || o.kind !== "your_answer") return null;
  const when = shortDate(o.answered_at);
  return (
    <p className="mt-1 text-[11px] text-muted-foreground" data-testid="once-from">
      {/* 091 FR-402: the site as a person says it ("Lever", "Chime (Greenhouse)"), never a raw host. */}
      Your answer{o.site ? ` on ${siteName(o.site) || o.site}` : ""}
      {when ? ` (${when})` : ""}
    </p>
  );
}
