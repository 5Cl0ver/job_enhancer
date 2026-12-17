import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PageSection } from "@/components/common/PageHeader";
import { SaveScope } from "@/components/kit";
import { ApplicationProfileCard } from "@/components/settings/ApplicationProfileCard";
import { SavedAnswersCard } from "@/components/settings/SavedAnswersCard";
import { TaughtBoxesCard } from "@/components/autofill/TaughtBoxesCard";
import { MoreAnswersCard } from "@/components/autofill/MoreAnswersCard";
import { MeaningPairsCard } from "@/components/autofill/MeaningPairsCard";
import { ME_NAMES } from "@/lib/me";
import { MeShell } from "@/routes/MeSectionPage";

/**
 * Me › My answers (spec 018, 044, 060; short page in spec 061): what Job
 * Catcher answers with and what it learned while you applied — the
 * screening and sensitive answers, every answer it kept (everyday, per
 * company, essays), and the boxes you taught it. Edit or remove anything;
 * the next fill uses it. Job Catcher's "Edit in app" opens it filtered to one
 * answer (?q=). Profile and What I want are their own short pages now.
 */
export default function AutofillMemoryPage() {
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");

  return (
    <MeShell
      title={ME_NAMES.answers}
      help="autofill"
      purpose="What Job Catcher answers with, and what it learned while you applied. Change anything; your next application uses it."
    >
      <SaveScope>
        <PageSection id="screening" title="Screening and sensitive">
          {/* Old links to the long page's "more" part land here too. */}
          <div id="more" className="flex scroll-mt-16 flex-col gap-3 md:gap-6">
            <ApplicationProfileCard part="screening" />
            <MoreAnswersCard />
          </div>
        </PageSection>
      <PageSection id="answers" title="My answers">
        {/* Its own search box; Job Catcher's "Edit in app" fills it (?q=). */}
        <SavedAnswersCard query={q} onQueryChange={setQ} />
      </PageSection>
      <PageSection id="taught" title="Boxes Job Catcher learned">
        <TaughtBoxesCard />
      </PageSection>
      <PageSection id="same-question" title="Questions you answered once">
        <MeaningPairsCard />
      </PageSection>
      </SaveScope>
    </MeShell>
  );
}
