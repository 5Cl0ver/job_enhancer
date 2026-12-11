import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Label } from "@/components/ui/label";
import { InstantSwitch } from "@/components/kit";
import { type SmartBoost, useSetSmartBoost, useSmartBoost } from "@/hooks/useSmartBoost";
import { useUsage } from "@/hooks/useUsage";

/**
 * Smart boost (spec 049 US9), Me › Smart boost: what it does first, then
 * its daily limits (spec 069 B: shown before they're hit), then plain words
 * on what is sent and to whom. Off until they turn it on; everything works
 * the same with it off. The switch saves at once and turns back if it can't
 * (spec 061 FR-012).
 */
export function SmartBoostCard() {
  const { data, isError, refetch, isFetching } = useSmartBoost();
  const set = useSetSmartBoost();
  if (!data) {
    return (
      <Card>
        <CardContent className="flex items-center justify-between gap-3 py-4">
          {isError ? (
            <>
              <p role="alert" className="text-sm text-muted-foreground">
                Couldn&apos;t load Smart boost.
              </p>
              <Button size="sm" variant="outline" className="h-11 md:h-8" disabled={isFetching} onClick={() => refetch()}>
                Try again
              </Button>
            </>
          ) : (
            <div className="w-full space-y-2" aria-busy="true" aria-label="Loading Smart boost">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3 w-full" />
            </div>
          )}
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-60 space-y-0.5">
            <Label htmlFor="smart-boost" className="text-sm font-medium">
              Smart boost
            </Label>
            <p className="text-sm text-muted-foreground">
              Optional AI help from the app itself, no account needed: a first cover letter draft, a résumé and
              letter written for one job, title ideas, and small suggestions you tap to accept. Everything works
              without it.
            </p>
            {!data.available && (
              <p className="text-xs text-muted-foreground">Not set up on this server yet.</p>
            )}
          </div>
          <InstantSwitch
            id="smart-boost"
            checked={data.on}
            disabled={!data.available && !data.on}
            onSave={(on) => set.mutateAsync(on)}
          />
        </div>
        <BoostLimits data={data} />
        <p className="text-xs text-muted-foreground">
          Your résumé and the job text are sent to NVIDIA to do this, without your name, email, phone or
          address. For Job Catcher's quick answers: Only the wording of questions is sent — the new question
          on the page and the questions you've answered before — never your answers, your profile or anything
          personal. Personal, legal, pay and health questions are never sent.
        </p>
      </CardContent>
    </Card>
  );
}

/** Each helper's words in "N of M … left today" (spec 069 B). */
const HELPERS: { key: keyof SmartBoost["caps_left"]; what: string }[] = [
  { key: "letter", what: "AI letter drafts" },
  { key: "titles", what: "title ideas" },
  { key: "answer", what: "answer drafts" },
  { key: "suggest", what: "answer suggestions" },
  { key: "reword", what: "rewords" },
  { key: "look", what: "second looks" },
];

/**
 * The daily limits, shown before they're hit (spec 069 B): with Smart boost
 * on, what's left of each today; off, what a day holds. The tailored résumé
 * and letter page counts apart (its own "N of 10 left today").
 */
function BoostLimits({ data }: { data: SmartBoost }) {
  const { data: usage } = useUsage();
  if (data.exempt) {
    return <p className="text-xs text-muted-foreground">You're the owner: no daily limits for you.</p>;
  }
  const caps = data.caps;
  if (!caps) return null;
  const tailored = usage?.kinds.ai_document;
  const rows = HELPERS.map(({ key, what }) =>
    data.on ? `${data.caps_left[key] ?? caps[key]} of ${caps[key]} ${what}` : `${caps[key]} ${what}`,
  );
  if (tailored?.on) {
    rows.splice(
      1,
      0,
      data.on
        ? `${tailored.left} of ${tailored.limit} tailored résumés and letters`
        : `${tailored.limit} tailored résumés and letters`,
    );
  }
  return (
    <div className="rounded-lg border border-divider px-3 py-2">
      <p className="text-xs font-medium">{data.on ? "Left today" : "A day, once it's on"}</p>
      <ul className="mt-1 grid gap-x-4 gap-y-0.5 text-xs text-muted-foreground sm:grid-cols-2" aria-label="Daily limits">
        {rows.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted-foreground">
        They come back at midnight (Pacific). When one runs out, you get the plain version instead: a letter to
        fill in, or no suggestion.
      </p>
    </div>
  );
}
