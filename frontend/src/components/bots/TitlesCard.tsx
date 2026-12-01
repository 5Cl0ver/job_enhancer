/**
 * "Titles you'd be good at" as a card of its own (spec 050 F), on Find and
 * in Me → Résumés, not only inside the bot editor. Tap titles to pick them,
 * then "Make a bot with these" (a new bot, those titles filled in) or add
 * them to one of your bots. With none, it says why and where to fix it.
 * Smart boost's ideas (when it's on) follow the résumé's own.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { TitleIdeas } from "@/components/bots/TitleIdeas";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { useBotSetup, useBots, useUpdateBot } from "@/hooks/useBots";
import { useTracks } from "@/hooks/useScout";
import { toggleTitle } from "@/lib/bots";
import { BOT_TITLES, newBotLink } from "@/lib/boostWords";

export function TitlesCard({
  hideWithoutResume = false,
}: {
  /** Nothing at all with no résumé (on the résumé page itself, where a
   * link to add one would point at the page you're on). */
  hideWithoutResume?: boolean;
}) {
  const { data: setup, isLoading, isError } = useBotSetup();
  const { data: bots = [] } = useBots();
  const { data: tracks = [] } = useTracks();
  const update = useUpdateBot();
  const [picked, setPicked] = useState<string[]>([]);
  const [botId, setBotId] = useState("");

  const target = bots.find((b) => b.id === botId);
  const addToBot = () => {
    if (!target || !picked.length) return;
    // A bot with no titles of its own uses its résumé type's: keep those.
    const own = target.titles.length
      ? target.titles
      : (tracks.find((t) => t.id === target.resume_track_id)?.target_titles ??
        []);
    const have = new Set(own.map((t) => t.toLowerCase()));
    const titles = [
      ...own,
      ...picked.filter((t) => !have.has(t.toLowerCase())),
    ].slice(0, BOT_TITLES);
    update.mutate(
      { id: target.id, titles },
      {
        onSuccess: () => {
          toast.success(`Added to ${target.name}`);
          setPicked([]);
        },
        onError: (e) =>
          toast.error(errorText(e, "Couldn't add them. Try again.")),
      },
    );
  };

  if (hideWithoutResume && (isLoading || (setup && !setup.resume))) return null;
  return (
    <section
      aria-label="Titles you'd be good at"
      className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm"
    >
      <div>
        <h2 className="text-base font-semibold">
          Titles you&rsquo;d be good at
        </h2>
        {setup?.resume && (setup.titles ?? []).length > 0 && (
          <p className="text-xs text-muted-foreground">
            From {setup.resume.master ? "your master résumé" : "your résumé"} (
            {setup.resume.filename}). Tap the ones you want.
          </p>
        )}
      </div>
      {isLoading && (
        <Loader2
          className="h-4 w-4 animate-spin text-muted-foreground"
          aria-label="Loading"
        />
      )}
      {isError && (
        <p className="text-sm text-destructive">
          Couldn't load title ideas. Try again.
        </p>
      )}
      <TitleIdeas
        setup={setup}
        chosen={picked}
        onToggle={(t) => setPicked((p) => toggleTitle(p, t))}
        heading={false}
      />
      {(setup?.titles ?? []).length > 0 && !picked.length && (
        <p className="text-xs text-muted-foreground">
          Tap titles to pick them, then make a bot
          {bots.length ? " or add them to one" : ""}.
        </p>
      )}
      {picked.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            asChild
            size="sm"
            variant="outline"
            className="min-h-11 gap-1.5"
          >
            <Link to={newBotLink(picked)}>
              <Plus className="h-4 w-4" aria-hidden />
              Make a bot with these ({picked.length})
            </Link>
          </Button>
          {bots.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="titles-card-bot" className="sr-only">
                Add to which bot
              </label>
              <select
                id="titles-card-bot"
                className="h-11 max-w-[14rem] rounded-md border bg-background px-2 text-sm"
                value={botId}
                onChange={(e) => setBotId(e.target.value)}
              >
                <option value="">Add to a bot…</option>
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="outline"
                className="min-h-11"
                disabled={!target || update.isPending}
                onClick={addToBot}
              >
                {update.isPending && (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                )}
                Add
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
