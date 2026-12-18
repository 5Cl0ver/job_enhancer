import { Navigate } from "react-router-dom";
import { Bug, ChevronRight, Loader2 } from "lucide-react";
import { useProfile } from "@/hooks/useProfile";
import { Page, Row, RowList, Section } from "@/components/kit";
import { HealthPanel } from "@/components/admin/HealthPanel";
import { StatsOverview } from "@/components/admin/StatsOverview";
import { UserTable } from "@/components/admin/UserTable";
import { AllowancesCard } from "@/components/admin/AllowancesCard";
import { FillRulesCard } from "@/components/admin/FillRulesCard";
import { FillScoreCard } from "@/components/admin/FillScoreCard";
import { ProfileMatcherCard } from "@/components/admin/ProfileMatcherCard";
import { EssayDraftsCard } from "@/components/admin/EssayDraftsCard";
import { AnswerOnceCard } from "@/components/admin/AnswerOnceCard";
import { FillMapsCard } from "@/components/admin/FillMapsCard";
import { WorkExperienceCard } from "@/components/admin/WorkExperienceCard";
import { ReviewSourcesCard } from "@/components/admin/ReviewSourcesCard";
import { TestPagesCard } from "@/components/admin/TestPagesCard";
import { SignupTrendChart } from "@/components/admin/SignupTrendChart";
import { useAdminStats } from "@/hooks/useAdmin";
import { useAttention } from "@/hooks/useAttention";

export default function AdminPage() {
  const { data: profile, isLoading } = useProfile();

  if (isLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // Role guard
  if (!profile || profile.role !== "admin") {
    return <Navigate to="/" replace />;
  }

  return <AdminDashboard />;
}

/** The way into Bugs & ideas (spec 032), with how many new bugs wait. */
function BugsEntry() {
  const { data } = useAttention();
  const fresh = data?.bugs_new ?? 0;
  return (
    <RowList>
      <Row
        to="/admin/bugs"
        icon={<Bug />}
        title="Bugs & ideas"
        detail={fresh ? `${fresh} new ${fresh === 1 ? "bug" : "bugs"}` : "Nothing new. Every bug and idea, in one place."}
        trailing={<ChevronRight className="h-5 w-5 text-quiet" aria-hidden />}
      />
    </RowList>
  );
}

function AdminDashboard() {
  const { data: stats, isLoading } = useAdminStats();

  return (
    <Page barTitle title="Admin" subtitle="Platform health and user overview.">
      <BugsEntry />

      {isLoading || !stats ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          <StatsOverview
            totalUsers={stats.total_users}
            active7d={stats.active_7d}
            active30d={stats.active_30d}
            new7d={stats.new_7d}
          />

          <Section label="Daily sign-ups, last 30 days">
            <div className="rounded-card border bg-card p-4 md:p-6">
              <SignupTrendChart data={stats.signups_by_day} />
            </div>
          </Section>

          <HealthPanel />
          <UserTable />
          <AllowancesCard />
          <FillRulesCard />
          <FillScoreCard />
          <ProfileMatcherCard />
          <EssayDraftsCard />
          <AnswerOnceCard />
          <FillMapsCard />
          <WorkExperienceCard />
          <ReviewSourcesCard />
          <TestPagesCard />
        </>
      )}
    </Page>
  );
}
