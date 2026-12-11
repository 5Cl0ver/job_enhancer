import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CoverLetterRow, letterFileName, noLetterYet } from "@/components/jobs/JobCoverLetterPicker";
import { useCoverLetters } from "@/hooks/useCoverLetters";
import { useUsesClaude } from "@/hooks/useUsesClaude";

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/**
 * Settings › Cover letters (spec 039), next to the résumés: every letter
 * Claude wrote, newest first, each the same row as on the job's page (View,
 * Download, Edit text). Which one a job uses is picked on the job's page.
 */
export function CoverLettersCard() {
  const { data, isError } = useCoverLetters();
  const usesClaude = useUsesClaude();
  const letters = data ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Cover letters</CardTitle>
        <CardDescription>
          {usesClaude
            ? "Claude writes one when an application asks for it. Pick which one a job uses on the job's page."
            : "Every letter you wrote, uploaded or had written. Pick which one a job uses on the job's page."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {/* Nothing until the list is in: never a flash of "None yet". */}
        {data === undefined && !isError ? null : letters.length ? (
          <ul className="divide-y" aria-label="Cover letters">
            {letters.map((l) => (
              <li key={l.id} className="py-2">
                <CoverLetterRow
                  id={l.id}
                  filename={l.file_name || letterFileName(l.company)}
                  sub={[l.job_title, day(l.created_at)].filter(Boolean).join(" · ")}
                  uploaded={!!l.file_name}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {isError ? "Couldn't load your cover letters. Try again later." : noLetterYet(usesClaude)}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
