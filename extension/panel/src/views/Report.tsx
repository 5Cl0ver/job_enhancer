// "Report a problem" (spec 032, for everyone since spec 044): a short note on
// what happened, sent with the page (its site and path, never the query) and
// Job Catcher's version. The owner's go to their Bugs & ideas and can carry a
// picture of the page; anyone else's go to the same inbox, with no picture.
// It sits under This page (Settings opens it there) and never blocks the
// rest of the panel. A note is about the page it was written on, unless the
// person picks another page they saw lately (spec 054: a write-up of an
// earlier page once went in with whatever tab was open). Moving to another
// page closes the form (the note is kept to send again here).
import * as React from "react";
import { Bug, Send } from "lucide-react";
import { Alert, Button, Field, Select, Textarea } from "@/ui";
import { send } from "@/lib/chrome";
import { usePanel } from "@/lib/store";
import { placeOf } from "../../../src/background/bugReports.js";
import { pageChoiceLabel } from "../../../src/background/recentPages.js";

const PICTURE_SAYS: Record<string, string> = {
  sent: "Sent to Bugs & ideas, with a picture of the page.",
  none: "Sent to Bugs & ideas.",
  failed: "Sent to Bugs & ideas. The picture didn't go.",
  not_showing: "Sent to Bugs & ideas, without a picture: the page wasn't showing.",
  changed: "Sent to Bugs & ideas, without a picture: the page changed.",
};

type Said = { tone: "success" | "error" | "info"; text: string };
type RecentPage = { place: string; title: string };

/** `ask`: counts up when Settings' "Report a problem" is pressed: open the form. */
export function ReportProblem({ ask = 0 }: { ask?: number }) {
  const { auth, tab } = usePanel();
  const page: string = placeOf(tab.url);
  const owner = !!auth.isOwner;
  // The page the open form is about (null: closed).
  const [openOn, setOpenOn] = React.useState<string | null>(null);
  const [what, setWhat] = React.useState("");
  const [picture, setPicture] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [said, setSaid] = React.useState<Said | null>(null);
  // Which page it's about: this one (the default) or one seen lately.
  const [about, setAbout] = React.useState("");
  const [recent, setRecent] = React.useState<RecentPage[]>([]);
  React.useEffect(() => {
    if (openOn == null) return;
    setAbout(openOn);
    let live = true;
    send({ type: "recentPages" }).then((res) => {
      if (live && res?.ok && Array.isArray(res.pages)) setRecent(res.pages as RecentPage[]);
    });
    return () => {
      live = false;
    };
  }, [openOn]);
  const others = recent.filter((p) => p.place && p.place !== openOn);
  const elsewhere = about !== "" && openOn != null && about !== openOn;

  // Another page: what was said was about the last one, and an open form
  // closes rather than send its note with the wrong page.
  React.useEffect(() => {
    if (openOn != null && openOn !== page && !busy) {
      setOpenOn(null);
      setSaid({ tone: "info", text: "The page changed, so the report closed. Your note is kept: open it again to report this page." });
    } else if (openOn == null) {
      setSaid(null);
    }
    // Only when the page changes (openOn and busy are read as they are then).
  }, [page]);

  // Asked from Settings: open here (a web page), or say why not.
  const formRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!ask) return;
    if (page && tab.id != null) {
      setOpenOn((o) => o ?? page);
      setSaid(null);
      formRef.current?.scrollIntoView({ block: "nearest" });
    } else {
      setSaid({ tone: "info", text: "Open the page the problem is on, then press Report a problem." });
    }
    // Only when asked.
  }, [ask]);

  // Only on a web page (there's a page to name).
  if (tab.id == null || !page) return said ? <Alert tone={said.tone}>{said.text}</Alert> : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!what.trim() || busy || openOn == null) return;
    setBusy(true);
    setSaid(null);
    const res = await send({
      type: "reportProblem",
      tabId: tab.id,
      page: openOn,
      about: elsewhere ? about : undefined,
      what: what.trim(),
      picture: owner && picture && !elsewhere,
    });
    setBusy(false);
    if (res?.ok) {
      setSaid({
        tone: "success",
        text: owner ? PICTURE_SAYS[String(res.picture)] || PICTURE_SAYS.none : "Sent. Thank you: we'll look into it.",
      });
      setWhat("");
      setPicture(false);
      setOpenOn(null);
    } else {
      setSaid({ tone: "error", text: res?.error || "Couldn't send it. Try again." });
    }
  }

  return (
    <div ref={formRef} className="flex flex-col gap-2 border-t pt-3" data-testid="report-problem">
      {openOn == null && (
        <button
          type="button"
          className="flex cursor-pointer items-center gap-1.5 self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => {
            setOpenOn(page);
            setSaid(null);
          }}
        >
          <Bug className="size-3.5" aria-hidden />
          Report a problem
        </button>
      )}
      {openOn != null && (
        <form className="flex flex-col gap-2" onSubmit={submit} aria-label="Report a problem">
          {others.length > 0 && (
            <Field label="Which page is it about?">
              {(id) => (
                <Select id={id} value={about || openOn} onChange={(e) => setAbout(e.target.value)}>
                  <option value={openOn}>This page ({openOn.slice(Math.max(0, openOn.indexOf("/"))) || openOn})</option>
                  {others.map((p) => (
                    <option key={p.place} value={p.place}>
                      {pageChoiceLabel(p)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          {/* The exact page sent, in full. */}
          <p className="break-all text-[11px] text-muted-foreground">About {about || openOn}</p>
          <Field label="What happened?">
            {(id) => (
              <Textarea
                id={id}
                autoFocus
                required
                rows={3}
                maxLength={2000}
                placeholder="The résumé didn't attach"
                value={what}
                onChange={(e) => setWhat(e.target.value)}
              />
            )}
          </Field>
          {owner && !elsewhere ? (
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                className="size-4 accent-[var(--primary)]"
                checked={picture}
                onChange={(e) => setPicture(e.target.checked)}
              />
              Add a picture of this page
            </label>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              Sent with {elsewhere ? "that" : "this"} page's address and Job Catcher's version. Never your answers.
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" size="sm" busy={busy} disabled={!what.trim()}>
              {!busy && <Send />}
              Send
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpenOn(null)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {said && <Alert tone={said.tone}>{said.text}</Alert>}
    </div>
  );
}
