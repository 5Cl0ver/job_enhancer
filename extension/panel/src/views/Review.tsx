// Review this application (spec 086 C): before Submit, every box filled on
// every page of this application, what it shows and where its answer came
// from. Guesses first (the AI's, the user's earlier answers reused here,
// unsure fills, boxes left for the user), then the rest, each grouped by page.
// An AI row opens "What the AI saw" for its own step; a row reusing the
// user's earlier answer can be marked Right or Not the same question. Fix
// shows the box on the page on show; an earlier page's box is changed with
// the site's Back button. Nothing here ever presses Submit (or anything on
// the page): the bottom line says the user does.
//
// 087 PR 4: Right / Not the same question reach the app as the user's word
// on the row's pair. A row a "same" link filled says "Filled because you
// said same on <date>" with Undo. A row the user changed offers "Use this
// new answer everywhere?" or "Update your profile?": only on that tap.
import * as React from "react";
import { ClipboardCheck } from "lucide-react";
import { Alert, Button, Card, Muted } from "@/ui";
import { send } from "@/lib/chrome";
import { seenForPage } from "@/lib/aiSeen";
import { answerOffer, chipTone, reviewCounts, reviewRows, sameLinkFor, shortDate, type OncePair, type ReviewRecord, type ReviewRow } from "@/lib/sources";
import { usePanelMaybe } from "@/lib/store";
import { shownValue } from "../../../src/autofill/shownValue.js";
import { cn } from "@/lib/utils";
import { AiSeen } from "@/views/AiSeen";

/** The tab's review log (null: none, or the switch is off). Follows the background's changes. */
export function useReview(tabId: number | null | undefined): ReviewRecord | null {
  const [rec, setRec] = React.useState<ReviewRecord | null>(null);
  React.useEffect(() => {
    setRec(null);
    if (tabId == null || !globalThis.chrome?.runtime) return;
    let live = true;
    const load = () =>
      send({ type: "reviewGet", tabId })
        .then((r) => live && setRec(r?.ok && r.record && Array.isArray(r.record.pages) ? (r.record as ReviewRecord) : null))
        .catch(() => {});
    load();
    const onMsg = (m: { type?: string; tabId?: number }) => {
      if ((m?.type === "reviewChanged" || m?.type === "sessionChanged") && m.tabId === tabId) load();
    };
    chrome.runtime.onMessage?.addListener(onMsg);
    return () => {
      live = false;
      chrome.runtime.onMessage?.removeListener(onMsg);
    };
  }, [tabId]);
  return rec;
}

/**
 * Under the fill: at the review stop (Keep going's stop, a review page) the
 * whole list, open; any other time a "Review this application" button.
 * Nothing at all before anything was filled, or with the switch off.
 */
export function ReviewArea({ tabId, stop }: { tabId: number | null; stop: boolean }) {
  const rec = useReview(tabId);
  const [open, setOpen] = React.useState(false);
  const counts = reviewCounts(rec);
  if (!rec || tabId == null || !counts.boxes) return null;
  if (stop || open) return <Review rec={rec} tabId={tabId} onClose={stop ? undefined : () => setOpen(false)} />;
  return (
    <Button variant="outline" className="w-full" onClick={() => setOpen(true)} data-testid="review-open">
      <ClipboardCheck />
      Review this application
      <span className="text-muted-foreground">
        ({counts.boxes} {counts.boxes === 1 ? "box" : "boxes"}
        {counts.guesses ? `, ${counts.guesses} to check` : ""})
      </span>
    </Button>
  );
}

const TONE = {
  guess: "bg-needs-soft text-foreground",
  you: "bg-accent text-foreground",
  plain: "bg-muted text-muted-foreground",
};

/** The user's "same" links (087 PR 4), read once for the list. Never a value. */
function usePairs(): OncePair[] {
  const [pairs, setPairs] = React.useState<OncePair[]>([]);
  React.useEffect(() => {
    let live = true;
    send({ type: "answerOncePairs" })
      .then((r) => live && r?.ok && Array.isArray(r.pairs) && setPairs(r.pairs as OncePair[]))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return pairs;
}
const PairsContext = React.createContext<OncePair[]>([]);

/** The list itself. */
export function Review({ rec, tabId, onClose }: { rec: ReviewRecord; tabId: number; onClose?: () => void }) {
  const pairs = usePairs();
  const rows = reviewRows(rec);
  const counts = reviewCounts(rec);
  const [seenOf, setSeenOf] = React.useState<number | null>(null);
  const seen = seenOf != null ? seenForPage(rec.pages[seenOf]) : null;
  const guesses = rows.filter((r) => r.guess);
  const rest = rows.filter((r) => !r.guess);
  return (
    <PairsContext.Provider value={pairs}>
    <Card className="flex flex-col gap-3" data-testid="review">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">Review this application</p>
          <Muted>
            {counts.boxes} {counts.boxes === 1 ? "box" : "boxes"} on {counts.pages} {counts.pages === 1 ? "page" : "pages"}
            {counts.guesses ? `. ${counts.guesses} to check first.` : "."}
          </Muted>
        </div>
        {onClose && (
          <Button variant="ghost" size="sm" onClick={onClose} data-testid="review-close">
            Close
          </Button>
        )}
      </div>
      {counts.partly && (
        <Alert tone="warning">
          <span data-testid="review-partly">Part of a page is in a frame Job Catcher can't read. Check that page yourself.</span>
        </Alert>
      )}
      {guesses.length > 0 && <Part title="Check these first" rows={guesses} tabId={tabId} onSeen={setSeenOf} testId="review-guesses" />}
      {rest.length > 0 && <Part title={guesses.length ? "Everything else" : "Every box"} rows={rest} tabId={tabId} onSeen={setSeenOf} testId="review-rest" />}
      <p className="text-sm font-medium" data-testid="review-bottom">
        Check everything, then press Submit yourself.
      </p>
      {seen && <AiSeen seen={seen} onClose={() => setSeenOf(null)} />}
    </Card>
    </PairsContext.Provider>
  );
}

/** One part of the list, grouped by page. */
function Part({ title, rows, tabId, onSeen, testId }: { title: string; rows: ReviewRow[]; tabId: number; onSeen: (page: number) => void; testId: string }) {
  const pages = [...new Set(rows.map((r) => r.page))];
  return (
    <section className="flex flex-col gap-2" data-testid={testId}>
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
      {pages.map((n) => {
        const mine = rows.filter((r) => r.page === n);
        return (
          <div key={n} className="flex flex-col gap-1.5" data-testid="review-page">
            <p className="text-xs text-muted-foreground">
              Page {n}
              {mine[0].pageTitle ? `: ${mine[0].pageTitle}` : ""}
            </p>
            <ul className="flex flex-col gap-1.5">
              {mine.map((r) => (
                <Row key={`${r.page}:${r.frame}:${r.id}`} row={r} tabId={tabId} onSeen={onSeen} />
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

function Row({ row, tabId, onSeen }: { row: ReviewRow; tabId: number; onSeen: (page: number) => void }) {
  const [said, setSaid] = React.useState<"" | "right" | "not_same">(row.verdict || "");
  const [note, setNote] = React.useState("");
  const [undone, setUndone] = React.useState(false);
  const [offered, setOffered] = React.useState<"" | "saved" | "failed">("");
  const pairs = React.useContext(PairsContext);
  const link = undone ? null : sameLinkFor(row, pairs);
  const offer = answerOffer(row);
  const kind = row.origin?.kind;
  const ai = kind === "ai_guess" || kind === "ai_draft" || kind === "ai_draft_edited";
  // (091 climb 2) An empty box that has a one-tap suggestion waiting on its
  // card says so: never a bare "Empty · Left for you" beside an answer on offer.
  const needYou = usePanelMaybe()?.fill.needYou || [];
  const waiting = row.empty && row.onShow ? needYou.find((n) => n.id === row.id && n.frameId === row.frame) : undefined;
  const raw = waiting ? (waiting as { once?: { value?: string } }).once?.value || waiting.saved || "" : "";
  const suggested = raw.length > 60 ? `${raw.slice(0, 59)}…` : raw;
  async function verdict(v: "right" | "not_same") {
    const r = await send({ type: "reviewVerdict", tabId, page: row.page, id: row.id, frame: row.frame, verdict: v, current: row.onShow });
    if (r?.ok) setSaid(v);
  }
  async function undoLink() {
    if (!link) return;
    const r = await send({ type: "reviewUndoSame", tabId, pairId: link.id, id: row.id, frame: row.frame, current: row.onShow });
    if (r?.ok) setUndone(true);
    else setNote("Couldn't undo that. Try again.");
  }
  async function takeOffer() {
    if (!offer) return;
    const r =
      offer.kind === "profile"
        ? await send({ type: "reviewUpdateProfile", tabId, key: offer.key, value: row.shown_value })
        : await send({ type: "reviewUpdateAnswer", tabId, field_key: offer.field_key, question: row.question, value: row.shown_value });
    setOffered(r?.ok ? "saved" : "failed");
  }
  async function fix() {
    setNote("");
    const r = await send({ type: "fillAction", tabId, frameId: row.frame, action: "show", id: row.id });
    if (!r?.ok) setNote("Couldn't find that box on the page. Look for it yourself.");
  }
  return (
    <li className="flex flex-col gap-1 rounded-lg border px-3 py-2 text-xs" data-testid="review-row" data-origin={kind || ""}>
      <span className="font-medium text-foreground">{row.question}</span>
      <span className={cn("break-words", row.empty ? "italic text-muted-foreground" : "text-foreground")} data-testid="review-value">
        {row.empty ? "Empty" : shownValue(row.shown_value, row.question)}
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={cn("rounded-full px-2 py-0.5 text-[11px]", TONE[chipTone(row.origin, row.sure)])} data-testid="review-chip">
          {row.chip}
        </span>
        {!row.sure && kind !== "left_for_you" && (
          <span className="text-[11px] text-needs" data-testid="review-check">
            {row.why ? `Check: ${row.why}` : "Check"}
          </span>
        )}
      </div>
      {suggested && (
        <span className="text-muted-foreground" data-testid="review-offer">
          A suggestion is waiting on its card: “{suggested}”. One tap there uses it.
        </span>
      )}
      {link && (
        <span className="text-muted-foreground" data-testid="review-same-link">
          Filled because you said same{shortDate(link.updated_at || undefined) ? ` on ${shortDate(link.updated_at || undefined)}` : ""}.
        </span>
      )}
      {undone && (
        <span className="text-muted-foreground" data-testid="review-undone">
          Undone. It won't fill by itself again.
        </span>
      )}
      <div className="flex flex-wrap items-center gap-x-3">
        {ai && row.ai_seen_ref != null && (
          <button type="button" className="min-h-11 cursor-pointer text-left text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => onSeen(row.ai_seen_ref as number)} data-testid="review-ai-seen">
            What the AI saw
          </button>
        )}
        {kind === "your_answer" &&
          (said ? (
            <span className="text-muted-foreground" data-testid="review-verdict">
              {said === "right" ? "Marked right" : "Marked not the same question"}
            </span>
          ) : (
            <>
              <button type="button" className="min-h-11 cursor-pointer text-primary underline-offset-4 hover:underline" onClick={() => verdict("right")} data-testid="review-right">
                Right
              </button>
              <button type="button" className="min-h-11 cursor-pointer text-primary underline-offset-4 hover:underline" onClick={() => verdict("not_same")} data-testid="review-not-same">
                Not the same question
              </button>
            </>
          ))}
        {link && (
          <button type="button" className="min-h-11 cursor-pointer text-primary underline-offset-4 hover:underline" onClick={undoLink} data-testid="review-undo-same">
            Undo
          </button>
        )}
        {offer &&
          (offered === "saved" ? (
            <span className="text-muted-foreground" data-testid="review-offer-done">
              Saved. It's used from now on.
            </span>
          ) : (
            <button type="button" className="min-h-11 cursor-pointer text-primary underline-offset-4 hover:underline" onClick={takeOffer} data-testid="review-offer">
              {offer.label}
            </button>
          ))}
        {row.onShow ? (
          <button type="button" className="min-h-11 cursor-pointer text-primary underline-offset-4 hover:underline" onClick={fix} data-testid="review-fix">
            Fix
          </button>
        ) : (
          <span className="py-2 text-muted-foreground" data-testid="review-back">
            Change it on page {row.page} with the site's Back button
          </span>
        )}
      </div>
      {offered === "failed" && (
        <span className="text-destructive" role="status">
          Couldn't save that. Try again.
        </span>
      )}
      {note && (
        <span className="text-destructive" role="status">
          {note}
        </span>
      )}
    </li>
  );
}
