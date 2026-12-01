/**
 * Me › Résumés, types & skills (spec 049 F): your résumé files and the pieces
 * a résumé is built from, your résumé types (bots and Claude use them to pick
 * titles and score fit) and the skills you have. The tailored résumé and
 * letter for one job is under More.
 */
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { MoreSection, PageSection } from "@/components/common/PageHeader";
import { ResumeTypes } from "@/components/scout/ResumeTypes";
import { ResumesCard } from "@/components/settings/ResumesCard";
import { ResumePiecesCard } from "@/components/settings/ResumePiecesCard";
import { ReviewResumesCard } from "@/components/settings/ReviewResumesCard";
import { SkillsCard } from "@/components/settings/SkillsCard";
import { MeShell } from "@/routes/MeSectionPage";

export default function ResumesPage() {
  return (
    <MeShell
      title="Résumés, types & skills"
      purpose="Your résumés, one résumé type per kind of job you go after, and the skills you have."
    >
      <PageSection id="resumes" title="Résumés">
        <ResumesCard />
        <ResumePiecesCard />
      </PageSection>
      <PageSection id="types" title="Résumé types">
        <ResumeTypes />
      </PageSection>
      <PageSection id="skills" title="Skills I have">
        <SkillsCard />
      </PageSection>
      <MoreSection id="more">
        <ReviewResumesCard />
        <Link
          to="/ai-apply"
          className="flex min-h-12 items-center justify-between gap-3 rounded-lg border bg-background px-4 text-sm font-medium hover:bg-accent"
        >
          <span>
            Tailored résumé and letter
            <span className="block text-xs font-normal text-muted-foreground">
              A résumé and letter written for one job
            </span>
          </span>
          <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
        </Link>
      </MoreSection>
    </MeShell>
  );
}
