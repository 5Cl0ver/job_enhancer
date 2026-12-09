import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Download, RefreshCw, X } from "lucide-react";
import { useJobCatcherHere, useJobCatcherInstalls, useJobCatcherRelease } from "@/hooks/useJobCatcher";
import { useIsPhone } from "@/hooks/useIsPhone";
import { Button } from "@/components/ui/button";
import { downloadUrlFor, isOlder, outdatedJobCatcher } from "@/lib/jobCatcher";

const HIDE_KEY = "je_jc_update_hidden";
const DAY_MS = 24 * 3600 * 1000;

/** Hidden for a day for this release (a newer release shows again). */
function hiddenFor(latest: string): boolean {
  try {
    const held = JSON.parse(localStorage.getItem(HIDE_KEY) || "null") as { latest?: string; until?: number } | null;
    return !!held && held.latest === latest && (held.until || 0) > Date.now();
  } catch {
    return false;
  }
}

function hideForADay(latest: string) {
  try {
    localStorage.setItem(HIDE_KEY, JSON.stringify({ latest, until: Date.now() + DAY_MS }));
  } catch {
    /* storage blocked: hidden for this visit only */
  }
}

/**
 * Never out of date (spec 034): on every app page, when the user's Job
 * Catcher (any computer seen in the last 30 days, and the one in this very
 * browser, asked directly: spec 040) is older than the newest release. A zip install can't be updated by Chrome itself;
 * a Chrome Web Store copy can, so for one the banner only says so (spec 057).
 * "Download <version>" gets that version's zip (spec 052, on a computer), a
 * real button with the 3 short steps under it (spec 060);
 * "How to update" goes to the steps on the Job Catcher page; "Hide for a day"
 * hides it for this release.
 */
export function UpdateBanner() {
  const { data: installs } = useJobCatcherInstalls();
  const { data: release } = useJobCatcherRelease();
  const { data: here } = useJobCatcherHere();
  const { pathname } = useLocation();
  const phone = useIsPhone();
  const [hidden, setHidden] = useState(false);
  const behind = outdatedJobCatcher(installs, release?.version, Date.now(), here);
  if (!behind || hidden || hiddenFor(behind.latest) || pathname.startsWith("/me/job-catcher")) return null;
  const where = behind.where ? `on ${behind.where}` : "on your computer";
  const hide = () => {
    hideForADay(behind.latest);
    setHidden(true);
  };
  // This browser's copy is from the Chrome Web Store (spec 057): Chrome
  // updates it by itself, so no zip steps. (The one that's behind is this
  // browser's whenever this browser's is behind: it's the newest seen.)
  if (here?.store && isOlder(here.version, behind.latest)) {
    return (
      <div
        role="status"
        data-testid="jc-update-banner"
        className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/40 px-4 py-2 text-sm"
      >
        <RefreshCw className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="font-semibold">Job Catcher {behind.latest} is out.</span> Updates come automatically from the
          Chrome Web Store: Chrome gets it within a few hours. Nothing to do.
        </span>
        <button
          type="button"
          onClick={hide}
          className="flex min-h-11 items-center gap-1 text-muted-foreground hover:text-foreground md:min-h-0"
        >
          <X className="h-3.5 w-3.5" aria-hidden /> Hide for a day
        </button>
      </div>
    );
  }
  return (
    <div
      role="status"
      data-testid="jc-update-banner"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm"
    >
      <Download className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="font-semibold">
          Job Catcher {where} is out of date ({behind.version} → {behind.latest}).
        </span>{" "}
        Update it so the latest fixes work.
      </span>
      <span className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1">
        {!phone && (
          <Button asChild size="sm" className="min-h-11 gap-1.5 md:min-h-8">
            <a href={release?.download_url || downloadUrlFor(behind.latest)}>
              <Download className="h-3.5 w-3.5" aria-hidden /> Download {behind.latest}
            </a>
          </Button>
        )}
        <Link
          to="/me/job-catcher#update-ready"
          className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-2 md:min-h-0"
        >
          How to update
        </Link>
        <button
          type="button"
          onClick={hide}
          className="flex min-h-11 items-center gap-1 text-muted-foreground hover:text-foreground md:min-h-0"
        >
          <X className="h-3.5 w-3.5" aria-hidden /> Hide for a day
        </button>
      </span>
      {/* The whole update, right here (spec 060): no hunting for the steps. */}
      <ol className="flex w-full list-decimal flex-col gap-x-6 gap-y-0.5 pl-9 text-xs text-muted-foreground md:flex-row md:flex-wrap">
        <li>{phone ? `On your computer, download ${behind.latest}.` : `Download ${behind.latest}.`}</li>
        <li>Unzip it over your Job Catcher folder (replace files).</li>
        <li>Open chrome://extensions and press Reload on Job Catcher.</li>
      </ol>
    </div>
  );
}
