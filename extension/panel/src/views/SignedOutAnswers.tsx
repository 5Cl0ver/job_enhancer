// Answers given on this browser while signed out (071 C-2): they filled
// applications while no one was signed in, and are never added to an
// account by themselves. Once someone signs in, one card asks: Add them to
// this account, or Don't add (they are dropped). Shown on every view. Each
// answer is named (074 C): "LinkedIn Profile: https://…".
import * as React from "react";
import { Button } from "@/ui";
import { send } from "@/lib/chrome";
import { usePanel } from "@/lib/store";

export function SignedOutAnswers({ email }: { email: string }) {
  const { tab } = usePanel();
  const [count, setCount] = React.useState(0);
  const [answers, setAnswers] = React.useState<{ question_text: string; answer: string }[]>([]);
  const [busy, setBusy] = React.useState<"" | "add" | "drop">("");
  const [said, setSaid] = React.useState("");

  const look = React.useCallback(async () => {
    const r = await send({ type: "signedOutAnswers" });
    setCount(typeof r?.count === "number" ? r.count : 0);
    setAnswers(Array.isArray(r?.answers) ? r.answers : []);
  }, []);
  React.useEffect(() => {
    look();
    const onMsg = (m: { type?: string }) => {
      if (m?.type === "queueChanged" || m?.type === "authChanged") look();
    };
    const runtime = globalThis.chrome?.runtime;
    runtime?.onMessage?.addListener(onMsg);
    return () => runtime?.onMessage?.removeListener(onMsg);
  }, [look, email]);

  async function choose(add: boolean) {
    setBusy(add ? "add" : "drop");
    const r = await send({ type: "adoptSignedOutAnswers", add, tabId: tab.id ?? null });
    setBusy("");
    if (!r?.ok) {
      setSaid("Couldn't do that. Try again.");
      return;
    }
    setSaid(add ? (r.left ? "Added. They'll reach your account once Job Catcher can reach the app." : "Added to your account.") : "Not added. They're gone from this browser.");
    setCount(0);
  }

  if (!count && !said) return null;
  return (
    <div className="px-4 pt-1" data-testid="signed-out-answers">
      <div className="flex flex-col gap-2.5 rounded-[20px] bg-card p-4 text-sm ring-1 ring-foreground/10" role="status">
        {count > 0 ? (
          <>
            <p className="break-words">
              {count === 1 ? "1 answer was" : `${count} answers were`} given on this browser while signed out. Add {count === 1 ? "it" : "them"} to {email ? <b className="font-semibold">{email}</b> : "this account"}?
            </p>
            {answers.length > 0 && (
              <ul className="flex flex-col gap-1 text-[13px]" data-testid="signed-out-answer-list">
                {answers.map((a, i) => (
                  <li key={i} className="break-words">
                    <span className="text-muted-foreground">{a.question_text}:</span> {a.answer}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex gap-2">
              <Button className="min-h-11 flex-1" busy={busy === "add"} disabled={!!busy} onClick={() => choose(true)}>
                Add
              </Button>
              <Button variant="ghost" className="min-h-11" busy={busy === "drop"} disabled={!!busy} onClick={() => choose(false)}>
                Don't add
              </Button>
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 break-words text-[13px] text-muted-foreground">{said}</p>
            <Button variant="ghost" size="sm" onClick={() => setSaid("")}>
              OK
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
