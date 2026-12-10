/**
 * Today (spec 061): its own place in the menu, beside My Jobs. For now it
 * holds the Today that sat on top of My Jobs (getting started, what needs
 * you, new finds, follow-ups); PR B rebuilds it as Needs you · stage counts ·
 * new jobs · recently moved.
 */
import { Link } from "react-router-dom";
import { Briefcase } from "lucide-react";
import { AddJobDialog } from "@/components/jobs/AddJobDialog";
import { Page, Row, RowList, Section } from "@/components/kit";
import { TopBarActions } from "@/components/layout/PhoneNav";
import { TodayCard } from "@/components/today/TodayCard";
import { useProfile } from "@/hooks/useProfile";
import { useIsPhone } from "@/hooks/useIsPhone";

function greeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export default function TodayPage() {
  const { data: profile } = useProfile();
  const phone = useIsPhone();
  const now = new Date();
  const first = profile?.name?.trim().split(/\s+/)[0];
  const date = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  return (
    <Page
      eyebrow={date}
      title={`${greeting(now.getHours())}${first ? `, ${first}` : ""}.`}
      action={phone ? undefined : <AddJobDialog />}
    >
      {phone && (
        <TopBarActions>
          <AddJobDialog compact />
        </TopBarActions>
      )}
      <TodayCard
        whenEmpty={
          <p className="rounded-card border bg-card px-6 py-5 text-base text-muted-foreground">
            Nothing needs you right now.
          </p>
        }
      />
      <Section label="My Jobs" action={<Link to="/jobs">All my jobs</Link>}>
        <RowList>
          <Row
            to="/jobs"
            icon={<Briefcase aria-hidden />}
            title="Every job you saved"
            detail="Your list and board, by stage and folder."
          />
        </RowList>
      </Section>
    </Page>
  );
}
