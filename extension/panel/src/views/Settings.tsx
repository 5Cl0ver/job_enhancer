// "Settings": the account, the Claude Project link, and where things are.
import { TaughtList } from "@/views/Point";
import { Bug, ExternalLink, Keyboard } from "lucide-react";
import * as React from "react";
import { Button, Card, Field, Input, Muted, SectionTitle, Switch } from "@/ui";
import { appUrl } from "@/lib/chrome";
import { openShortcuts, useShortcut } from "@/lib/shortcut";
import { usePanel } from "@/lib/store";
import { SignOutButton } from "@/views/Account";
import { TypingSetting } from "@/views/Typing";
import { StepModeSetting } from "@/views/StepMode";

export function Settings({ onReport }: { onReport?: () => void }) {
  const { auth, signedOut, claudeUrl, setClaudeUrl } = usePanel();
  const version = chrome.runtime.getManifest().version;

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
          {/* Asks first (069 C): one stray press signed out with no way back but Connect. */}
          <SignOutButton email={auth.email} onSignedOut={signedOut} />
        </div>
      </Card>

      <ShortcutCard />

      {/* How Job Catcher moves through multi-step applications (085). */}
      <StepModeSetting />

      <TypingSetting />

      <ShareMeaningsSetting />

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

/** Settings: "Share which profile field a question asks for" (072 D4). On unless turned off. */
const SHARE_OFF_KEY = "je_share_meanings_off";

function ShareMeaningsSetting() {
  const [on, setOn] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    chrome.storage.local
      .get(SHARE_OFF_KEY)
      .then((r) => setOn(r[SHARE_OFF_KEY] !== true))
      .catch(() => setOn(true));
  }, []);
  async function change(v: boolean) {
    setOn(v);
    if (v) await chrome.storage.local.remove(SHARE_OFF_KEY);
    else await chrome.storage.local.set({ [SHARE_OFF_KEY]: true });
  }
  return (
    <Card className="flex flex-col gap-1" data-testid="share-meanings-setting">
      <div className="flex items-center justify-between gap-2">
        <Muted className="font-medium uppercase tracking-wide">Help others fill faster</Muted>
        <Switch
          checked={on !== false}
          onCheckedChange={change}
          label="Share which profile field a question asks for (never your answers)"
        />
      </div>
      <Muted>
        Share which profile field a question asks for (never your answers). Only a fingerprint of the question is
        sent, never its words, its choices or what you typed, and never for questions about work authorization,
        sponsorship, pay or who you are.
      </Muted>
      <Muted>
        Off, your fills never count toward how Job Catcher learns which way a kind of box takes an answer on a hiring
        site.
      </Muted>
    </Card>
  );
}
