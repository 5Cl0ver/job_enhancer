import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Label } from "@/components/ui/label";
import { InstantSwitch } from "@/components/kit";
import { useSetSmartBoost, useSmartBoost } from "@/hooks/useSmartBoost";

/**
 * Smart boost (spec 049 US9), Me › Smart boost: small AI suggestions the
 * person taps to accept. Off until they turn it on, with plain words on what
 * is sent and to whom. Everything works the same with it off. The switch
 * saves at once and turns back if it can't (spec 061 FR-012).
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
      <CardContent className="flex flex-wrap items-start justify-between gap-3 py-4">
        <div className="min-w-0 flex-1 basis-60 space-y-0.5">
          <Label htmlFor="smart-boost" className="text-sm font-medium">
            Smart boost
          </Label>
          <p className="text-xs text-muted-foreground">
            Small AI suggestions you tap to accept, and a first cover letter draft. Your résumé and the job text
            are sent to NVIDIA to do this, without your name, email, phone or address. For Job Catcher's
            quick answers: Only the wording of questions is sent — the new question on the page
            and the questions you've answered before — never your answers, your profile or
            anything personal. Personal, legal, pay and health questions are never sent.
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
      </CardContent>
    </Card>
  );
}
