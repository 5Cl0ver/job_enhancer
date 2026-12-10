import { useState } from "react";
import { OUTSIDE_TITLE, OutsideFrame } from "@/components/layout/BrandMark";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Loader2, MailCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { rememberRedirect, safeRedirect } from "@/lib/safeRedirect";
import { markSignedIn } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/** Supabase's "this email isn't confirmed yet" (its code, or its words). */
function notConfirmed(error: { code?: string; message?: string }): boolean {
  return error.code === "email_not_confirmed" || /not confirmed/i.test(error.message ?? "");
}

/** GitHub sign-in shows only where its provider is turned on (050 C). */
const GITHUB_ON = import.meta.env.VITE_AUTH_GITHUB === "true";

export function Login() {
  const navigate = useNavigate();
  const supabase = createClient();
  const [params] = useSearchParams();
  const location = useLocation();
  // Back to where the person was going (only ever a page in this app).
  const from = (location.state as { from?: { pathname?: string; search?: string } } | null)?.from;
  const next = safeRedirect(
    params.get("redirect") ?? (from?.pathname ? `${from.pathname}${from.search ?? ""}` : null),
  );

  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  // Signed up, waiting for the confirmation link: the address it went to.
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(
    params.get("signout") === "offline"
      ? "You're signed out here. We couldn't reach the server, so other devices may still be signed in."
      : null,
  );
  const [loading, setLoading] = useState(false);

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      if (mode === "signin") {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        // Signed up but the link isn't opened yet: the same Check your inbox,
        // with Send it again, for this email.
        if (error && notConfirmed(error)) {
          setSentTo(email);
          return;
        }
        if (error) throw error;
        markSignedIn(data.session);
        navigate(next, { replace: true });
      } else {
        // The name rides along as user_metadata.full_name: the account takes
        // it as its name on the first sign-in (backend middleware/auth.py).
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { full_name: name.trim() } },
        });
        if (error) throw error;
        // An email that already has an account comes back with no identities
        // and no email is sent: say so instead of "check your inbox".
        if (data.user && data.user.identities?.length === 0) {
          throw new Error("That email already has an account. Sign in instead.");
        }
        if (data.session) {
          markSignedIn(data.session);
          navigate(next, { replace: true });
        } else {
          setSentTo(email);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  const handleGitHub = async () => {
    setError(null);
    rememberRedirect(next);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "github",
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    });
    if (error) setError(error.message);
  };

  if (sentTo) {
    return (
      <CheckInbox
        email={sentTo}
        onSignIn={() => {
          setSentTo(null);
          setMode("signin");
          setPassword("");
        }}
      />
    );
  }

  return (
    <OutsideFrame>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className={OUTSIDE_TITLE}>
            {mode === "signin" ? "Welcome back" : "Create your account"}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {GITHUB_ON && (
            <>
              <Button variant="outline" className="w-full gap-2" onClick={handleGitHub}>
                Continue with GitHub
              </Button>

              <div className="relative text-center text-xs text-muted-foreground">
                <span className="bg-card px-2">or</span>
                <div className="absolute inset-x-0 top-1/2 -z-10 border-t" />
              </div>
            </>
          )}

          <form onSubmit={handleEmailAuth} className="space-y-3">
            {mode === "signup" && (
              <div className="space-y-1.5">
                <Label htmlFor="name">Your name</Label>
                <Input
                  id="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  maxLength={120}
                  autoComplete="name"
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
              />
            </div>

            {mode === "signin" && (
              <p className="text-right text-sm">
                <Link to="/forgot-password" className="text-muted-foreground underline">
                  Forgot password?
                </Link>
              </p>
            )}

            {error && <p className="text-sm text-destructive">{error}</p>}
            {info && <p className="text-sm text-done">{info}</p>}

            <Button type="submit" className="w-full gap-2" disabled={loading}>
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {mode === "signin" ? "Sign in" : "Sign up"}
            </Button>
          </form>

          <p className="text-center text-sm text-muted-foreground">
            {mode === "signin" ? "No account yet?" : "Already have an account?"}{" "}
            <button
              type="button"
              className="font-medium text-foreground underline"
              onClick={() => {
                setMode(mode === "signin" ? "signup" : "signin");
                setError(null);
                setInfo(null);
              }}
            >
              {mode === "signin" ? "Sign up" : "Sign in"}
            </button>
          </p>
        </CardContent>
      </Card>
    </OutsideFrame>
  );
}

/**
 * After sign-up (spec 061, US5): the account is made, and the link to
 * confirm it is on its way. Say where it went, and offer to send it again.
 */
function CheckInbox({ email, onSignIn }: { email: string; onSignIn: () => void }) {
  const supabase = createClient();
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const resend = async () => {
    setState("sending");
    setError(null);
    const { error } = await supabase.auth.resend({ type: "signup", email });
    if (error) {
      setError(error.message);
      setState("error");
    } else setState("sent");
  };

  return (
    <OutsideFrame>
      <Card className="w-full max-w-sm">
        <CardContent className="flex flex-col items-center gap-4 pt-8 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-new text-new-foreground">
            <MailCheck className="h-7 w-7" aria-hidden />
          </span>
          <h1>Check your inbox</h1>
          <p className="text-base text-muted-foreground">
            We sent a link to <b className="break-words font-semibold text-foreground">{email}</b>. Open it to
            confirm your account, and you&rsquo;re in.
          </p>
          <p className="text-sm text-quiet">Not there in a minute? Look in your spam folder.</p>
          {state === "sent" && (
            <p role="status" className="text-sm text-done">
              Sent again.
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex w-full flex-col gap-2">
            <Button variant="outline" className="w-full gap-2" onClick={resend} disabled={state === "sending"}>
              {state === "sending" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              Send it again
            </Button>
            <Button variant="ghost" className="w-full" onClick={onSignIn}>
              Confirmed? Sign in
            </Button>
          </div>
        </CardContent>
      </Card>
    </OutsideFrame>
  );
}
