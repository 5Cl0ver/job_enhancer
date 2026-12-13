/**
 * New bot / edit bot (spec 046 E; spec 082 C, FR-010). Top to bottom:
 *   - Start from: templates, each showing the titles it really searches
 *     (no hidden title swap); one tap fills the titles in.
 *   - Looks for: the titles as chips you can remove, "+ Add", and
 *     suggestions from your résumé (spec 049 B) below.
 *   - Labeled rows, each opening its picker: Where · Pay · Posted · How often.
 *     Place and pay are your profile's ("Uses your profile") unless changed
 *     for this bot only (spec 049 D).
 *   - Where it looks: Company job lists and Job search services, each with
 *     where it works. The job boards (Indeed, ZipRecruiter, LinkedIn) show
 *     here only with "Job boards in your browser" on; else one line opens
 *     that optional extra right here, so the draft isn't lost.
 *   - A sticky "Start bot": the bot is made and its first run begins at once.
 *     It never sits disabled without saying why.
 */
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChevronRight, Loader2, Play, ShieldAlert, X } from "lucide-react";
import { toast } from "sonner";
import { WhereTag } from "@/components/bots/BotCard";
import { BrowserBoards } from "@/components/find/BrowserBoards";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { TitleIdeas } from "@/components/bots/TitleIdeas";
import {
  useBotSetup,
  useCreateBot,
  useStartBot,
  useUpdateBot,
} from "@/hooks/useBots";
import { useLookingFor } from "@/hooks/useLookingFor";
import { useCreateTrack, useTracks } from "@/hooks/useScout";
import { useSmartBoost } from "@/hooks/useSmartBoost";
import {
  BOARD_SOURCES,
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
  type SourceKey,
  type Template,
  toggleTitle,
} from "@/lib/bots";
import { FIND } from "@/lib/find";
import type { Track } from "@/lib/scout";
import { cn } from "@/lib/utils";

type Part = "track" | "place" | "pay" | "recent" | "schedule" | "limits";

export interface Draft extends Omit<BotInput, "resume_track_id"> {
  resume_track_id: string | null;
  /** A generic template's type, made on Start when the user has none. */
  newTrackName: string | null;
}

const RECENT = [1, 3, 7, 14, 30];
const SERVER_SOURCES: SourceKey[] = ["feeds", "apis"];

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

/** A small grey caps label over a part of the form. */
function PartLabel({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-[13px] font-semibold uppercase tracking-[0.04em] text-quiet">
      {children}
    </h2>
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
    <div id={id} className="space-y-2 text-sm">
      <p>
        Uses {from}: <span className="font-medium">{words}</span>
      </p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <Button size="sm" type="button" variant="outline" onClick={onChange}>
          Change for this bot only
        </Button>
        <Link
          to="/me/profile#looking-for"
          className="self-center text-muted-foreground underline"
        >
          Change it everywhere
        </Link>
      </div>
    </div>
  );
}

function BackToProfile({
  onClick,
  from = "your profile",
}: {
  onClick: () => void;
  from?: string;
}) {
  return (
    <p className="text-xs text-muted-foreground">
      For this bot only.{" "}
      <button
        type="button"
        className="underline hover:text-foreground"
        onClick={onClick}
      >
        Use {from} instead
      </button>
    </p>
  );
}

/** One labeled row: tap it to open its picker underneath. */
function SettingRow({
  part,
  label,
  value,
  open,
  onOpen,
  children,
}: {
  part: Part;
  label: string;
  value: React.ReactNode;
  open: Part | null;
  onOpen: (p: Part | null) => void;
  children: React.ReactNode;
}) {
  const isOpen = open === part;
  return (
    <li>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={`part-${part}`}
        onClick={() => onOpen(isOpen ? null : part)}
        className="flex min-h-13 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/60 md:px-5"
      >
        <span className="w-24 shrink-0 text-sm text-quiet">{label}</span>
        <span className="min-w-0 flex-1 text-[15px] font-medium break-words">
          {value}
        </span>
        <ChevronRight
          className={cn(
            "h-4 w-4 shrink-0 text-quiet transition-transform",
            isOpen && "rotate-90",
          )}
          aria-hidden
        />
      </button>
      {isOpen && (
        <div
          id={`part-${part}`}
          className="space-y-3 border-t border-divider bg-secondary/40 px-4 py-3 md:px-5"
        >
          {children}
        </div>
      )}
    </li>
  );
}

/** The titles as chips you can remove, and "+ Add". */
function TitleChips({
  titles,
  onRemove,
  onAdd,
}: {
  titles: string[];
  onRemove: (t: string) => void;
  onAdd: (t: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const add = () => {
    const t = text.trim();
    if (t) onAdd(t);
    setText("");
    setAdding(false);
  };
  return (
    <ul aria-label="Titles" className="flex flex-wrap gap-2">
      {titles.map((t) => (
        <li
          key={t}
          className="inline-flex max-w-full items-center gap-1 rounded-full border bg-card py-1 pr-1 pl-3 text-sm font-medium"
        >
          <span className="min-w-0 break-words">{t}</span>
          <button
            type="button"
            aria-label={`Remove ${t}`}
            onClick={() => onRemove(t)}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-quiet hover:bg-accent hover:text-foreground pointer-coarse:h-9 pointer-coarse:w-9"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </li>
      ))}
      <li>
        {adding ? (
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <Input
              aria-label="New title"
              autoFocus
              className="h-9 w-48 pointer-coarse:h-11"
              placeholder="Job title"
              maxLength={120}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => !text.trim() && setAdding(false)}
            />
            <Button type="submit" size="sm" className="pointer-coarse:h-11">
              Add
            </Button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex h-9 items-center gap-1 rounded-full border border-dashed px-3 text-sm font-medium text-muted-foreground hover:text-foreground pointer-coarse:h-11"
          >
            + Add
          </button>
        )}
      </li>
    </ul>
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
  const { data: boost } = useSmartBoost();
  const boards = !!boost?.browser_boards;
  const createTrack = useCreateTrack();
  const create = useCreateBot();
  const update = useUpdateBot();
  const start = useStartBot();
  const [d, setD] = useState<Draft>(() =>
    bot ? draftFromBot(bot) : { ...emptyDraft(), ...prefill },
  );
  const [open, setOpen] = useState<Part | null>(null);
  const [showExtra, setShowExtra] = useState(false);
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
      const own =
        tracks.find((t) => t.id === x.resume_track_id)?.target_titles ?? [];
      const needsType = !x.resume_track_id && !x.newTrackName;
      return {
        ...x,
        titles: toggleTitle(x.titles.length ? x.titles : own, title),
        // No starting point picked yet: the first title names the new type.
        newTrackName: needsType ? title : x.newTrackName,
      };
    });
  const addTitle = (title: string) => {
    if (shownTitles.some((t) => t.toLowerCase() === title.toLowerCase()))
      return;
    toggle(title);
  };
  const templates: Template[] = useMemo(
    () => [
      ...tracks.map((t: Track) => ({
        key: `track-${t.id}`,
        name: t.name,
        titles: t.target_titles,
        trackId: t.id,
      })),
      ...GENERIC_TEMPLATES.filter(
        (g) =>
          !tracks.some((t) => t.name.toLowerCase() === g.name.toLowerCase()),
      ),
    ],
    [tracks],
  );
  const ready = !!(d.resume_track_id || d.titles.length);
  const busy =
    createTrack.isPending ||
    create.isPending ||
    update.isPending ||
    start.isPending;

  const setSource = (s: SourceKey, on: boolean) => {
    if (s === "linkedin" && on && !linkedinYes) {
      setLinkedinAsk(true);
      return;
    }
    set({ sources: { ...d.sources, [s]: on } });
  };

  const trackId = async (): Promise<string> => {
    if (d.resume_track_id) return d.resume_track_id;
    const name = d.newTrackName || d.titles[0] || "My jobs";
    const same = tracks.find(
      (t) => t.name.toLowerCase() === name.toLowerCase(),
    );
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
        name:
          d.name.trim() ||
          `${track?.name ?? d.newTrackName ?? d.titles[0] ?? "Job"} bot`,
        resume_track_id: await trackId(),
        linkedin_confirmed: d.sources.linkedin && linkedinYes,
      };
      delete (body as Partial<Draft>).newTrackName;
      if (bot) {
        await update.mutateAsync({ id: bot.id, ...body });
        toast.success("Saved");
        navigate(FIND.bots);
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
    track?.min_pay != null
      ? { amount: track.min_pay, currency: "USD", period: "year" }
      : null;
  const fallbackPay =
    track?.min_pay != null ? typePay : (prefs?.min_pay ?? null);
  const pay = payWords(d.min_pay ?? fallbackPay);
  const payFrom =
    track?.min_pay != null
      ? `your résumé type “${track.name}”`
      : "your profile";
  const ownPlace = d.place !== null || d.radius !== null || d.remote !== null;
  // Each part falls back on its own, as the server does.
  const shownPlace = {
    place: d.place ?? prefs?.place ?? null,
    radius: d.radius ?? prefs?.search_radius ?? null,
    radius_unit:
      d.radius !== null ? d.radius_unit : (prefs?.search_radius_unit ?? "mi"),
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
  const where = placeWords(shownPlace);
  const firstUpper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const lookSources: SourceKey[] = boards
    ? [...SERVER_SOURCES, ...BOARD_SOURCES]
    : SERVER_SOURCES;
  const boardsOn = BOARD_SOURCES.filter((s) => d.sources[s]);

  return (
    <div className="space-y-7 pb-4">
      {/* Templates wait for the user's own résumé types, so the row never
          jumps under a finger. Each shows the titles it really searches. */}
      {!bot && !tracksLoading && (
        <section aria-label="Start from" className="space-y-2.5">
          <PartLabel>Start from</PartLabel>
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
                    "flex w-44 shrink-0 flex-col items-start gap-0.5 rounded-xl border px-3 py-2 text-left",
                    on
                      ? "border-foreground bg-foreground text-background"
                      : "bg-card hover:bg-accent",
                  )}
                >
                  <span className="text-sm font-semibold">
                    {t.name}
                    {t.trackId && (
                      <span className="sr-only"> (your résumé type)</span>
                    )}
                  </span>
                  <span
                    className={cn(
                      "line-clamp-2 text-xs",
                      on ? "text-background/75" : "text-muted-foreground",
                    )}
                  >
                    {t.titles.length ? t.titles.join(" · ") : "Its own titles"}
                  </span>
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

      <section aria-label="Looks for" className="space-y-3">
        <PartLabel>Looks for</PartLabel>
        <TitleChips titles={shownTitles} onRemove={toggle} onAdd={addTitle} />
        <TitleIdeas
          setup={setup}
          chosen={shownTitles}
          onToggle={toggle}
          trackId={d.resume_track_id}
        />
      </section>

      <ul
        aria-label="Bot settings"
        className="overflow-hidden rounded-card border bg-card [&>li+li]:border-t [&>li+li]:border-divider"
      >
        <SettingRow
          part="track"
          label="Résumé"
          value={
            track?.name ??
            (d.newTrackName ? `New: ${d.newTrackName}` : "From the first title")
          }
          open={open}
          onOpen={setOpen}
        >
          <Label htmlFor="bot-track">Résumé type it's scored against</Label>
          <select
            id="bot-track"
            className="h-10 w-full rounded-md border bg-background px-2"
            value={d.resume_track_id ?? ""}
            onChange={(e) =>
              set({
                resume_track_id: e.target.value || null,
                newTrackName: null,
                titles: [],
              })
            }
          >
            <option value="">
              {d.newTrackName
                ? `New: ${d.newTrackName}`
                : "A new one, named after the first title"}
            </option>
            {tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </SettingRow>

        <SettingRow
          part="place"
          label="Where"
          value={firstUpper(where)}
          open={open}
          onOpen={setOpen}
        >
          {!ownPlace ? (
            <UsesProfile
              id="place-profile"
              words={prefs?.where_words ?? "Anywhere"}
              from="your profile"
              onChange={placeOwn}
            />
          ) : (
            <>
              <BackToProfile onClick={placeProfile} />
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-label="Remote"
              >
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
                        set({
                          place: {
                            ...d.place,
                            anywhere: false,
                            text: e.target.value,
                          },
                        })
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
                      onChange={(e) =>
                        set({ radius: Number(e.target.value) || 0 })
                      }
                    />
                  </div>
                  <select
                    aria-label="Unit"
                    className="h-9 rounded-md border bg-background px-2"
                    value={d.radius_unit}
                    onChange={(e) =>
                      set({ radius_unit: e.target.value as "mi" | "km" })
                    }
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
                      place: {
                        ...d.place,
                        anywhere: false,
                        country: e.target.value.toUpperCase() || null,
                      },
                    })
                  }
                />
              </div>
            </>
          )}
        </SettingRow>

        <SettingRow
          part="pay"
          label="Pay"
          value={pay ? `At least ${pay}` : "Any pay"}
          open={open}
          onOpen={setOpen}
        >
          {d.min_pay === null ? (
            <UsesProfile
              id="pay-profile"
              words={payWords(fallbackPay) ?? "Any pay"}
              from={payFrom}
              onChange={() =>
                set({
                  min_pay: fallbackPay
                    ? { ...fallbackPay }
                    : { amount: 0, currency, period: "year" },
                })
              }
            />
          ) : (
            <div className="grid grid-cols-[1fr_auto_auto] items-end gap-2">
              <div className="col-span-3">
                <BackToProfile
                  onClick={() => set({ min_pay: null })}
                  from={payFrom}
                />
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
                    set({
                      min_pay: {
                        currency,
                        period: "year",
                        ...d.min_pay,
                        amount,
                      },
                    });
                  }}
                />
              </div>
              <Input
                aria-label="Currency"
                className="w-20 uppercase"
                maxLength={3}
                value={d.min_pay?.currency ?? currency}
                onChange={(e) =>
                  d.min_pay &&
                  set({
                    min_pay: {
                      ...d.min_pay,
                      currency: e.target.value.toUpperCase(),
                    },
                  })
                }
              />
              <select
                aria-label="Per"
                className="h-9 rounded-md border bg-background px-2"
                value={d.min_pay?.period ?? "year"}
                onChange={(e) =>
                  d.min_pay &&
                  set({
                    min_pay: {
                      ...d.min_pay,
                      period: e.target.value as BotPay["period"],
                    },
                  })
                }
              >
                {(["hour", "day", "week", "month", "year"] as const).map(
                  (p) => (
                    <option key={p} value={p}>
                      a {p}
                    </option>
                  ),
                )}
              </select>
            </div>
          )}
        </SettingRow>

        <SettingRow
          part="recent"
          label="Posted"
          value={
            d.posted_within_days === 1
              ? "In the last day"
              : `In the last ${d.posted_within_days} days`
          }
          open={open}
          onOpen={setOpen}
        >
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label="How recent"
          >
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
          </div>
        </SettingRow>

        <SettingRow
          part="schedule"
          label="How often"
          value={firstUpper(scheduleWords(d.schedule))}
          open={open}
          onOpen={setOpen}
        >
          <div className="flex flex-wrap gap-2" role="group" aria-label="When">
            {(
              [
                ["weekdays", "Weekdays"],
                ["daily", "Every day"],
                ["off", "Only when I press Run now"],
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
                onChange={(e) =>
                  set({ schedule: { ...d.schedule, time: e.target.value } })
                }
              />
            </div>
          )}
        </SettingRow>
      </ul>

      <section aria-label="Where it looks" className="space-y-2.5">
        <PartLabel>Where it looks</PartLabel>
        <ul className="overflow-hidden rounded-card border bg-card [&>li+li]:border-t [&>li+li]:border-divider">
          {lookSources.map((s) => (
            <li key={s} className="flex items-center gap-3 px-4 py-3 md:px-5">
              <div className="min-w-0 flex-1 space-y-1">
                <Label htmlFor={`src-${s}`} className="text-[15px] font-medium">
                  {SOURCE_LABEL[s]}
                </Label>
                <p className="text-xs text-muted-foreground">{SOURCE_HINT[s]}</p>
                <WhereTag
                  where={BOARD_SOURCES.includes(s) ? "computer" : "anywhere"}
                />
              </div>
              <Switch
                id={`src-${s}`}
                checked={d.sources[s]}
                onCheckedChange={(on) => setSource(s, on)}
              />
            </li>
          ))}
        </ul>
        {linkedinAsk && (
          <div
            role="alertdialog"
            aria-label="Turn on LinkedIn?"
            className="space-y-2 rounded-card bg-needs-soft p-3 text-sm"
          >
            <p className="flex gap-2">
              <ShieldAlert
                className="h-4 w-4 shrink-0 text-needs"
                aria-hidden
              />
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
              <Button
                size="sm"
                type="button"
                variant="ghost"
                onClick={() => setLinkedinAsk(false)}
              >
                Keep it off
              </Button>
            </div>
          </div>
        )}
        {!boards ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Indeed, ZipRecruiter and LinkedIn are an optional extra:{" "}
              <button
                type="button"
                aria-expanded={showExtra}
                onClick={() => setShowExtra((x) => !x)}
                className="font-medium text-foreground underline underline-offset-2"
              >
                Job boards in your browser
              </button>
              .
            </p>
            {/* Turned on here, the boards join Where it looks at once. */}
            {showExtra && <BrowserBoards />}
          </div>
        ) : (
          boardsOn.length > 0 && (
            <div className="space-y-2">
              <button
                type="button"
                className="text-sm font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground"
                aria-expanded={open === "limits"}
                onClick={() => setOpen(open === "limits" ? null : "limits")}
              >
                Daily limits for the boards
              </button>
              {open === "limits" && (
                <div
                  id="part-limits"
                  className="space-y-2 rounded-card border bg-card p-3"
                >
                  <p className="text-xs text-muted-foreground">
                    Postings opened per day in your browser, per site. The safe
                    ranges are kept for you.
                  </p>
                  {boardsOn.map((s) => (
                    <div
                      key={s}
                      className="flex items-center justify-between gap-3"
                    >
                      <Label htmlFor={`limit-${s}`}>{SOURCE_LABEL[s]}</Label>
                      <Input
                        id={`limit-${s}`}
                        type="number"
                        min={0}
                        className="w-24"
                        value={
                          d.limits?.[s]?.postings_per_day ??
                          (s === "linkedin" ? 20 : 40)
                        }
                        onChange={(e) =>
                          set({
                            limits: {
                              ...d.limits,
                              [s]: {
                                ...d.limits?.[s],
                                postings_per_day: Number(e.target.value) || 0,
                              },
                            },
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        )}
      </section>

      <div className="sticky bottom-0 z-10 -mx-4 space-y-1.5 border-t bg-background/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur md:static md:mx-0 md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <Button
            className="w-full sm:w-auto"
            size="lg"
            onClick={() => void submit()}
            disabled={!ready || busy}
            aria-describedby={!ready ? "bot-start-why" : undefined}
          >
            {busy ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <Play aria-hidden />
            )}
            {bot ? "Save" : "Start bot"}
          </Button>
          {!ready ? (
            <p id="bot-start-why" className="text-sm text-muted-foreground">
              Add a title, or pick a starting point above.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">{PROMISE}</p>
          )}
        </div>
      </div>
    </div>
  );
}
