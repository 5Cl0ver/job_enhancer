/**
 * Me's pages (spec 049 F; spec 061, US6): each a short page — title, one
 * line, at most three sections. Old addresses land on the right page
 * (lib/me `newMePath`, `movedProfilePart`). Typed fields on a page save with
 * the page's one Save bar (SaveScope); switches and choices save at once.
 * My answers, Résumés and Job Catcher are their own route files; the small
 * ones live here.
 */
import { useEffect } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { MoreSection, PageHeader, PageSection } from "@/components/common/PageHeader";
import { SaveScope } from "@/components/kit";
import { AppearanceCard } from "@/components/settings/AppearanceCard";
import { ApplicationProfileCard } from "@/components/settings/ApplicationProfileCard";
import { LanguagesCard } from "@/components/autofill/LanguagesCard";
import { LookingForCard } from "@/components/settings/LookingForCard";
import { CoverLettersCard } from "@/components/settings/CoverLettersCard";
import { LetterPiecesCard } from "@/components/settings/LetterPiecesCard";
import { LetterStartCard } from "@/components/settings/LetterStartCard";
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
import { ME, ME_NAMES, movedProfilePart } from "@/lib/me";
import type { HelpKey } from "@/lib/help";

/** The part a `#part` in the address points at scrolls into view and
 * flashes once, so the eye finds it ("Find a setting" lands here). */
function useFoundPart() {
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const el = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (!el) return;
    el.scrollIntoView?.({ block: "start" });
    el.animate?.(
      [
        { boxShadow: "0 0 0 0 color-mix(in oklab, var(--ring) 70%, transparent)" },
        { boxShadow: "0 0 0 14px transparent" },
      ],
      { duration: 900, iterations: 2, easing: "ease-out" },
    );
  }, [hash]);
}

/** A page of Me: the way back up on a computer (a phone has its top bar's
 * Back), the title and one line, and its sections. */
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
  useFoundPart();
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 md:gap-8">
      <div className="flex flex-col gap-2">
        <Link
          to={up}
          className="inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium text-quiet hover:text-foreground max-md:hidden"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> {upLabel}
        </Link>
        <PageHeader title={title} purpose={purpose} help={help} />
      </div>
      {children}
    </div>
  );
}

/** Profile: who you are and how to reach you (051 US3). */
export function MeProfilePage() {
  const { search, hash } = useLocation();
  // An old link to a part of the long page that moved (#answers, ?q=…).
  const moved = movedProfilePart(search, hash);
  if (moved) return <Navigate to={moved} replace />;
  return (
    <MeShell title={ME_NAMES.profile} help="autofill" purpose="Your name, how to reach you, and your links. Job Catcher fills these on every application.">
      <SaveScope>
        {/* Getting started's "Check your profile" opens #profile. */}
        <PageSection id="contact" title="Contact and links">
          <div id="profile" className="scroll-mt-16">
            <ApplicationProfileCard part="contact" />
          </div>
        </PageSection>
        <PageSection id="languages" title="Languages">
          <LanguagesCard />
        </PageSection>
      </SaveScope>
    </MeShell>
  );
}

/** What I want: place, pay, remote, what to skip (051 US3). */
export function MeWantsPage() {
  return (
    <MeShell title={ME_NAMES.wants} purpose="Where, for how much, and what to skip. Every bot and search uses these.">
      <SaveScope>
        <PageSection id="looking-for" title="Looking for">
          <LookingForCard />
        </PageSection>
        <PageSection id="applications" title="For applications">
          <ApplicationProfileCard part="pay" />
        </PageSection>
      </SaveScope>
    </MeShell>
  );
}

export function MeLettersPage() {
  const [params] = useSearchParams();
  return (
    <MeShell title={ME_NAMES.letters} purpose="Upload your own, write a draft, or build one from your stories.">
      <PageSection id="letters" title="Add a letter">
        <LetterStartCard startJob={params.get("draft")} />
      </PageSection>
      <PageSection id="mine" title="My letters">
        <CoverLettersCard />
      </PageSection>
      <PageSection id="stories" title="Hooks, stories and closes">
        <LetterPiecesCard />
      </PageSection>
    </MeShell>
  );
}

/** Smart boost (the page that was "My AI"): what Smart boost does and its
 * daily limits first; connecting your own Claude or another AI is folded
 * into its own section below (spec 069 B: most people never need it). A
 * link to `#connect` opens it. */
export function MeBoostPage() {
  return (
    <MeShell title={ME_NAMES.boost} help="settingsClaude" purpose="Optional AI help. Everything works without it.">
      <PageSection id="boost" title="Smart boost">
        <SmartBoostCard />
      </PageSection>
      <MoreSection id="connect" title="Connect Claude or another AI">
        <ConnectClaudeCard />
        <TalkToYourAICard />
        <ClaudeProjectCard />
        <SitesToSkipLink />
      </MoreSection>
    </MeShell>
  );
}

export function MeEmailPage() {
  return (
    <MeShell title={ME_NAMES.email} help="settingsEmail" purpose="Let the app read employer emails and move your jobs along.">
      <EmailConnectCard />
    </MeShell>
  );
}

export function MeAccountPage() {
  const email = useAccountEmail();
  return (
    <MeShell title={ME_NAMES.account} purpose="How the app looks, follow-ups and your data.">
      <PageSection id="appearance" title="Look and follow-ups">
        <AppearanceCard />
        <div id="follow-up" className="scroll-mt-16">
          <FollowUpDaysCard />
        </div>
      </PageSection>
      <PageSection id="data" title="Your data">
        <div id="export" className="scroll-mt-16">
          <DataExportCard />
        </div>
        <div id="report" className="scroll-mt-16">
          <ReportProblemCard />
        </div>
        <GettingStartedCard />
      </PageSection>
      {/* Last, apart, and it names what goes (051 FR-013). */}
      <PageSection id="delete" title="Delete">
        <DeleteAccountCard email={email} />
      </PageSection>
    </MeShell>
  );
}
