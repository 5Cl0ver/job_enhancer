import { useState } from "react";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { useJobCatcherHere } from "@/hooks/useJobCatcher";
import { askSwitch } from "@/lib/jobCatcher";

/**
 * Job Catcher on another account (069 C), on every app page: the tester's
 * Job Catcher was signed in to an older account, and the app still said
 * "Connected" — Fill would have used that account's résumé and jobs. The
 * Job Catcher in this browser says whether it's on this app's account; when
 * it isn't, one tap switches it (it signs out and starts the usual Connect,
 * which opens a Connect tab here to press).
 */
export function JobCatcherAccountBanner() {
  const { data: here } = useJobCatcherHere();
  const [state, setState] = useState<"idle" | "busy" | "started" | "failed">("idle");
  if (here?.account !== "other" && state !== "started") return null;
  const switchIt = async () => {
    setState("busy");
    setState((await askSwitch()) ? "started" : "failed");
  };
  return (
    <div
      role="alert"
      data-testid="jc-account-banner"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-needs/30 bg-needs-soft px-4 py-3 text-sm"
    >
      <TriangleAlert className="h-4 w-4 shrink-0 text-needs" aria-hidden />
      {state === "started" ? (
        <span className="min-w-0 flex-1">
          <span className="font-semibold">Switching Job Catcher.</span> Press Connect in the tab that just opened to
          finish.
        </span>
      ) : (
        <>
          <span className="min-w-0 flex-1">
            <span className="font-semibold">Job Catcher is signed in as another account.</span> Switch it to this one,
            so it fills with this account&apos;s résumé and jobs.
            {state === "failed" && <span className="text-problem"> Couldn&apos;t start switching. Try again.</span>}
          </span>
          <button
            type="button"
            onClick={switchIt}
            disabled={state === "busy"}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md border bg-background px-3 font-medium hover:bg-accent disabled:opacity-60 md:min-h-9"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {state === "busy" ? "Switching…" : "Switch"}
          </button>
        </>
      )}
    </div>
  );
}
