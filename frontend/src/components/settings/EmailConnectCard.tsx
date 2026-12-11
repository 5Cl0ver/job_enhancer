/**
 * Email (Me → Email, spec 051 US5): connect an inbox the simple way.
 *
 * Connecting starts with a picker (Gmail, Yahoo / AOL, iCloud, Other email,
 * and, said honestly, Outlook / Hotmail and Proton). Picking one shows that
 * provider's own numbered app-password steps with the direct link, then the
 * address and app-password fields. The picker comes from the server's one
 * provider list (GET /v1/email/providers). The password is encrypted at rest.
 *
 * Connected: the address, Check now, whether jobs move by themselves, and the
 * way to the Inbox. The Inbox page's header uses CheckNowButton and
 * ScanStatus from here.
 *
 * Forward your job emails (spec 070): when the server can receive forwarded
 * email, the picker's first choice gives a private address instead of asking
 * for a password (ForwardEmail). Once the user has one, it shows here.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  History,
  Loader2,
  Mail,
  MoreHorizontal,
  RefreshCw,
  Settings,
} from "lucide-react";
import { ApiError } from "@/lib/api";
import {
  useConnectEmail,
  useDisconnectEmail,
  useEmailAccount,
  useEmailForward,
  useEmailProviders,
  useForwardingOn,
  useEmailSettings,
  useScanRun,
  runIsActive,
  LOOK_BACK_DAYS,
  type EmailAccount,
  type ProviderInfo,
} from "@/hooks/useEmailAccount";
import { scanLine, updatesText } from "@/lib/emailUpdates";
import { dateTimeText } from "@/lib/inboxChecks";
import { useAttention } from "@/hooks/useAttention";
import { StatusChip } from "@/components/kit";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { ForwardEmail } from "@/components/settings/ForwardEmail";
import { cn } from "@/lib/utils";

/** Can this provider connect with an app password today? */
const canConnect = (p: Pick<ProviderInfo, "connect_method">) => p.connect_method === "app_password";

export function EmailConnectCard() {
  const { data: account, isLoading } = useEmailAccount();
  const { data: fwd } = useEmailForward();
  const [reconnecting, setReconnecting] = useState(false);
  // Forwarding already set up, no inbox: the address shows; the picker is a tap away.
  const [picking, setPicking] = useState(false);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Mail className="h-4 w-4" aria-hidden />
          Email
        </CardTitle>
        <CardDescription>
          The app reads your email for updates about your jobs and shows them in your Inbox. Read-only: a job
          moves by itself only when the app is sure which job an email is about, everything else waits for you,
          and every move can be undone.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…
          </div>
        ) : account && !reconnecting ? (
          <>
            <ConnectedView account={account} onReconnect={() => setReconnecting(true)} />
            <AlsoForward />
          </>
        ) : fwd?.address && !picking ? (
          <div className="space-y-3">
            <ForwardEmail />
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setPicking(true)}>
              Connect an inbox with an app password instead
            </Button>
          </div>
        ) : (
          <ConnectForm
            initialEmail={account?.email_address ?? ""}
            initialProvider={account?.provider}
            onDone={() => setReconnecting(false)}
          />
        )}
      </CardContent>
    </Card>
  );
}

/** Pick a provider, then its steps and the fields. */
export function ConnectForm({
  initialEmail = "",
  initialProvider,
  onDone,
}: {
  initialEmail?: string;
  initialProvider?: string;
  onDone?: () => void;
}) {
  const providers = useEmailProviders();
  // AOL sits under "Yahoo / AOL" in the picker.
  const [pickedKey, setPickedKey] = useState<string | null>(
    initialProvider === "aol" ? "yahoo" : (initialProvider ?? null),
  );
  const picked = providers.data?.find((p) => p.provider === pickedKey) ?? null;
  const forwardChoice = providers.data?.find((p) => p.connect_method === "forward_address") ?? null;
  const forwardOn = !!forwardChoice;

  if (providers.isLoading)
    return (
      <div className="space-y-2" aria-busy aria-label="Loading email providers">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-14 w-full rounded-lg" />
        ))}
      </div>
    );
  if (providers.isError || !providers.data)
    return (
      <p className="text-sm text-muted-foreground">
        Couldn&apos;t load the list of emails.{" "}
        <button type="button" className="font-medium underline" onClick={() => providers.refetch()}>
          Try again
        </button>
      </p>
    );

  if (!picked)
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium">Which email do you use?</p>
        <ul
          className="overflow-hidden rounded-card border bg-card [&>li+li]:border-t [&>li+li]:border-divider"
          aria-label="Email providers"
        >
          {providers.data.map((p) => (
            <li key={p.provider} className={cn(p.connect_method === "forward_address" && "bg-info-soft/40")}>
              <button
                type="button"
                onClick={() => setPickedKey(p.provider)}
                className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left transition-colors hover:bg-accent/60"
              >
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-sm font-semibold"
                  aria-hidden
                >
                  {p.name.charAt(0)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{p.name}</span>
                  {!canConnect(p) && (
                    <span className="block text-sm text-muted-foreground">
                      {p.connect_method === "forward_address"
                        ? (p.note ?? "Any email, no password")
                        : forwardOn
                          ? "Use forwarding instead"
                          : p.connect_method === "forward"
                            ? "Forward to an email you connect"
                            : "Not yet"}
                    </span>
                  )}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-quiet" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        {onDone && initialEmail && (
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
      </div>
    );

  if (picked.connect_method === "forward_address") return <ForwardEmail onBack={() => setPickedKey(null)} />;

  return (
    <ProviderSteps
      key={picked.provider}
      provider={picked}
      initialEmail={initialEmail}
      onBack={() => setPickedKey(null)}
      onDone={onDone}
      onForward={forwardChoice ? () => setPickedKey(forwardChoice.provider) : undefined}
    />
  );
}

/** Connected with an app password: forwarding from another address too. */
function AlsoForward() {
  const on = useForwardingOn();
  const { data: fwd } = useEmailForward();
  const [open, setOpen] = useState(false);
  if (!on) return null;
  if (fwd?.address || open)
    return (
      <div className="border-t pt-4">
        <ForwardEmail />
      </div>
    );
  return (
    <div className="border-t pt-3">
      <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setOpen(true)}>
        Also forward job emails from another address
      </Button>
    </div>
  );
}

function ProviderSteps({
  provider,
  initialEmail,
  onBack,
  onDone,
  onForward,
}: {
  provider: ProviderInfo;
  initialEmail: string;
  onBack: () => void;
  onDone?: () => void;
  /** Forwarding is on: Outlook and Proton offer it (spec 070). */
  onForward?: () => void;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("");
  const connect = useConnectEmail();
  const needsHost = provider.needs_host ?? false;

  const back = (
    <button
      type="button"
      onClick={onBack}
      className="-ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground md:min-h-8"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden /> Pick another email
    </button>
  );

  // Outlook and Proton: an honest line and the alternative, never a form
  // that would fail.
  if (!canConnect(provider))
    return (
      <div className="space-y-3" role="region" aria-label={provider.name}>
        {back}
        <p className="text-lg font-semibold">{provider.name}</p>
        <p className="rounded-lg bg-secondary px-4 py-3 text-sm">{provider.note}</p>
        {onForward && (
          <Button className="h-11 md:h-9" onClick={onForward}>
            Forward your job emails
          </Button>
        )}
      </div>
    );

  const ready =
    /.+@.+\..+/.test(email) &&
    password.trim().length > 0 &&
    (!needsHost || host.trim().length > 0) &&
    !connect.isPending;
  const submit = () =>
    connect.mutate(
      {
        email_address: email.trim(),
        app_password: password.trim(),
        imap_host: needsHost && host.trim() ? host.trim() : undefined,
        imap_port: needsHost && port ? Number(port) : undefined,
        provider: provider.provider,
      },
      { onSuccess: () => onDone?.() },
    );

  return (
    <form
      className="space-y-4"
      aria-label={provider.name}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) submit();
      }}
    >
      {back}
      <p className="text-lg font-semibold">{provider.name}</p>
      <ol className="space-y-2.5" aria-label={`${provider.name} steps`}>
        {provider.steps.map((step, i) => (
          <li key={step} className="flex gap-3 text-sm">
            <span
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
              aria-hidden
            >
              {i + 1}
            </span>
            <span className="pt-0.5">{step}</span>
          </li>
        ))}
      </ol>
      {provider.app_password_url && (
        <Button asChild variant="outline" className="h-11 gap-1.5 md:h-9">
          <a href={provider.app_password_url} target="_blank" rel="noreferrer">
            {provider.link_text ?? "Make an app password"}
            <ArrowUpRight className="h-4 w-4" aria-hidden />
          </a>
        </Button>
      )}
      {provider.note && <p className="text-sm text-muted-foreground">{provider.note}</p>}

      <div className="space-y-1.5">
        <Label htmlFor="email-addr">Email address</Label>
        <Input
          id="email-addr"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          autoComplete="email"
          spellCheck={false}
          className="h-11 md:h-9"
        />
      </div>
      {needsHost && (
        <div className="grid grid-cols-3 gap-2">
          <div className="col-span-2 space-y-1.5">
            <Label htmlFor="imap-host">IMAP server</Label>
            <Input
              id="imap-host"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="imap.example.com"
              spellCheck={false}
              className="h-11 md:h-9"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="imap-port">Port</Label>
            <Input
              id="imap-port"
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder="993"
              inputMode="numeric"
              className="h-11 md:h-9"
            />
          </div>
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="app-pw">App password</Label>
        <Input
          id="app-pw"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Not your normal password"
          autoComplete="off"
          spellCheck={false}
          className="h-11 md:h-9"
        />
        <p className="text-xs text-muted-foreground">Stored encrypted. You can delete the app password any time.</p>
      </div>

      {connect.isError && (
        <p role="alert" className="text-sm text-problem">
          {connect.error instanceof ApiError
            ? connect.error.message
            : "Couldn't connect. Check the address and app password."}
        </p>
      )}

      <div className="flex gap-2">
        <Button type="submit" disabled={!ready} className="h-11 gap-1.5 md:h-9">
          {connect.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          Connect
        </Button>
        {onDone && initialEmail && (
          <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={onDone}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

function ConnectedView({ account, onReconnect }: { account: EmailAccount; onReconnect: () => void }) {
  const check = useScanRun();
  const disconnect = useDisconnectEmail();
  const [asking, setAsking] = useState(false);
  const lastScan = account.last_scan_at ? new Date(account.last_scan_at).toLocaleString() : "never";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{account.email_address}</span>
            {account.status === "error" ? (
              <StatusChip tone="problem">Reconnect needed</StatusChip>
            ) : (
              <StatusChip tone="done">
                <Check className="h-3 w-3" aria-hidden /> Connected
              </StatusChip>
            )}
          </div>
          <p className="text-xs text-muted-foreground">Last checked: {lastScan}</p>
        </div>
        <CheckNowButton check={check} />
      </div>

      {account.status === "error" && (
        <p className="rounded-lg bg-problem-soft px-3 py-2 text-sm text-problem">
          <LoginHelp account={account} />{" "}
          <button type="button" className="font-medium underline" onClick={onReconnect}>
            Reconnect
          </button>
        </p>
      )}

      <ScanStatus check={check} provider={account.provider} />

      <AutoMoveSwitch account={account} />

      <InboxLink />

      <div className="flex flex-col items-end gap-2 border-t pt-3">
        {asking ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <p className="text-sm">Disconnect? The updates found from your email are deleted too.</p>
            <Button variant="ghost" size="sm" onClick={() => setAsking(false)} disabled={disconnect.isPending}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => disconnect.mutate(undefined, { onSuccess: () => setAsking(false) })}
              disabled={disconnect.isPending}
              className="gap-2"
            >
              {disconnect.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              Disconnect
            </Button>
          </div>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              disconnect.reset();
              setAsking(true);
            }}
            className="text-muted-foreground"
          >
            Disconnect email
          </Button>
        )}
        {disconnect.isError && (
          <p role="alert" className="text-sm text-destructive">
            Couldn&rsquo;t disconnect. Try again.
          </p>
        )}
      </div>
    </div>
  );
}

/** Why the email needs reconnecting, in the provider's own plain words when
 * the mail server turned the app password down (Gmail says why). */
export function LoginHelp({ account }: { account: Pick<EmailAccount, "provider" | "last_error"> }) {
  const { data: providers } = useEmailProviders();
  const help = providers?.find((p) => p.provider === account.provider)?.login_help;
  const loginFailed = /login failed/i.test(account.last_error ?? "");
  return <>{loginFailed && help ? help : account.last_error || "Your email needs reconnecting."}</>;
}

type CheckState = ReturnType<typeof useScanRun>;

/** ONE button for the inbox (spec 051, 058): "Check now" reads what's new;
 * its ⋯ menu holds the slower look back and Email settings. The server runs
 * either by itself, so leaving the page is fine. */
export function CheckNowButton({ check, className }: { check: CheckState; className?: string }) {
  const busy = runIsActive(check.run) || check.start.isPending;
  return (
    <div className={cn("flex shrink-0 items-center", className)}>
      <Button
        variant="outline"
        onClick={() => check.start.mutate("scan")}
        disabled={busy}
        className="h-11 gap-1.5 rounded-r-none border-r-0 md:h-9"
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        ) : (
          <RefreshCw className="h-4 w-4" aria-hidden />
        )}
        {busy ? "Checking…" : "Check now"}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="icon"
            aria-label="More ways to check"
            className="h-11 w-11 rounded-l-none md:h-9 md:w-9"
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-72">
          <DropdownMenuItem
            disabled={busy}
            className="flex-col items-start gap-0.5 py-2 pointer-coarse:min-h-11"
            onSelect={() => check.start.mutate("look_back")}
          >
            <span className="flex items-center gap-1.5 font-medium">
              <History className="h-4 w-4 shrink-0" aria-hidden />
              Look back {LOOK_BACK_DAYS} days
            </span>
            <span className="text-xs text-muted-foreground">
              Slower. Finds emails an older version missed. Never moves a job.
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem asChild className="pointer-coarse:min-h-11">
            <Link to="/me/email">
              <Settings className="h-4 w-4" aria-hidden /> Email settings
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** What the check is doing now, or how it ended — one plain line. */
export function ScanStatus({ check, provider }: { check: CheckState; provider: string }) {
  const { data: providers } = useEmailProviders();
  if (check.start.isError) {
    const e = check.start.error;
    return (
      <p className="text-sm text-problem" aria-live="polite">
        {e instanceof ApiError ? e.message : "Couldn't start the check. Try again."}
      </p>
    );
  }
  const line = scanLine(check.run, provider, dateTimeText);
  if (!line) return null;
  const help =
    check.run?.stop_reason === "login_failed"
      ? providers?.find((p) => p.provider === provider)?.login_help
      : null;
  const bad = line.tone === "error" || line.tone === "wait";
  return (
    <p
      className={cn("flex items-center gap-1.5 text-sm", bad ? "text-problem" : "text-muted-foreground")}
      aria-live="polite"
    >
      {(line.tone === "busy" || line.tone === "paused") && (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
      )}
      <span>
        {help ?? line.text}
        {line.tone === "busy" && " · you can leave this page"}
      </span>
    </p>
  );
}

/** On: an email the app is sure about moves its job by itself. */
export function AutoMoveSwitch({ account }: { account: EmailAccount }) {
  const settings = useEmailSettings();
  const on = account.auto_move ?? true;
  return (
    <div className="flex items-center justify-between gap-3 border-t pt-3">
      <span className="min-w-0">
        <Label htmlFor="auto-move" className="text-sm font-medium">
          Move jobs automatically
        </Label>
        <span className="block text-xs text-muted-foreground">
          Only when the app is sure which job an email is about. You can undo any move.
        </span>
        {settings.isError && <span className="block text-xs text-problem">Couldn&apos;t save that. Try again.</span>}
      </span>
      <Switch
        id="auto-move"
        checked={on}
        disabled={settings.isPending}
        onCheckedChange={(checked) => settings.mutate({ auto_move: checked })}
      />
    </div>
  );
}

/** Where updates are answered: one link with the one New count (the same as
 * the Inbox badge; spec 058). */
function InboxLink() {
  const { data: attention } = useAttention();
  const fresh = attention?.email_review ?? 0;
  return (
    <Link
      to="/email-updates"
      className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm hover:bg-muted/40"
    >
      <span>
        <span className="font-medium">Inbox</span>
        <span className="block text-xs text-muted-foreground">
          {fresh === 0 ? "Nothing new." : `${updatesText(fresh)} new`}
        </span>
      </span>
      <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden />
    </Link>
  );
}
