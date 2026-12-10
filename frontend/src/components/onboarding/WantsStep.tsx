/**
 * Welcome step 2 (spec 061, US5): what you want, in three short parts.
 *   Titles  the ones read from your résumé, as tap chips (no AI), plus your own
 *   Where   near a place, near or remote, or remote only
 *   Pay     the least you'd take
 * Where and pay are saved to What I want (the one place bots, scoring and
 * Claude read them from); only what was changed here is sent. Titles picked
 * here become a bot on Next (it looks for them every morning), the same bot
 * /bots/new?titles= makes, so nothing picked is lost (spec 066).
 */
import { useState } from "react";
import { errorText } from "@/components/scout/errorText";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus } from "lucide-react";
import { type Draft, emptyDraft } from "@/components/bots/BotEditor";
import { TitleIdeas } from "@/components/bots/TitleIdeas";
import { Section } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useBotSetup, useBots, useCreateBot } from "@/hooks/useBots";
import { type LookingForInput, type RemoteRule, useLookingFor, useSaveLookingFor } from "@/hooks/useLookingFor";
import { useCreateTrack, useTracks } from "@/hooks/useScout";
import { toggleTitle, type BotInput, type BotPay } from "@/lib/bots";
import { BOT_TITLES } from "@/lib/boostWords";
import { cn } from "@/lib/utils";

const REMOTE: [RemoteRule, string][] = [
  ["no", "Near the place"],
  ["any", "Near or remote"],
  ["only", "Remote only"],
];

const PERIODS: [BotPay["period"], string][] = [
  ["hour", "an hour"],
  ["day", "a day"],
  ["week", "a week"],
  ["month", "a month"],
  ["year", "a year"],
];

const pill =
  "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-colors md:min-h-9";

export function WantsStep({ onNext }: { onNext: () => void }) {
  const { data: setup, isLoading: setupLoading } = useBotSetup();
  const { data: now, isLoading } = useLookingFor();
  const save = useSaveLookingFor();
  const { data: bots = [] } = useBots();
  const { data: tracks = [] } = useTracks();
  const createTrack = useCreateTrack();
  const createBot = useCreateBot();
  const qc = useQueryClient();
  // Why the bot couldn't be made, in the server's words ("You have 10 bots…").
  const [botFailed, setBotFailed] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [titles, setTitles] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  // Each stays null until changed here, so nothing else is overwritten.
  const [remote, setRemote] = useState<RemoteRule | null>(null);
  const [place, setPlace] = useState<string | null>(null);
  const [amount, setAmount] = useState<string | null>(null);
  const [period, setPeriod] = useState<BotPay["period"] | null>(null);

  if (isLoading || setupLoading) {
    return <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />;
  }

  const remoteNow = remote ?? now?.remote_rule ?? "any";
  const placeNow = place ?? now?.search_place?.text ?? "";
  const amountNow = amount ?? (now?.min_pay?.amount ? String(now.min_pay.amount) : "");
  const periodNow = period ?? now?.min_pay?.period ?? "year";
  const currency = now?.min_pay?.currency ?? setup?.currency ?? "USD";
  const fromSetup = new Set((setup?.titles ?? []).map((t) => t.title.toLowerCase()));
  const ownTitles = titles.filter((t) => !fromSetup.has(t.toLowerCase()));

  const changes = (): LookingForInput => {
    const out: LookingForInput = {};
    if (remote !== null && remote !== now?.remote_rule) out.remote_rule = remote;
    if (place !== null && place.trim() !== (now?.search_place?.text ?? "")) {
      out.search_place = place.trim()
        ? { text: place.trim(), country: now?.search_place?.country ?? null }
        : now?.search_place?.country
          ? { text: null, country: now.search_place.country }
          : null;
    }
    if (amount !== null || period !== null) {
      const n = Number(amountNow) || 0;
      out.min_pay = n ? { amount: n, currency, period: periodNow } : null;
    }
    return out;
  };

  const saveThen = (after: () => void) => {
    const c = changes();
    if (!Object.keys(c).length) return after();
    save.mutate(c, { onSuccess: after });
  };

  /** The picked titles as a bot, made the way /bots/new?titles= makes one:
   * a résumé type named after the first title (or the one already called
   * that), then the bot. Place, remote and pay stay the profile's. A bot
   * with these same titles already (Back, then Next) isn't made twice. */
  const makeBot = async () => {
    const same = (a: string[], b: string[]) =>
      a.length === b.length && a.every((t) => b.some((x) => x.toLowerCase() === t.toLowerCase()));
    if (bots.some((b) => same(b.titles, titles))) return;
    const name = titles[0];
    const track =
      tracks.find((t) => t.name.toLowerCase() === name.toLowerCase()) ??
      (await createTrack.mutateAsync({
        name,
        target_titles: titles.slice(0, BOT_TITLES),
        key_skills: [],
        skip_rules: { degree_only: false, max_years: null, exclude: [] },
        min_pay: null,
        resume_id: null,
        notes: null,
        levels: ["entry", "mid"],
      }));
    const body: BotInput = {
      ...emptyDraft(),
      name: `${name} bot`,
      resume_track_id: track.id,
      titles: titles.slice(0, BOT_TITLES),
    };
    delete (body as Partial<Draft>).newTrackName;
    await createBot.mutateAsync(body);
    // "Make your first bot" in Getting started ticks.
    qc.invalidateQueries({ queryKey: ["onboarding"] });
  };

  const next = () =>
    saveThen(async () => {
      if (!titles.length) return onNext();
      setBotFailed(null);
      setMaking(true);
      try {
        await makeBot();
      } catch (e) {
        setBotFailed(errorText(e, "Couldn't make the bot. Try again."));
        return;
      } finally {
        setMaking(false);
      }
      onNext();
    });

  const addTyped = () => {
    const t = typed.trim().slice(0, 120);
    if (t && !titles.some((x) => x.toLowerCase() === t.toLowerCase())) setTitles([...titles, t]);
    setTyped("");
  };

  return (
    <div className="flex flex-col gap-8">
      <p className="text-lg text-muted-foreground">
        Three quick things, so bots and scores look for the right jobs. Change where and pay any time in
        Me › What I want.
      </p>

      <Section label="Titles">
        <TitleIdeas
          setup={setup}
          chosen={titles}
          onToggle={(t) => setTitles((p) => toggleTitle(p, t))}
          heading={false}
        />
        {ownTitles.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Your own titles">
            {ownTitles.map((t) => (
              <li key={t}>
                <button
                  type="button"
                  aria-pressed
                  onClick={() => setTitles((p) => toggleTitle(p, t))}
                  className={cn(pill, "border-primary bg-primary text-primary-foreground")}
                >
                  {t}
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            addTyped();
          }}
        >
          <Input
            aria-label="Another title"
            placeholder="Another title, e.g. Help desk"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className="max-w-sm"
          />
          <Button type="submit" variant="outline" disabled={!typed.trim()}>
            <Plus aria-hidden /> Add
          </Button>
        </form>
        <p className="text-sm text-muted-foreground">
          {titles.length > 0
            ? "Next makes a bot that looks for these every morning. "
            : "Pick the ones you want and a bot looks for them every morning. "}
          Change titles any time in Find › My bots.
        </p>
      </Section>

      <Section label="Where">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Remote">
          {REMOTE.map(([v, label]) => (
            <button
              key={v}
              type="button"
              aria-pressed={remoteNow === v}
              onClick={() => setRemote(v)}
              className={cn(
                pill,
                remoteNow === v
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card hover:bg-accent",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {remoteNow !== "only" && (
          <div className="flex max-w-sm flex-col gap-1.5">
            <label htmlFor="wants-place" className="text-sm font-medium">
              Place
            </label>
            <Input
              id="wants-place"
              value={placeNow}
              placeholder={now?.address_place?.text || "Town, region"}
              onChange={(e) => setPlace(e.target.value)}
            />
            {!placeNow && now?.address_place?.text && (
              <p className="text-sm text-quiet">Empty: your address ({now.address_place.text}).</p>
            )}
          </div>
        )}
      </Section>

      <Section label="Pay">
        <div className="flex max-w-sm items-end gap-2">
          <div className="flex flex-1 flex-col gap-1.5">
            <label htmlFor="wants-pay" className="text-sm font-medium">
              The least you&rsquo;d take ({currency})
            </label>
            <Input
              id="wants-pay"
              type="number"
              min={0}
              inputMode="decimal"
              placeholder="Any pay"
              value={amountNow}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <select
            aria-label="Per"
            className="h-10 rounded-lg border border-input bg-card px-2 max-md:h-11"
            value={periodNow}
            onChange={(e) => setPeriod(e.target.value as BotPay["period"])}
          >
            {PERIODS.map(([v, words]) => (
              <option key={v} value={v}>
                {words}
              </option>
            ))}
          </select>
        </div>
      </Section>

      {save.isError && (
        <p role="alert" className="text-sm text-destructive">
          Couldn&rsquo;t save. Try again.
        </p>
      )}
      {botFailed && (
        <p role="alert" className="text-sm text-destructive">
          {botFailed} Or untick the titles to go on without a bot.
        </p>
      )}
      <Button size="lg" className="self-start" onClick={next} disabled={save.isPending || making}>
        {(save.isPending || making) && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        Next
      </Button>
    </div>
  );
}
