import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { InstantSwitch } from "@/components/kit";
import { useProfile, useUpdateProfile } from "@/hooks/useProfile";
import { useUsesClaude } from "@/hooks/useUsesClaude";

/** "Look over Claude's résumé first" (spec 025): on by default. Off, Apply
 * with Claude goes straight from the résumé to the application. Saves at
 * once, and turns back if it can't (spec 061 FR-012). */
export function ReviewResumesCard() {
  const { data: profile } = useProfile();
  const update = useUpdateProfile();
  const usesClaude = useUsesClaude();
  if (!profile) return null;
  return (
    <Card>
      <CardContent className="flex items-start justify-between gap-3 py-4">
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor="review-resumes" className="text-sm font-medium">
            {usesClaude ? "Look over Claude's résumé first" : "Look over a written résumé first"}
          </Label>
          <p className="text-xs text-muted-foreground">
            {usesClaude
              ? "When Claude writes a résumé for an application, it waits for you to use it or ask for changes."
              : "When your AI writes a résumé for an application, it waits for you to use it or ask for changes."}
          </p>
        </div>
        <InstantSwitch
          id="review-resumes"
          checked={profile.review_resumes !== false}
          onSave={(on) => update.mutateAsync({ review_resumes: on })}
        />
      </CardContent>
    </Card>
  );
}
