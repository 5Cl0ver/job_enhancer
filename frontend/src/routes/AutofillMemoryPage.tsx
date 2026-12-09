import { useEffect, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { Search } from "lucide-react";
import { ApplicationProfileCard } from "@/components/settings/ApplicationProfileCard";
import { LookingForCard } from "@/components/settings/LookingForCard";
import { SavedAnswersCard } from "@/components/settings/SavedAnswersCard";
import { TaughtBoxesCard } from "@/components/autofill/TaughtBoxesCard";
import { ResumeDetailsCard } from "@/components/autofill/ResumeDetailsCard";
import { LanguagesCard } from "@/components/autofill/LanguagesCard";
import { MoreAnswersCard } from "@/components/autofill/MoreAnswersCard";
import { Input } from "@/components/ui/input";
import { MeShell } from "@/routes/MeSectionPage";

// A long page (spec 044): jump straight to a part of it.
const PARTS = [
  { id: "profile", label: "Profile" },
  { id: "looking-for", label: "Looking for" },
  { id: "more", label: "Screening & sensitive" },
  { id: "resume", label: "Résumé" },
  { id: "answers", label: "My answers" },
  { id: "taught", label: "Boxes you taught" },
] as const;

/**
 * Autofill memory (spec 018): everything Job Catcher fills from and learns,
 * in one place — the profile, the answers it saved as you applied (everyday,
 * per company, essays), and the boxes you taught it. Edit or remove anything;
 * the extension picks changes up on its next fill. The side panel's
 * "Edit in app" opens this page filtered to one answer (?q=). A search box on
 * top finds a saved answer without scrolling (spec 044).
 */
export default function AutofillMemoryPage() {
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const { hash } = useLocation();
  const profileRef = useRef<HTMLDivElement>(null);
  const answersRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (hash === "#profile") profileRef.current?.scrollIntoView?.({ block: "start" });
    // "Change it everywhere" from a bot or résumé type (049 D).
    else if (hash === "#looking-for")
      document.getElementById("looking-for")?.scrollIntoView?.({ block: "start" });
  }, [hash]);
  const jump = (id: string) =>
    document.getElementById(id)?.scrollIntoView?.({ behavior: "smooth", block: "start" });

  return (
    <MeShell
      title="Profile & answers"
      help="autofill"
      purpose="Everything Job Catcher fills applications with, and what it learned while you applied. Change anything; your next application uses it."
    >
      <div className="space-y-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="text"
            inputMode="search"
            aria-label="Find a saved answer"
            placeholder="Find a saved answer"
            className="h-11 pl-9 md:h-10"
            enterKeyHint="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            // Enter (the phone's Search key) shows what matched.
            onKeyDown={(e) => {
              if (e.key === "Enter") answersRef.current?.scrollIntoView?.({ block: "start" });
            }}
          />
        </div>
        {q && (
          <p className="text-xs text-muted-foreground">
              Showing matching answers under{" "}
              <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={() => jump("answers")}>
                My answers
              </button>
              .
            </p>
          )}
        <nav aria-label="Parts of this page" className="-mx-1 flex gap-1 overflow-x-auto [scrollbar-width:none]">
          {PARTS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => jump(p.id)}
              className="h-9 shrink-0 rounded-full px-3 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground pointer-coarse:h-11"
            >
              {p.label}
            </button>
          ))}
        </nav>
      </div>
      {/* Getting started's "Check your profile" opens here (#profile). */}
      <div id="profile" ref={profileRef} className="scroll-mt-16">
        <ApplicationProfileCard />
      </div>
      <div id="looking-for" className="scroll-mt-16">
        <LookingForCard />
      </div>
      <div id="more" className="scroll-mt-16">
        <MoreAnswersCard />
      </div>
      <div id="resume" className="scroll-mt-16">
        <ResumeDetailsCard />
      </div>
      <LanguagesCard />
      <div id="answers" ref={answersRef} className="scroll-mt-16">
        <SavedAnswersCard query={q} onQueryChange={setQ} />
      </div>
      <div id="taught" className="scroll-mt-16">
        <TaughtBoxesCard />
      </div>
    </MeShell>
  );
}
