import { useState } from "react";
import { ListChecks } from "lucide-react";
import { useFillHistory } from "@/hooks/useJobCatcher";
import { localDay, serverDate } from "@/lib/dates";
import { fillLine, rateLine, systemName, totalsLine } from "@/lib/fillHistory";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const FIRST = 8;

/** "Dec 8, 3:42 PM" on the user's own clock. */
function when(value: string): string {
  const d = serverDate(value);
  if (!d) return "";
  return `${localDay(value)}, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

/**
 * Fill history (spec 060, US2): every time Job Catcher filled a page — the
 * date, the site and what happened to the boxes, newest first — with one
 * line of totals for the last 30 days. Counts only: a record never holds
 * what was typed. Plain and short, the same on a phone.
 */
export function FillHistoryCard() {
  const history = useFillHistory();
  const [all, setAll] = useState(false);
  // Only a whole answer counts: anything else is "couldn't load", never an empty list.
  const data = history.data && Array.isArray(history.data.records) && history.data.summary?.totals ? history.data : null;
  const records = data?.records ?? [];
  const totals = data?.summary.totals;
  const shown = all ? records : records.slice(0, FIRST);

  return (
    <Card data-testid="fill-history">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <ListChecks className="h-4 w-4 text-primary" aria-hidden /> Fill history
        </CardTitle>
        <CardDescription>
          What happened each time Job Catcher filled a page. Counts only, never what was typed.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {history.isLoading ? (
          <p className="text-muted-foreground">Loading…</p>
        ) : history.isError || !data ? (
          <p className="text-muted-foreground">Couldn't load your fill history. Try again in a moment.</p>
        ) : !records.length ? (
          <p className="text-muted-foreground" data-testid="fill-history-empty">
            No fills in the last 30 days. Fill an application with Job Catcher and it shows up here.
          </p>
        ) : (
          <>
            {totals && (
              <p data-testid="fill-history-totals">
                <span className="font-medium">{totalsLine(totals)}</span>
                {rateLine(totals) && <span className="block text-xs text-muted-foreground">{rateLine(totals)}</span>}
              </p>
            )}
            <ul className="divide-y" aria-label="Recent fills">
              {shown.map((r) => (
                <li key={r.id} className="flex flex-col gap-0.5 py-2" data-testid="fill-history-row">
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className="break-all font-medium">{r.host}</span>
                    <span className="text-xs text-muted-foreground">
                      {[systemName(r.system), when(r.created_at), `Job Catcher ${r.version}`].filter(Boolean).join(" · ")}
                    </span>
                  </p>
                  <p className="text-muted-foreground">{fillLine(r)}</p>
                </li>
              ))}
            </ul>
            {records.length > FIRST && (
              <Button
                variant="outline"
                size="sm"
                className="min-h-11 self-start md:min-h-0"
                aria-expanded={all}
                onClick={() => setAll((v) => !v)}
              >
                {all ? "Show fewer" : `Show all ${records.length}`}
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
