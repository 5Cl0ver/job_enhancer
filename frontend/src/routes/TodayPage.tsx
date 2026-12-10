/**
 * Today (spec 061, US2): what needs you first. A greeting with one line of
 * what's new, then Needs you (one sentence, one button each), the jobs by
 * stage, Next to apply (newest saved, not applied), New for you from your bots, and My Jobs · recently moved. Getting
 * started is one strip at the top until it's done.
 */
import { Link } from "react-router-dom";
import { AddJobDialog } from "@/components/jobs/AddJobDialog";
import { Page } from "@/components/kit";
import { TopBarActions } from "@/components/layout/PhoneNav";
import { NeedsYou, useTodayNeeds } from "@/components/today/NeedsYou";
import { NewForYou } from "@/components/today/NewForYou";
import { NextToApply, RecentlyMoved, StageCounts, StartStrip } from "@/components/today/TodayParts";
import { Button } from "@/components/ui/button";
import { useToday } from "@/hooks/useBots";
import { useIsPhone } from "@/hooks/useIsPhone";
import { useProfile } from "@/hooks/useProfile";
import { FIND } from "@/lib/find";
import { greeting, greetingLine } from "@/lib/today";

export default function TodayPage() {
  const { data: profile } = useProfile();
  const { data: today } = useToday();
  const needs = useTodayNeeds();
  const phone = useIsPhone();
  const now = new Date();
  const first = profile?.name?.trim().split(/\s+/)[0];
  const date = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const newJobs = today?.counts?.new ?? 0;
  const line = needs.loading ? null : greetingLine(needs.count, newJobs);
  return (
    <Page
      eyebrow={date}
      title={`${greeting(now.getHours())}${first ? `, ${first}` : ""}.`}
      subtitle={line}
      action={
        phone ? undefined : (
          <>
            <AddJobDialog variant="outline" />
            {(today?.counts?.to_review ?? 0) > 0 && (
              <Button asChild>
                <Link to={`${FIND.results}?status=new`}>See new jobs</Link>
              </Button>
            )}
          </>
        )
      }
    >
      {phone && (
        <TopBarActions>
          <AddJobDialog compact />
        </TopBarActions>
      )}
      <StartStrip />
      <NeedsYou rows={needs.rows} pending={needs.pending} />
      <StageCounts />
      <NextToApply />
      <NewForYou />
      <RecentlyMoved />
    </Page>
  );
}
