/**
 * New bot / edit bot (spec 046 E, FR-024): one plain-English sentence with
 * tappable parts — "Find IT Support jobs within 25 mi of Maplecrest or
 * remote, paying at least $45,000 a year, posted in the last 7 days, from 4
 * sources, every weekday at 8:00." Tap a part to change it. Starter templates
 * fill it in one tap; Start makes the bot and its first run begins at once,
 * with results streaming into the live view.
 *
 * Spec 049 B: "Titles you'd be good at" from the résumé as tap chips, and a
 * bot's own pay starts in the profile's currency. Spec 049 D: place and pay
 * are the profile's ("Uses your profile") unless changed for this bot only.
 */
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChevronDown, Loader2, Play, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { TitleIdeas } from "@/components/bots/TitleIdeas";
import { useBotSetup, useCreateBot, useStartBot, useUpdateBot } from "@/hooks/useBots";
import { useLookingFor } from "@/hooks/useLookingFor";
import { useCreateTrack, useTracks } from "@/hooks/useScout";
import {
  type Bot,
  type BotInput,
  type BotPay,
  DEFAULT_SOURCES,
  GENERIC_TEMPLATES,
  LINKEDIN_NOTE,
  localZone,
  payWords,
  placeWords,
  PROMISE,
  scheduleWords,
  SOURCE_HINT,
  SOURCE_LABEL,
  SOURCE_ORDER,
  type SourceKey,
  type Template,
  toggleTitle,
} from "@/lib/bots";
import type { Track } from "@/lib/scout";
import { cn } from "@/lib/utils";

type Part = "titles" | "place" | "pay" | "recent" | "sources" | "schedule" | "more";

export interface Draft extends Omit<BotInput, "resume_track_id"> {
  resume_track_id: string | null;
  /** A generic template's type, made on Start when the user has none. */
  newTrackName: string | null;
}

const RECENT = [1, 3, 7, 14, 30];
const BOARD_SOURCES: SourceKey[] = ["indeed", "ziprecruiter", "linkedin"];

export function emptyDraft(): Draft {
  return {
    name: "",
    resume_track_id: null,
    newTrackName: null,
    titles: [],
    // Place, radius, remote and pay: null = your profile's (spec 049 D).
    place: null,
    radius: null,
    radius_unit: "mi",
    remote: null,
    min_pay: null,
    posted_within_days: 7,
    sources: { ...DEFAULT_SOURCES },
    schedule: { mode: "weekdays", time: "08:00", tz: localZone() },
  };
}

export function draftFromBot(b: Bot): Draft {
  return {
    name: b.name,
    resume_track_id: b.resume_track_id,
    newTrackName: null,
    titles: b.titles,
    place: b.place,
    radius: b.radius,
    radius_unit: b.radius_unit,
    remote: b.remote,
    min_pay: b.min_pay,
    posted_within_days: b.posted_within_days,
    sources: { ...b.sources },
    limits: b.limits,
    schedule: { ...b.schedule, tz: b.schedule.tz || localZone() },
  };
}

/** The draft after picking a template. */
export function applyTemplate(d: Draft, t: Template): Draft {
  return {
    ...d,
    name: d.name || `${t.name} bot`,
    resume_track_id: t.trackId ?? null,
    newTrackName: t.trackId ? null : t.name,
    // A résumé type's own titles are used as they change: none copied.
    titles: t.trackId ? [] : t.titles,
  };
}

function Chip({
  part,
  open,
  onOpen,
  children,
}: {
  part: Part;
  open: Part | null;
  onOpen: (p: Part | null) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open === part}
      aria-controls={`part-${part}`}
      onClick={() => onOpen(open === part ? null : part)}
      className={cn(
        "rounded-md px-1 font-semibold text-primary underline decoration-dotted underline-offset-4 hover:bg-primary/10",
        open === part && "bg-primary/10",
      )}
    >
      {children}
    </button>
  );
}

/** "Uses your profile: $50,000 a year · Change for this bot only" (049 D). */
function UsesProfile({
  id,
  words,
  from,
  onChange,
}: {
  id: string;
  words: string;
  from: string;
  onChange: () => void;
}) {
  return (
    <section id={id} className="space-y-2 rounded-lg border p-3 text-sm">
      <p>
        Uses {from}: <span className="font-medium">{words}</span>
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <Button size="sm" type="button" variant="outline" onClick={onChange}>
          Change for this bot only
        </Button>
        <Link to="/me/profile#looking-for" className="self-center text-muted-foreground underline">
          Change it everywhere
        </Link>
      </div>
    </section>
  );
}

function BackToProfile({ onClick, from = "your profile" }: { onClick: () => void; from?: string }) {
  return (
    <p className="text-xs text-muted-foreground">
      For this bot only.{" "}
      <button type="button" className="underline hover:text-foreground" onClick={onClick}>
        Use {from} instead
      </button>
    </p>
  );
}

export function BotEditor({
  bot,
  prefill,
}: {
  bot?: Bot;
  /** A new bot's starting values (spec 049: made from a saved search). */
  prefill?: Partial<Draft>;
}) {
  const navigate = useNavigate();
  const { data: prefs } = useLookingFor();
  const { data: tracks = [], isLoading: tracksLoading } = useTracks();
  const createTrack = useCreateTrack();
  const create = useCreateBot();
  const update = useUpdateBot();
  const start = useStartBot();
  const [d, setD] = useState<Draft>(() =>
    bot ? draftFromBot(bot) : { ...emptyDraft(), ...prefill },
  );
  const [open, setOpen] = useState<Part | null>(null);
  const [linkedinAsk, setLinkedinAsk] = useState(false);
  const [linkedinYes, setLinkedinYes] = useState(false);
  const set = (change: Partial<Draft>) => setD((x) => ({ ...x, ...change }));
  const { data: setup } = useBotSetup(d.resume_track_id);
  // A new bot leaves place and pay null: it uses the profile's (049 D) and
  // shows them as "Uses your profile"; nothing is copied into the bot.
  const currency = setup?.currency || "USD";

  const track = tracks.find((t) => t.id === d.resume_track_id);
  const shownTitles = d.titles.length ? d.titles : (track?.target_titles ?? []);
  const toggle = (title: string) =>
    setD((x) => {
      const own = tracks.find((t) => t.id === x.resume_track_id)?.target_titles ?? [];
      const needsType = !x.resume_track_id && !x.newTrackName;
      return {
        ...x,
        titles: toggleTitle(x.titles.length ? x.titles : own, title),
        // No starting point picked yet: the first title names the new type.
        newTrackName: needsType ? title : x.newTrackName,
      };
    });
  const titleWords = shownTitles.length
    ? shownTitles.slice(0, 2).join(" or ") + (shownTitles.length > 2 ? " +" : "")
    : (track?.name ?? "which jobs?");
  const sourceCount = SOURCE_ORDER.filter((s) => d.sources[s]).length;
  const templates: Template[] = useMemo(
    () => [
      ...tracks.map((t: Track) => ({
        key: `track-${t.id}`,
        name: t.name,
        titles: t.target_titles,
        trackId: t.id,
      })),
      ...GENERIC_TEMPLATES.filter(
        (g) => !tracks.some((t) => t.name.toLowerCase() === g.name.toLowerCase()),
      ),
    ],
    [tracks],
  );
  const ready = !!(d.resume_track_id || (d.newTrackName && d.titles.length));
  const busy = createTrack.isPending || create.isPending || update.isPending || start.isPending;

  const setSource = (s: SourceKey, on: boolean) => {
    if (s === "linkedin" && on && !linkedinYes) {
      setLinkedinAsk(true);
      return;
    }
    set({ sources: { ...d.sources, [s]: on } });
  };

  const trackId = async (): Promise<string> => {
    if (d.resume_track_id) return d.resume_track_id;
    const name = d.newTrackName || "My jobs";
    const same = tracks.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (same) return same.id;
    const t = await createTrack.mutateAsync({
      name,
      target_titles: d.titles,
      key_skills: [],
      skip_rules: { degree_only: false, max_years: null, exclude: [] },
      min_pay: null,
      resume_id: null,
      notes: null,
      levels: ["entry", "mid"],
    });
    return t.id;
  };

  const submit = async () => {
    try {
      const body: BotInput = {
        ...d,
        name: d.name.trim() || `${track?.name ?? d.newTrackName ?? "Job"} bot`,
        resume_track_id: await trackId(),
        linkedin_confirmed: d.sources.linkedin && linkedinYes,
      };
      delete (body as Partial<Draft>).newTrackName;
      if (bot) {
        await update.mutateAsync({ id: bot.id, ...body });
        toast.success("Saved");
        navigate("/bots");
        return;
      }
      const made = await create.mutateAsync(body);
      const run = await start.mutateAsync(made.id);
      navigate(`/bots/runs/${run.id}`);
    } catch (e) {
      toast.error(errorText(e, "Couldn't save the bot"));
    }
  };

  // What the bot will really use: its own overrides, else the résumé type's
  // pay, else your profile's (spec 049 D).
  const typePay: BotPay | null =
    track?.min_pay != null ? { amount: track.min_pay, currency: "USD", period: "year" } : null;
  const fallbackPay = track?.min_pay != null ? typePay : (prefs?.min_pay ?? null);
  const pay = payWords(d.min_pay ?? fallbackPay);
  const payFrom = track?.min_pay != null ? `your résumé type “${track.name}”` : "your profile";
  const ownPlace = d.place !== null || d.radius !== null || d.remote !== null;
  // Each part falls back on its own, as the server does.
  const shownPlace = {
    place: d.place ?? prefs?.place ?? null,
    radius: d.radius ?? prefs?.search_radius ?? null,
    radius_unit: d.radius !== null ? d.radius_unit : (prefs?.search_radius_unit ?? "mi"),
    remote: d.remote ?? prefs?.remote_rule ?? "any",
  };
  const placeOwn = () =>
    set({
      place: prefs?.place ? { ...prefs.place } : { anywhere: true },
      radius: prefs?.search_radius ?? 0,
      radius_unit: prefs?.search_radius_unit ?? "mi",
      remote: prefs?.remote_rule ?? "any",
    });
  const placeProfile = () => set({ place: null, radius: null, remote: null });
  const chip = (part: Part, text: React.ReactNode) => (
    <Chip part={part} open={open} onOpen={setOpen}>
      {text}
    </Chip>
  );

  return (
    <div className="space-y-5">
      {/* Templates wait for the user's own résumé types, so the row never
          jumps under a finger. */}
      {!bot && !tracksLoading && (
        <section aria-label="Start from" className="space-y-2">
          <h2 className="text-sm font-medium text-muted-foreground">Start from</h2>
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {templates.map((t) => {
              const on = t.trackId
                ? d.resume_track_id === t.trackId
                : d.newTrackName === t.name;
              return (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setD((x) => applyTemplate(x, t))}
                  className={cn(
                    "shrink-0 rounded-full border px-3 py-1.5 text-sm pointer-coarse:min-h-11",
                    on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent",
                  )}
                >
                  {t.name}
                  {t.trackId && <span className="sr-only"> (your résumé type)</span>}
                </button>
              );
            })}
          </div>
        </section>
      )}

      <div className="space-y-2">
        <Label htmlFor="bot-name">Name</Label>
        <Input
          id="bot-name"
          value={d.name}
          maxLength={80}
          placeholder="IT near home"
          onChange={(e) => set({ name: e.target.value })}
        />
      </div>

      <p className="rounded-xl border bg-card p-4 text-lg leading-relaxed" aria-label="Your bot">
        Find {chip("titles", titleWords)} jobs {chip("place", placeWords(shownPlace))},{" "}
        {chip("pay", pay ? `paying at least ${pay}` : "any pay")}, posted in the{" "}
        {chip("recent", `last ${d.posted_within_days} day${d.posted_within_days === 1 ? "" : "s"}`)},
        from {chip("sources", `${sourceCount} source${sourceCount === 1 ? "" : "s"}`)},{" "}
        {chip("schedule", scheduleWords(d.schedule))}.
      </p>

      <TitleIdeas setup={setup} chosen={shownTitles} onToggle={toggle} trackId={d.resume_track_id} />

      {open === "titles" && (
        <section id="part-titles" className="space-y-3 rounded-lg border p-3">
          <Label htmlFor="bot-track">Résumé type</Label>
          <select
            id="bot-track"
            className="h-9 w-full rounded-md border bg-background px-2"
            value={d.resume_track_id ?? ""}
            onChange={(e) =>
              set({ resume_track_id: e.target.value || null, newTrackName: null, titles: [] })
            }
          >
            <option value="">{d.newTrackName ? `New: ${d.newTrackName}` : "Pick one"}</option>
            {tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <Label htmlFor="bot-titles">Titles (one per line; empty = the type's own)</Label>
          <textarea
            id="bot-titles"
            className="min-h-20 w-full rounded-md border bg-background p-2 text-sm"
            value={d.titles.join("\n")}
            placeholder={track?.target_titles.join("\n")}
            onChange={(e) =>
              set({ titles: e.target.value.split("\n").map((t) => t.trimStart()).filter(Boolean) })
            }
          />
        </section>
      )}

      {open === "place" && !ownPlace && (
        <UsesProfile
          id="part-place"
          words={prefs?.where_words ?? "Anywhere"}
          from="your profile"
          onChange={placeOwn}
        />
      )}

      {open === "place" && ownPlace && (
        <section id="part-place" className="space-y-3 rounded-lg border p-3">
          <BackToProfile onClick={placeProfile} />
          <div className="flex flex-wrap gap-2" role="group" aria-label="Remote">
            {(
              [
                ["no", "Near the place"],
                ["any", "Near or remote"],
                ["only", "Remote only"],
              ] as const
            ).map(([v, label]) => (
              <Button
                key={v}
                size="sm"
                type="button"
                variant={d.remote === v ? "default" : "outline"}
                aria-pressed={d.remote === v}
                onClick={() => set({ remote: v })}
              >
                {label}
              </Button>
            ))}
          </div>
          {d.remote !== "only" && (
            <div className="grid grid-cols-[1fr_auto_auto] items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="bot-place">Place</Label>
                <Input
                  id="bot-place"
                  value={d.place?.text ?? ""}
                  placeholder="Anywhere"
                  onChange={(e) =>
                    set({ place: { ...d.place, anywhere: false, text: e.target.value } })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="bot-radius">Within</Label>
                <Input
                  id="bot-radius"
                  type="number"
                  min={1}
                  className="w-20"
                  value={d.radius || ""}
                  onChange={(e) => set({ radius: Number(e.target.value) || 0 })}
                />
              </div>
              <select
                aria-label="Unit"
                className="h-9 rounded-md border bg-background px-2"
                value={d.radius_unit}
                onChange={(e) => set({ radius_unit: e.target.value as "mi" | "km" })}
              >
                <option value="mi">mi</option>
                <option value="km">km</option>
              </select>
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="bot-country">Country (2 letters)</Label>
            <Input
              id="bot-country"
              className="w-20 uppercase"
              maxLength={2}
              value={d.place?.country ?? ""}
              onChange={(e) =>
                set({
                  place: { ...d.place, anywhere: false, country: e.target.value.toUpperCase() || null },
                })
              }
            />
          </div>
        </section>
      )}

      {open === "pay" && d.min_pay === null && (
        <UsesProfile
          id="part-pay"
          words={payWords(fallbackPay) ?? "Any pay"}
          from={payFrom}
          onChange={() =>
            set({ min_pay: fallbackPay ? { ...fallbackPay } : { amount: 0, currency, period: "year" } })
          }
        />
      )}

      {open === "pay" && d.min_pay !== null && (
        <section id="part-pay" className="grid grid-cols-[1fr_auto_auto] items-end gap-2 rounded-lg border p-3">
          <div className="col-span-3">
            <BackToProfile onClick={() => set({ min_pay: null })} from={payFrom} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="bot-pay">At least (0 = any pay)</Label>
            <Input
              id="bot-pay"
              type="number"
              min={0}
              value={d.min_pay?.amount ?? 0}
              onChange={(e) => {
                // 0 = no minimum for this bot (still its own setting).
                const amount = Number(e.target.value) || 0;
                set({ min_pay: { currency, period: "year", ...d.min_pay, amount } });
              }}
            />
          </div>
          <Input
            aria-label="Currency"
            className="w-20 uppercase"
            maxLength={3}
            value={d.min_pay?.currency ?? currency}
            onChange={(e) =>
              d.min_pay && set({ min_pay: { ...d.min_pay, currency: e.target.value.toUpperCase() } })
            }
          />
          <select
            aria-label="Per"
            className="h-9 rounded-md border bg-background px-2"
            value={d.min_pay?.period ?? "year"}
            onChange={(e) =>
              d.min_pay &&
              set({ min_pay: { ...d.min_pay, period: e.target.value as BotPay["period"] } })
            }
          >
            {(["hour", "day", "week", "month", "year"] as const).map((p) => (
              <option key={p} value={p}>
                a {p}
              </option>
            ))}
          </select>
        </section>
      )}

      {open === "recent" && (
        <section id="part-recent" className="flex flex-wrap gap-2 rounded-lg border p-3" aria-label="How recent">
          {RECENT.map((n) => (
            <Button
              key={n}
              size="sm"
              type="button"
              variant={d.posted_within_days === n ? "default" : "outline"}
              aria-pressed={d.posted_within_days === n}
              onClick={() => set({ posted_within_days: n })}
            >
              {n === 1 ? "Last day" : `Last ${n} days`}
            </Button>
          ))}
        </section>
      )}

      {open === "sources" && (
        <section id="part-sources" className="space-y-3 rounded-lg border p-3">
          {SOURCE_ORDER.map((s) => (
            <div key={s} className="flex items-center justify-between gap-3">
              <Label htmlFor={`src-${s}`} className="flex-1">
                {SOURCE_LABEL[s]}
                <span className="block text-xs font-normal text-muted-foreground">
                  {SOURCE_HINT[s]}
                </span>
              </Label>
              <Switch
                id={`src-${s}`}
                checked={d.sources[s]}
                onCheckedChange={(on) => setSource(s, on)}
              />
            </div>
          ))}
          {linkedinAsk && (
            <div role="alertdialog" aria-label="Turn on LinkedIn?" className="space-y-2 rounded-md bg-amber-50 p-3 text-sm dark:bg-amber-950/40">
              <p className="flex gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600" aria-hidden />
                {LINKEDIN_NOTE}
              </p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  type="button"
                  onClick={() => {
                    setLinkedinYes(true);
                    setLinkedinAsk(false);
                    set({ sources: { ...d.sources, linkedin: true } });
                  }}
                >
                  Turn on
                </Button>
                <Button size="sm" type="button" variant="ghost" onClick={() => setLinkedinAsk(false)}>
                  Keep it off
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      {open === "schedule" && (
        <section id="part-schedule" className="space-y-3 rounded-lg border p-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="When">
            {(
              [
                ["weekdays", "Weekdays"],
                ["daily", "Every day"],
                ["off", "Only when I press Start"],
              ] as const
            ).map(([v, label]) => (
              <Button
                key={v}
                size="sm"
                type="button"
                variant={d.schedule.mode === v ? "default" : "outline"}
                aria-pressed={d.schedule.mode === v}
                onClick={() => set({ schedule: { ...d.schedule, mode: v } })}
              >
                {label}
              </Button>
            ))}
          </div>
          {d.schedule.mode !== "off" && (
            <div className="flex items-center gap-2">
              <Label htmlFor="bot-time">At</Label>
              <Input
                id="bot-time"
                type="time"
                className="w-32"
                value={d.schedule.time ?? "08:00"}
                onChange={(e) => set({ schedule: { ...d.schedule, time: e.target.value } })}
              />
            </div>
          )}
        </section>
      )}

      <button
        type="button"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        aria-expanded={open === "more"}
        onClick={() => setOpen(open === "more" ? null : "more")}
      >
        <ChevronDown className={cn("h-4 w-4 transition-transform", open === "more" && "rotate-180")} aria-hidden />
        More (daily limits)
      </button>
      {open === "more" && (
        <section id="part-more" className="space-y-2 rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">
            Postings opened per day in your browser, per site. The safe ranges are kept for you.
          </p>
          {BOARD_SOURCES.filter((s) => d.sources[s]).map((s) => (
            <div key={s} className="flex items-center justify-between gap-3">
              <Label htmlFor={`limit-${s}`}>{SOURCE_LABEL[s]}</Label>
              <Input
                id={`limit-${s}`}
                type="number"
                min={0}
                className="w-24"
                value={d.limits?.[s]?.postings_per_day ?? (s === "linkedin" ? 20 : 40)}
                onChange={(e) =>
                  set({
                    limits: {
                      ...d.limits,
                      [s]: { ...d.limits?.[s], postings_per_day: Number(e.target.value) || 0 },
                    },
                  })
                }
              />
            </div>
          ))}
        </section>
      )}

      <div className="sticky bottom-0 -mx-4 space-y-2 border-t bg-background/95 p-4 backdrop-blur md:static md:mx-0 md:border-0 md:p-0">
        <Button className="w-full sm:w-auto" size="lg" onClick={() => void submit()} disabled={!ready || busy}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Play aria-hidden />}
          {bot ? "Save" : "Start"}
        </Button>
        {!ready && <p className="text-sm text-muted-foreground">Pick a starting point or a résumé type.</p>}
        <p className="text-xs text-muted-foreground">{PROMISE}</p>
      </div>
    </div>
  );
}
