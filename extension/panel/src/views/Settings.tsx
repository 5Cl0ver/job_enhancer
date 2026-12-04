// "Settings": the account, the Claude Project link, and where things are.
import { TaughtList } from "@/views/Point";
import * as React from "react";
import { Bug, ExternalLink, Keyboard, LogOut } from "lucide-react";
import { Button, Card, Field, Input, Muted, SectionTitle } from "@/ui";
import { appUrl, send } from "@/lib/chrome";
import { openShortcuts, useShortcut } from "@/lib/shortcut";
import { usePanel } from "@/lib/store";

export function Settings({ onReport }: { onReport?: () => void }) {
  const { auth, signedOut, claudeUrl, setClaudeUrl } = usePanel();
  const [leaving, setLeaving] = React.useState(false);
  const version = chrome.runtime.getManifest().version;

  async function signOut() {
    setLeaving(true);
    await send({ type: "signOut" });
    signedOut();
  }

  return (
    <div className="flex flex-col gap-3">
      <SectionTitle>Me</SectionTitle>

      <Card className="flex flex-col gap-2">
        <Muted className="font-medium uppercase tracking-wide">Account</Muted>
        <p className="truncate font-medium">{auth.email || "Signed in"}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => chrome.tabs.create({ url: appUrl() })}>
            <ExternalLink />
            Open Job Enhancer
          </Button>
          <Button variant="ghost" size="sm" onClick={signOut} busy={leaving}>
            {!leaving && <LogOut />}Sign out
          </Button>
        </div>
      </Card>

      <ShortcutCard />

      <TaughtList />

      <Card className="flex flex-col gap-2">
        <Field label="Claude Project link">
          {(id) => (
            <Input
              id={id}
              placeholder="https://claude.ai/project/…"
              spellCheck={false}
              value={claudeUrl}
              onChange={(e) => setClaudeUrl(e.target.value)}
            />
          )}
        </Field>
        <Muted>Write › My Claude opens your drafts here. The same link is used in the app.</Muted>
      </Card>

      {/* Anyone can tell us (spec 044): opens the form under This page, about that page. */}
      {onReport && (
        <Card className="flex flex-col gap-2">
          <Muted className="font-medium uppercase tracking-wide">Something wrong?</Muted>
          <Button variant="outline" size="sm" className="self-start" onClick={onReport}>
            <Bug />
            Report a problem
          </Button>
        </Card>
      )}

      <Muted className="text-center">Job Catcher v{version}</Muted>
    </div>
  );
}

/** The key that fills the page (spec 053): what Chrome really gave it, and where to change it. */
function ShortcutCard() {
  const key = useShortcut();
  return (
    <Card className="flex flex-col gap-2" data-testid="shortcut-card">
      <Muted className="font-medium uppercase tracking-wide">Keyboard shortcut</Muted>
      <p className="min-h-5 text-sm">
        {key == null ? null : key ? (
          <>
            Autofill this page: <kbd className="rounded border px-1 font-mono">{key}</kbd>
          </>
        ) : (
          "No key yet: another extension took it. Pick one below."
        )}
      </p>
      <Button variant="outline" size="sm" className="self-start" onClick={openShortcuts}>
        <Keyboard />
        Change shortcut
      </Button>
    </Card>
  );
}
