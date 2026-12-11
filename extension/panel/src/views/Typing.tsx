// "Type like you" (071 B): Chrome's own keys and clicks for the boxes a site
// keeps only when a person really typed (Workday's month / year boxes). It
// needs Chrome's optional "debugger" permission, asked here and only from the
// user's own press (Chrome refuses an ask that isn't), never at install.
//   - TypingCard: after a fill left boxes that need it, one card: Allow typing
//     (asks Chrome, then fills just those boxes) or Not now (quiet for 7 days).
//   - TypingSetting: Settings' switch; off forgets the permission too.
// Self-contained: it asks the background itself and listens for its updates.
import * as React from "react";
import { Keyboard } from "lucide-react";
import { Button, Card, Muted, Switch } from "@/ui";
import { send } from "@/lib/chrome";

export const NOT_NOW_KEY = "je_typing_not_now";
export const NOT_NOW_MS = 7 * 24 * 60 * 60_000;
const PERMISSION: chrome.permissions.Permissions = { permissions: ["debugger"] };
/** Allowed, but this Job Catcher can't use it until it's reloaded once. */
export const RELOAD_NOTE = "Couldn't type here: reload Job Catcher once (chrome://extensions, then Reload on Job Catcher), then press Fill again.";

type TypingState = { state: "granted" | "ask" | "off"; need: number; notNowUntil: number; reload?: boolean };

/** The background's view of typing for a tab, kept fresh as the tab's fill changes. */
function useTyping(tabId: number | null): [TypingState | null, () => Promise<void>] {
  const [st, setSt] = React.useState<TypingState | null>(null);
  const load = React.useCallback(async () => {
    const r = await send({ type: "getTypingState", tabId });
    if (r?.ok) setSt({ state: r.state, need: Number(r.need) || 0, notNowUntil: Number(r.notNowUntil) || 0, reload: !!r.reload });
  }, [tabId]);
  React.useEffect(() => {
    load();
    const on = (msg: { type?: string; tabId?: number }) => {
      if (msg?.type === "sessionChanged" && msg.tabId === tabId) load();
    };
    chrome.runtime.onMessage.addListener(on);
    return () => chrome.runtime.onMessage.removeListener(on);
  }, [tabId, load]);
  return [st, load];
}

/** The card a fill shows when some boxes need Chrome's own typing and it isn't allowed yet. */
export function TypingCard({ tabId }: { tabId: number | null }) {
  const [st, reload] = useTyping(tabId);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState("");
  if (!st || tabId == null || st.state !== "ask" || st.need < 1 || Date.now() < st.notNowUntil) return null;
  const n = st.need;

  async function allow() {
    setNote("");
    // Chrome asks only from the press itself: this is the first thing it does.
    let granted = false;
    try {
      granted = await chrome.permissions.request(PERMISSION);
    } catch {
      granted = false;
    }
    if (!granted) {
      setNote("Chrome didn't allow it. Those boxes are left for you.");
      return;
    }
    setBusy(true);
    const r = await send({ type: "typeLikeYou", tabId });
    setBusy(false);
    if (r?.reload) setNote(RELOAD_NOTE);
    else if (!r?.ok) setNote(r?.timedOut ? String(r.error || "The page didn't answer in time.") : "Couldn't type here. Those boxes are left for you.");
    await reload();
  }

  async function notNow() {
    try {
      await chrome.storage.local.set({ [NOT_NOW_KEY]: Date.now() + NOT_NOW_MS });
    } catch {
      /* the card just shows again */
    }
    await reload();
  }

  return (
    <Card className="flex flex-col gap-2 border-primary/50" data-testid="typing-card">
      <p className="text-sm font-medium">
        {n === 1 ? "1 box needs" : `${n} boxes need`} Job Catcher to type like you.
      </p>
      <Muted>Chrome will show a "debugging this browser" bar for a few seconds while it types. Press Cancel on it any time to stop.</Muted>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={allow} busy={busy} disabled={busy}>
          <Keyboard />
          Allow typing
        </Button>
        <Button size="sm" variant="ghost" onClick={notNow} disabled={busy}>
          Not now
        </Button>
      </div>
      {note && <Muted className="text-destructive">{note}</Muted>}
    </Card>
  );
}

/** Settings' switch: Chrome's own typing on (asks for the permission) or off (gives it back). */
export function TypingSetting() {
  const [st, reload] = useTyping(null);
  const [note, setNote] = React.useState("");
  const on = st?.state === "granted";

  async function change(v: boolean) {
    setNote("");
    if (v) {
      let granted = false;
      try {
        granted = await chrome.permissions.request(PERMISSION);
      } catch {
        granted = false;
      }
      if (!granted) setNote("Chrome didn't allow it.");
      await send({ type: "setTyping", on: true });
    } else {
      await send({ type: "setTyping", on: false });
      await chrome.permissions.remove(PERMISSION).catch(() => false);
    }
    await reload();
  }

  return (
    <Card className="flex flex-col gap-1" data-testid="typing-setting">
      <div className="flex items-center justify-between gap-2">
        <Muted className="font-medium uppercase tracking-wide">Type like you</Muted>
        <Switch checked={on} onCheckedChange={change} label="Type like you" />
      </div>
      <Muted>
        {on
          ? "On: when a box won't keep its answer, Job Catcher types it with Chrome's own keys. Chrome shows a \"debugging this browser\" bar while it does."
          : st?.state === "off"
            ? "Off: boxes a site keeps only from real typing are left for you."
            : "Asks first: Job Catcher offers it when a box needs it."}
      </Muted>
      {(note || (on && st?.reload)) && <Muted className="text-destructive">{note || RELOAD_NOTE}</Muted>}
    </Card>
  );
}
