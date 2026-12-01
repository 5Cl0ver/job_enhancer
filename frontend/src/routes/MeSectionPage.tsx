/**
 * Me's parts (spec 049 F, US5): each a short page — title, one line, at most
 * three sections. Old Settings anchors land on the right part (lib/me
 * `newMePath`). Profile & answers, Résumés and Job Catcher are their own
 * route files; the small ones live here.
 */
import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowLeft, LogOut } from "lucide-react";
import { MoreSection, PageHeader, PageSection } from "@/components/common/PageHeader";
import { AppearanceCard } from "@/components/settings/AppearanceCard";
import { CoverLettersCard } from "@/components/settings/CoverLettersCard";
import { LetterPiecesCard } from "@/components/settings/LetterPiecesCard";
import { EmailConnectCard } from "@/components/settings/EmailConnectCard";
import { TalkToYourAICard } from "@/components/settings/TalkToYourAICard";
import { SmartBoostCard } from "@/components/settings/SmartBoostCard";
import {
  ClaudeProjectCard,
  ConnectClaudeCard,
  SitesToSkipLink,
} from "@/components/settings/ClaudeCards";
import {
  DataExportCard,
  DeleteAccountCard,
  FollowUpDaysCard,
  GettingStartedCard,
  ReportProblemCard,
  useAccountEmail,
} from "@/components/settings/AccountCards";
import { Button } from "@/components/ui/button";
import { signOut } from "@/components/layout/nav";
import { ME } from "@/lib/me";
import type { HelpKey } from "@/lib/help";

/** A part of Me: the way back to Me on a computer (a phone has its top bar's
 * Back), the header, and its sections. A `#part` in the address scrolls to it. */
export function MeShell({
  title,
  purpose,
  help,
  up = ME.home,
  upLabel = "Me",
  children,
}: {
  title: string;
  purpose: React.ReactNode;
  help?: HelpKey;
  up?: string;
  upLabel?: string;
  children: React.ReactNode;
}) {
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: "start" });
  }, [hash]);
  return (
    <div className="container mx-auto flex max-w-2xl flex-col gap-5 md:px-4 md:py-6">
      <Link
        to={up}
        className="inline-flex min-h-11 items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground max-md:hidden"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> {upLabel}
      </Link>
      <PageHeader title={title} purpose={purpose} help={help} />
      {children}
    </div>
  );
}

export function MeLettersPage() {
  return (
    <MeShell title="Cover letters & stories" purpose="Your letters, and the hooks, stories and closes a letter is built from.">
      <PageSection id="letters" title="Cover letters">
        <CoverLettersCard />
      </PageSection>
      <PageSection id="stories" title="Hooks, stories & closes">
        <LetterPiecesCard />
      </PageSection>
    </MeShell>
  );
}

export function MeAiPage() {
  return (
    <MeShell title="My AI" help="settingsClaude" purpose="Connect your own Claude (or another AI). The app works without one.">
      <PageSection id="smart-boost" title="Smart boost">
        <SmartBoostCard />
      </PageSection>
      <PageSection id="connect" title="Connect">
        <ConnectClaudeCard />
        <TalkToYourAICard />
      </PageSection>
      <MoreSection id="more">
        <ClaudeProjectCard />
        <SitesToSkipLink />
      </MoreSection>
    </MeShell>
  );
}

export function MeEmailPage() {
  return (
    <MeShell title="Email connection" help="settingsEmail" purpose="Let the app read employer emails and move your jobs along.">
      <EmailConnectCard />
    </MeShell>
  );
}

export function MeAccountPage() {
  const email = useAccountEmail();
  return (
    <MeShell title="Account" purpose="How the app looks, follow-ups, your data.">
      <PageSection id="appearance" title="Look">
        <AppearanceCard />
      </PageSection>
      <PageSection id="follow-up" title="Follow-ups">
        <FollowUpDaysCard />
      </PageSection>
      <PageSection id="data" title="Your data">
        <div id="export" className="scroll-mt-16">
          <DataExportCard />
        </div>
        <div id="report" className="scroll-mt-16">
          <ReportProblemCard />
        </div>
      </PageSection>
      <MoreSection id="delete">
        <GettingStartedCard />
        <DeleteAccountCard email={email} />
        <Button variant="ghost" className="gap-2" onClick={signOut}>
          <LogOut className="h-4 w-4" aria-hidden /> Sign out
        </Button>
      </MoreSection>
    </MeShell>
  );
}
