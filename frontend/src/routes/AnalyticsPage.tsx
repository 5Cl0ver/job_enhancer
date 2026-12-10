import { Bookmark, Send, MessagesSquare, BarChart2, Loader2 } from "lucide-react";
import { StatCard } from "@/components/analytics/StatCard";
import { ActivityChart } from "@/components/analytics/ActivityChart";
import { Page, Section } from "@/components/kit";
import { useAnalyticsSummary } from "@/hooks/useAnalytics";
import { InfoBubble } from "@/components/common/InfoBubble";

export default function AnalyticsPage() {
  const { data, isLoading, isError } = useAnalyticsSummary();

  return (
    <Page
      barTitle
      title={
        <span className="inline-flex items-center gap-1">
          Analytics <InfoBubble topic="analytics" />
        </span>
      }
      subtitle="Your job search at a glance."
    >
      {isLoading ? (
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : isError || !data ? (
        <p role="alert" className="rounded-card bg-problem-soft p-5 text-center text-sm text-problem">
          Failed to load analytics. Please refresh the page.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Jobs saved" value={data.total_saved} icon={Bookmark} />
            <StatCard label="Applications sent" value={data.total_applied} icon={Send} />
            <StatCard
              label="Application rate"
              value={data.application_rate}
              suffix="%"
              icon={BarChart2}
              trend={data.application_rate >= 20 ? "up" : data.application_rate > 0 ? "neutral" : "down"}
            />
            <StatCard label="Interviews" value={data.total_interviews} icon={MessagesSquare} />
          </div>

          <Section label="Applications per week, last 8 weeks">
            <div className="rounded-card border bg-card p-4 md:p-6">
              <ActivityChart data={data.weekly_activity} />
            </div>
          </Section>
        </>
      )}
    </Page>
  );
}
