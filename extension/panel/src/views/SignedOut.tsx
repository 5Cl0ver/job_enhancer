// Signed out (074 C): Job Catcher still learns and fills. What the user types
// on an application is kept on this browser and fills the next one, so the
// panel keeps a small "This page" with Fill above the sign-in. Nothing that
// needs an account works here: "Save this page for testing" sends to the
// app, which needs a sign-in, and takes out the details the account knows
// are yours. It is shown off, with why (081 B: the tester looked for it).
import * as React from "react";
import { FlaskConical } from "lucide-react";
import { Button, Card, Muted } from "@/ui";
import { send } from "@/lib/chrome";
import { pressSays } from "@/lib/press";
import { usePanel } from "@/lib/store";
import { SignIn } from "@/views/SignIn";

export function SignedOut() {
  const { tab, fill } = usePanel();
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState("");
  React.useEffect(() => setNote(""), [tab.url]);
  const form = !!fill.presence?.form;
  // A kept answer this fill had but didn't use (080 B3: "Discord careers
  // page" for Datadog's "How did you hear…", maybe another job's source; or one
  // none of a list's choices means): never a wrong pick, but said, so the
  // box left empty isn't a mystery.
  const unused = note ? fill.needYou.filter((n) => n.earlier || (n.reason === "no_option_match" && n.hint?.answer)) : [];
  const short = (a: string) => (a.length > 80 ? `${a.slice(0, 79)}…` : a);

  async function press() {
    if (tab.id == null) return;
    setBusy(true);
    setNote("");
    let r: Awaited<ReturnType<typeof send>> = null;
    try {
      r = await send({ type: "pressAutofill", tabId: tab.id });
    } finally {
      setBusy(false);
    }
    const filled = typeof r?.filled === "number" ? r.filled : 0;
    if (r?.problem === "signed_out") setNote("Nothing kept yet. Answers you type here fill the next application.");
    else if (r?.ok !== false) setNote(filled ? `Filled ${filled === 1 ? "1 box" : `${filled} boxes`}.` : "Nothing to fill from what's kept on this browser.");
    else setNote(pressSays(r) || "Couldn't fill this page. Press Fill again.");
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <section className="px-4 pt-4" aria-label="This page" data-testid="signed-out-page">
        <Card className="flex flex-col gap-2">
          <p className="text-sm">Signed out: answers you type are kept on this browser.</p>
          {form ? (
            <Button className="w-full" busy={busy} onClick={press}>
              Fill
            </Button>
          ) : (
            <Muted>Open an application to fill it.</Muted>
          )}
          {note && (
            <Muted role="status" data-testid="signed-out-note">
              {note}
            </Muted>
          )}
          {unused.length > 0 && (
            <div className="flex flex-col gap-1 text-xs" data-testid="signed-out-left">
              <p className="font-medium">Left for you on the page:</p>
              <ul className="flex flex-col gap-1">
                {unused.slice(0, 8).map((n) => (
                  <li key={`${n.frameId}:${n.id}`} className="break-words">
                    <span className="font-medium">{n.label}</span>
                    <span className="text-muted-foreground">
                      {n.earlier
                        ? ` · You said “${short(n.earlier)}” before. Where you found this job isn't known here, so it isn't used. Pick it on the page.`
                        : ` · Your answer “${short(n.hint!.answer)}” isn't one of the choices. Pick it on the page.`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
        {form && (
          <div className="flex flex-col gap-0.5 pt-2" data-testid="signed-out-save-page">
            <Button variant="ghost" size="sm" className="-ml-3 self-start" disabled aria-describedby="signed-out-save-why">
              <FlaskConical />
              Save this page for testing
            </Button>
            <Muted id="signed-out-save-why">Sign in to save this page for testing.</Muted>
          </div>
        )}
      </section>
      <SignIn compact />
    </div>
  );
}
