// Signed out (074 C): Job Catcher still learns and fills. What the user types
// on an application is kept on this browser and fills the next one, so the
// panel keeps a small "This page" with Fill above the sign-in. Nothing that
// needs an account is shown here ("Save this page for testing" sends to the
// app, which needs a sign-in).
import * as React from "react";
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
        </Card>
      </section>
      <SignIn compact />
    </div>
  );
}
