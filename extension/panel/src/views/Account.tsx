// The account Job Catcher is signed in to (069 C): a warning when it isn't
// the account open in Job Enhancer in this browser, with one-tap Switch (the
// usual Connect, to that account), and a Sign out that asks first.
import * as React from "react";
import { LogOut, RefreshCw } from "lucide-react";
import { Alert, Button } from "@/ui";
import { send } from "@/lib/chrome";

/**
 * "Job Catcher is signed in as another account": Fill would use that
 * account's résumé and jobs. Switch signs out here and starts Connect, which
 * opens Job Enhancer to press Connect (on the account it's signed in to).
 */
export function OtherAccountCard({ email, onSwitched }: { email: string; onSwitched?: () => void }) {
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState("");
  async function switchIt() {
    setBusy(true);
    setFailed("");
    const res = await send({ type: "switchAccount" });
    setBusy(false);
    if (res?.ok) onSwitched?.();
    else setFailed(res?.error || "Couldn't start switching. Try again.");
  }
  return (
    <div data-testid="other-account">
      <Alert tone="warning">
        <span className="flex flex-col gap-2">
          <span>
            Job Catcher is signed in as <span className="break-all font-medium">{email || "another account"}</span>, not the account open in Job Enhancer. Fill would use that account's résumé and jobs.
          </span>
          <Button size="sm" variant="outline" className="self-start" onClick={switchIt} busy={busy}>
            {!busy && <RefreshCw />}
            Switch to the app's account
          </Button>
          {failed && <span className="text-xs text-destructive">{failed}</span>}
        </span>
      </Alert>
    </div>
  );
}

/** Sign out, after "Sign out of …?" (069 C: it used to sign out on the first press). */
export function SignOutButton({ email, onSignedOut }: { email: string; onSignedOut: () => void }) {
  const [asking, setAsking] = React.useState(false);
  const [leaving, setLeaving] = React.useState(false);
  async function signOut() {
    setLeaving(true);
    await send({ type: "signOut" });
    onSignedOut();
  }
  if (!asking)
    return (
      <Button variant="ghost" size="sm" onClick={() => setAsking(true)}>
        <LogOut />
        Sign out
      </Button>
    );
  return (
    <div className="flex w-full flex-col gap-2 rounded-lg border border-divider p-3" role="group" aria-label="Sign out?" data-testid="sign-out-confirm">
      <p className="text-sm">
        Sign out of <span className="break-all font-medium">{email || "this account"}</span>? Fill and Save stop until you connect again.
      </p>
      <div className="flex gap-2">
        <Button size="sm" variant="destructive" onClick={signOut} busy={leaving}>
          {!leaving && <LogOut />}
          Sign out
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAsking(false)} disabled={leaving}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
