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

const TABS = ["live", "results", "filtered"] as const;
type Tab = (typeof TABS)[number];

export default function BotRunPage() {
  const { runId } = useParams();
  const [params, setParams] = useSearchParams();
  const { data: run, isLoading, isError } = useBotRun(runId);
  const { data: bots } = useBots();
  const { data: tracks = [] } = useTracks();
  const bot = bots?.find((b) => b.id === run?.bot_id) ?? null;
  const track = tracks.find((t) => t.id === bot?.resume_track_id) ?? null;
  const asked = params.get("tab") as Tab | null;
  const tab: Tab = asked && TABS.includes(asked) ? asked : run?.status === "running" ? "live" : "results";
  const setTab = (t: string) =>
    setParams(
      (p) => {
        p.set("tab", t);
        return p;
      },
      { replace: true },
    );
  const filtered = run?.dropped.reduce((n, d) => n + d.count, 0) ?? 0;

  return (
    <Page
      width="read"
      className="gap-5 md:gap-6"
      // On a phone the top bar has the way back.
      eyebrow={
        <Link to="/find" className="inline-flex min-h-11 items-center gap-1 hover:text-foreground max-md:hidden">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Find
        </Link>
      }
      title={isLoading ? "Bot run" : (bot?.name ?? run?.name ?? "Bot run")}
    >
      {isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : isError || !run ? (
        <p className="text-sm text-muted-foreground">Couldn't load this run.</p>
      ) : (
        <>
          {bot && <OfferBanner botId={bot.id} />}
          <Tabs value={tab} onValueChange={setTab} className="space-y-4">
            <TabsList className="w-full">
              <TabsTrigger value="live" className="flex-1">
                {run.status === "running" ? "Live" : "Run"}
              </TabsTrigger>
              <TabsTrigger value="results" className="flex-1">
                Results{run.kept ? ` (${run.kept})` : ""}
              </TabsTrigger>
              <TabsTrigger value="filtered" className="flex-1">
                Filtered out{filtered ? ` (${filtered})` : ""}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="live">
              <LiveRun run={run} bot={bot} />
            </TabsContent>
            <TabsContent value="results">
              <Triage runId={run.id} folderLabel={track?.name ?? "My Jobs"} />
            </TabsContent>
            <TabsContent value="filtered">
              <FilteredOut run={run} bot={bot} track={track} />
            </TabsContent>
          </Tabs>
        </>
      )}
    </Page>
  );
}
