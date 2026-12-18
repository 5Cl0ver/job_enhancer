// AI page mapping (spec 087 PR 6): on a site Job Catcher has never seen, the
// AI read what a box asks for from the page's labels only, and the user has
// an answer for it in their profile. It is a card, never a fill: "Use it"
// puts the answer in and tells the app this box is that (from then on it
// fills by itself on this site, with no AI); "Not this" makes sure it is
// never offered for this box again; "Dismiss" only hides it.
import * as React from "react";
import { Button } from "@/ui";
import { send } from "@/lib/chrome";
import { mapCardText } from "../../../src/autofill/mapPacket.js";

/** A map card as the page's row carries it (session.js `mapCards`). */
export interface MapCardData {
  key: string;
  value: string;
  widget: string;
  source: string;
  where: { system: string; host: string };
  box: object | null;
}

type Row = { id: string; frameId: number; label: string };

/** The card under a box left for the user, when the AI read what it asks. */
export function MapCard({ need, tabId }: { need: Row & { map?: MapCardData; once?: object }; tabId?: number | null }) {
  const card = need.map;
  const [gone, setGone] = React.useState<false | "used" | "not_this" | "dismissed">(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  // The user's own past answer (086 A) comes first: one card at a time.
  if (!card || need.once || gone === "dismissed") return null;
  if (gone) {
    return (
      <p className="mt-1 text-[11px] text-muted-foreground" data-testid="map-said">
        {gone === "used" ? "Used. Next time this box fills by itself on this site." : "Got it: never offered for this box again."}
      </p>
    );
  }
  const said = (s: "use" | "not_this") => send({ type: "fillMapSaid", said: s, packet: card.where, box: card.box, key: card.key, widget: card.widget });
  async function use() {
    if (tabId == null) return;
    setBusy(true);
    setError("");
    const r = await send({ type: "fillAction", tabId, frameId: need.frameId, action: "useText", id: need.id, value: card!.value });
    setBusy(false);
    if (!r?.ok) {
      setError("The page didn't take it. Answer it on the page.");
      return;
    }
    await said("use");
    setGone("used");
  }
  return (
    <div className="mt-1.5 rounded-md bg-info-soft px-2.5 py-2" data-testid="map-card">
      <p className="break-words text-xs text-foreground">{mapCardText(card)}</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" disabled={busy} onClick={use}>
          Use it
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={async () => {
            await said("not_this");
            setGone("not_this");
          }}
        >
          Not this
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setGone("dismissed")}>
          Dismiss
        </Button>
      </div>
      {error && <p className="mt-1 text-[11px] text-destructive">{error}</p>}
    </div>
  );
}
