/**
 * One bot run (/bots/runs/:runId), spec 046 E: Live (checklist, feed,
 * Pause/Stop, receipt), Results (swipe or Keep/Skip), Filtered out (every
 * drop with its reason and a one-tap rule change). The tab is in the address.
 */
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { FilteredOut } from "@/components/bots/FilteredOut";
import { LiveRun } from "@/components/bots/LiveRun";
import { OfferBanner } from "@/components/bots/OfferBanner";
import { Triage } from "@/components/bots/Triage";
import { Page } from "@/components/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useBotRun, useBots } from "@/hooks/useBots";
import { useTracks } from "@/hooks/useScout";
import { FIND } from "@/lib/find";
import type { BotRun } from "@/lib/bots";

const TABS = ["live", "results", "filtered"] as const;
type Tab = (typeof TABS)[number];

export default function BotRunPage() {
  const { runId } = useParams();
  const [params, setParams] = useSearchParams();
  const { data: run, isLoading, isError } = useBotRun(runId);
  const { data: bots } = useBots();
  const { data: tracks = [] } = useTracks();
  // What the bots list already knows about this run (its bot's last run):
  // the page opens on it at once instead of a long skeleton (spec 082).
  const known = bots?.find((b) => b.last_run?.id === runId) ?? null;
  const bot = bots?.find((b) => b.id === run?.bot_id) ?? known;
  const track = tracks.find((t) => t.id === bot?.resume_track_id) ?? null;
  const status = run?.status ?? known?.last_run?.status;
  // The same number as the bot card (spec 082 C): Best + Possible, else
  // "kept" for a run from before it was counted.
  const pick = (r?: { kept: number; for_you?: number | null } | null) =>
    r ? (r.for_you ?? r.kept) : undefined;
  const kept = pick(run) ?? pick(known?.last_run) ?? 0;
  const asked = params.get("tab") as Tab | null;
  const tab: Tab =
    asked && TABS.includes(asked)
      ? asked
      : status === "running"
        ? "live"
        : "results";
  const setTab = (t: string) =>
    setParams(
      (p) => {
        p.set("tab", t);
        return p;
      },
      { replace: true },
    );
  const filtered = run?.dropped.reduce((n, d) => n + d.count, 0) ?? 0;
  // Nothing known yet at all: the one skeleton.
  const waiting = isLoading && !known && !(asked && TABS.includes(asked));
  const runPart = (body: (r: BotRun) => React.ReactNode) =>
    run ? (
      body(run)
    ) : isLoading ? (
      <Skeleton className="h-64 w-full" />
    ) : (
      <Gone />
    );

  return (
    <Page
      width="read"
      className="gap-5 md:gap-6"
      // On a phone the top bar has the way back.
      eyebrow={
        <Link
          to={FIND.bots}
          className="inline-flex min-h-11 items-center gap-1 hover:text-foreground max-md:hidden"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> Bots
        </Link>
      }
      title={bot?.name ?? run?.name ?? "Bot run"}
    >
      {waiting ? (
        <Skeleton className="h-64 w-full" />
      ) : isError && !run ? (
        <Gone />
      ) : (
        <>
          {bot && <OfferBanner botId={bot.id} />}
          <Tabs value={tab} onValueChange={setTab} className="space-y-4">
            <TabsList className="w-full">
              <TabsTrigger value="live" className="flex-1">
                {status === "running" ? "Live" : "Run"}
              </TabsTrigger>
              <TabsTrigger value="results" className="flex-1">
                Results{kept ? ` (${kept})` : ""}
              </TabsTrigger>
              <TabsTrigger value="filtered" className="flex-1">
                Filtered out{filtered ? ` (${filtered})` : ""}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="live">
              {runPart((r) => (
                <LiveRun run={r} bot={bot} />
              ))}
            </TabsContent>
            <TabsContent value="results">
              {runId && (
                <Triage runId={runId} folderLabel={track?.name ?? "My Jobs"} />
              )}
            </TabsContent>
            <TabsContent value="filtered">
              {runPart((r) => (
                <FilteredOut run={r} bot={bot} track={track} />
              ))}
            </TabsContent>
          </Tabs>
        </>
      )}
    </Page>
  );
}

function Gone() {
  return (
    <p className="text-sm text-muted-foreground">Couldn't load this run.</p>
  );
}
