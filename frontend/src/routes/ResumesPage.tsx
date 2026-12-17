/**
 * Me › Résumés (spec 049 F; short pages in spec 061, US6): your Main résumé
 * and the others, what Job Catcher reads from each, and whether Claude's
 * résumé waits for you. The pieces a résumé is built from, your résumé types
 * and your skills are one level down (Pieces, types & skills), so each page
 * stays short. Old links to those parts (#pieces, #types, #skills) land there.
 */
import { Link, Navigate, useLocation } from "react-router-dom";
import { ChevronRight, FileText } from "lucide-react";
import { PageSection } from "@/components/common/PageHeader";
import { RowList, SaveScope } from "@/components/kit";
import { ResumeDetailsCard } from "@/components/autofill/ResumeDetailsCard";
import { WorkFollowUpsCard } from "@/components/autofill/WorkFollowUpsCard";
import { ResumeTypes } from "@/components/scout/ResumeTypes";
import { ResumesCard } from "@/components/settings/ResumesCard";
import { ResumePiecesCard } from "@/components/settings/ResumePiecesCard";
import { ReviewResumesCard } from "@/components/settings/ReviewResumesCard";
import { SkillsCard } from "@/components/settings/SkillsCard";
import { useSmartBoost } from "@/hooks/useSmartBoost";
import { useUsesClaude } from "@/hooks/useUsesClaude";
import { ME, ME_NAMES, movedResumePart } from "@/lib/me";
import { MeShell } from "@/routes/MeSectionPage";

const ROW =
  "flex min-h-14 w-full items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:px-5";

export default function ResumesPage() {
  const { hash } = useLocation();
  // Tailored résumé and letter is written by Smart boost: shown only with it on.
  const { data: boost } = useSmartBoost();
  const usesClaude = useUsesClaude();
  const moved = movedResumePart(hash);
  if (moved) return <Navigate to={moved} replace />;
  return (
    <MeShell title={ME_NAMES.resumes} purpose="Your Main résumé, your others, and what Job Catcher reads from them.">
      <SaveScope>
        <PageSection id="resumes" title="Main résumé and others">
          <ResumesCard />
          <RowList>
            <li>
              <Link to={ME.resumeSkills} className={ROW}>
                <FileText className="h-5 w-5 shrink-0 text-quiet" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-base">{ME_NAMES.resumeSkills}</span>
                  <span className="block text-sm text-quiet">What a résumé is built from, kinds of jobs, skills you have</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-quiet" aria-hidden />
              </Link>
            </li>
            {boost?.on && (
            <li>
              <Link to="/ai-apply" className={ROW}>
                <FileText className="h-5 w-5 shrink-0 text-quiet" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-base">Tailored résumé and letter</span>
                  <span className="block text-sm text-quiet">A résumé and letter written for one job</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-quiet" aria-hidden />
              </Link>
            </li>
            )}
          </RowList>
        </PageSection>
        <PageSection id="details" title="What Job Catcher reads">
          <ResumeDetailsCard />
          {/* Answers Job Catcher keeps per past job (085 C): only once it has kept one. */}
          <WorkFollowUpsCard />
        </PageSection>
        <PageSection id="review" title={usesClaude ? "Claude's résumés" : "Résumés your AI writes"}>
          <ReviewResumesCard />
        </PageSection>
      </SaveScope>
    </MeShell>
  );
}

/** Me › Résumés › Pieces, types & skills. */
export function ResumeSkillsPage() {
  return (
    <MeShell
      title={ME_NAMES.resumeSkills}
      up={ME.resumes}
      upLabel={ME_NAMES.resumes}
      purpose="The pieces your résumés are built from, one résumé type per kind of job, and the skills you have."
    >
      <PageSection id="pieces" title="Résumé pieces">
        <ResumePiecesCard />
      </PageSection>
      <PageSection id="types" title="Résumé types">
        <ResumeTypes />
      </PageSection>
      <PageSection id="skills" title="Skills I have">
        <SkillsCard />
      </PageSection>
    </MeShell>
  );
}
