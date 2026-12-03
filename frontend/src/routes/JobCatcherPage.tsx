import { Check, Download, Puzzle } from "lucide-react";
import { useIsPhone } from "@/hooks/useIsPhone";
import {
  useDisconnectJobCatcher,
  useJobCatcherConnections,
  useJobCatcherHere,
  useJobCatcherInstalls,
  useJobCatcherRelease,
  type JobCatcherConnection,
} from "@/hooks/useJobCatcher";
import { RECENT_MS, downloadUrlFor, isOlder, olderCopy, outdatedJobCatcher, type HereJobCatcher } from "@/lib/jobCatcher";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AddressArt,
  ConnectArt,
  DevModeArt,
  LoadUnpackedArt,
  PinArt,
  UnzipArt,
} from "@/components/jobcatcher/InstallArt";
import { CopyButton, ShareJobCatcherCard } from "@/components/jobcatcher/ShareCard";
import { InfoBubble } from "@/components/common/InfoBubble";

const STEPS = [
  { art: UnzipArt, text: "Unzip the download somewhere you'll keep it, for example Documents. It makes a job-catcher folder." },
  { art: AddressArt, text: "In Chrome, go to chrome://extensions.", copy: "chrome://extensions" },
  { art: DevModeArt, text: "Turn on Developer mode (top right)." },
  { art: LoadUnpackedArt, text: "Press Load unpacked and choose the job-catcher folder." },
  { art: PinArt, text: "Pin it: press the puzzle piece, then the pin next to Job Catcher." },
  { art: ConnectArt, text: "Click Job Catcher, then Connect to Job Enhancer. Approve it here, and you're done." },
];

/**
 * Get Job Catcher (spec 019): download, a picture-led install guide, the
 * version, an update note, and the computers it's connected on. On a phone it
 * says Job Catcher is for a computer and offers to share the link.
 */
export default function JobCatcherPage() {
  const phone = useIsPhone();
  const release = useJobCatcherRelease();
  const connections = useJobCatcherConnections();
  const installs = useJobCatcherInstalls();
  const here = useJobCatcherHere();
  const latest = release.data?.version ?? null;
  const live = connections.data ?? [];
  // Seen recently, by any sign-in (Connect or password), newest first.
  const seen = (installs.data ?? []).filter(
    (i) => Date.now() - new Date(i.last_seen_at).getTime() < RECENT_MS,
  );
  const connected = seen.length > 0 || live.length > 0 || !!here.data;
  // The one in this browser first, when it says (spec 040).
  const newestVersion = here.data?.version ?? seen[0]?.version ?? live.find((c) => c.version)?.version ?? null;
  // The same rule as the banner on every page: a reinstall replaces its old copy.
  const behind = outdatedJobCatcher(installs.data, latest, Date.now(), here.data)?.version ?? null;

  return (
    <div className="container mx-auto flex max-w-2xl flex-col gap-3 md:gap-6 md:px-4 md:py-6">
      <div className="space-y-1">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Puzzle className="h-6 w-6 text-primary" /> Job Catcher <InfoBubble topic="jobCatcher" />
        </h1>
        <p className="text-sm text-muted-foreground">
          Job Catcher sits in Chrome on your computer. It saves jobs from any site and fills job
          applications for you.
        </p>
      </div>

      {behind && latest && <UpdateSteps have={behind} latest={latest} href={release.data?.download_url || downloadUrlFor(latest)} phone={phone} />}

      {latest && release.data?.notes && (
        <div role="note" data-testid="jc-whats-new" className="rounded-lg border bg-muted/40 p-3 text-sm">
          <span className="font-medium">What's new in {latest}:</span> {release.data.notes}
        </div>
      )}

      <Card>
        <CardContent className="flex flex-col gap-3 pt-6">
          <div className="flex flex-wrap items-center gap-2" data-testid="jc-status">
            {!connected ? (
              <Badge variant="secondary">Not installed yet</Badge>
            ) : behind ? (
              <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300">
                Update available: you have {behind}
              </Badge>
            ) : (
              <Badge className="bg-green-600/15 text-green-700 dark:text-green-300">
                <Check className="mr-1 h-3 w-3" /> Connected{newestVersion ? ` (${newestVersion})` : ""}
              </Badge>
            )}
            {latest && <span className="text-sm text-muted-foreground">Latest version {latest}</span>}
          </div>
          {phone ? <ShareJobCatcherCard /> : (
            <Button asChild size="lg" className="gap-2 self-start">
              <a href={release.data?.download_url || downloadUrlFor(latest)}>
                <Download className="h-4 w-4" /> Download Job Catcher (.zip)
              </a>
            </Button>
          )}
          {release.data?.sha256 && (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">Check the download (optional)</summary>
              <p className="mt-1">
                The real file's SHA-256 is{" "}
                <code className="break-all font-mono">{release.data.sha256}</code>. On Windows:{" "}
                <code className="font-mono">certutil -hashfile job-catcher.zip SHA256</code>. On a Mac:{" "}
                <code className="font-mono">shasum -a 256 job-catcher.zip</code>.
              </p>
            </details>
          )}
        </CardContent>
      </Card>

      {!phone && (
        <Card>
          <CardHeader>
            <CardTitle>Install in 6 steps</CardTitle>
            <CardDescription>About 3 minutes. Nothing to type except one address.</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="grid gap-4 sm:grid-cols-2">
              {STEPS.map((s, i) => (
                <li key={i} className="flex flex-col gap-2 rounded-lg border p-3">
                  <s.art />
                  <p className="text-sm">
                    <span className="mr-1 font-bold text-primary">{i + 1}.</span>
                    {s.text}
                  </p>
                  {s.copy && <CopyButton text={s.copy} label="Copy address" />}
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="space-y-3 pt-6 text-sm">
          <details>
            <summary className="cursor-pointer font-medium">About the "developer mode" message</summary>
            <p className="mt-2 text-muted-foreground">
              Chrome shows it for extensions that aren't in the Chrome Web Store yet. That's
              expected. Job Catcher only talks to Job Enhancer, and you can remove it any time from
              chrome://extensions.
            </p>
          </details>
          <div id="update">
            <p className="font-medium">Updating</p>
            <p className="text-muted-foreground">
              Download the new zip and unzip it. Copy everything in its job-catcher folder into
              your Job Catcher folder, replacing the old files. Then press Reload on the update
              row in Job Catcher (or ↻ on Job Catcher in chrome://extensions). You stay signed in.
              Job Catcher checks for a new version when you open it and every few hours, and shows
              NEW on its icon when one is out.
            </p>
          </div>
          <div>
            <p className="font-medium">Works in</p>
            <p className="text-muted-foreground">
              Chrome, Edge and Brave on a computer. Phones can't run browser extensions.
            </p>
          </div>
        </CardContent>
      </Card>

      {live.length > 0 && <Connections rows={live} latest={latest} here={here.data ?? null} />}
    </div>
  );
}

function Connections({
  rows,
  latest,
  here,
}: {
  rows: JobCatcherConnection[];
  latest: string | null;
  here: HereJobCatcher | null;
}) {
  const disconnect = useDisconnectJobCatcher();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Connected computers</CardTitle>
        <CardDescription>Disconnect one and its Job Catcher is signed out at once.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {rows.map((c) => {
            // This browser's own connection: its version is what it says now
            // (the server's may lag until its hello lands, spec 041).
            const mine = !!here?.install_id && c.install_id === here.install_id;
            const version = mine ? here.version : c.version;
            return (
              <li key={c.id} className="flex items-center gap-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {c.browser || "Job Catcher"}
                    {mine && <span className="font-normal text-muted-foreground"> · this browser</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {version ? `Version ${version}` : "Version not known yet"}
                    {olderCopy(c, here)
                      ? " · an older copy. If you removed it, disconnect it."
                      : isOlder(version, latest)
                        ? " · update available"
                        : ""}
                    {c.last_used_at ? ` · last used ${new Date(c.last_used_at).toLocaleDateString()}` : ""}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={disconnect.isPending}
                  onClick={() => disconnect.mutate(c.id)}
                  aria-label={`Disconnect ${c.browser || "Job Catcher"}`}
                >
                  Disconnect
                </Button>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

/**
 * Update ready (spec 052): the first thing on the page when a Job Catcher of
 * this account is behind. Job Catcher is loaded from a folder, so Chrome
 * can't update it: three steps, and that version's own zip.
 */
function UpdateSteps({ have, latest, href, phone }: { have: string; latest: string; href: string; phone: boolean }) {
  return (
    <Card id="update-ready" data-testid="jc-update-ready" className="border-amber-500/50 bg-amber-500/10">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Download className="h-5 w-5 text-amber-700 dark:text-amber-300" aria-hidden /> Update ready: {latest}
        </CardTitle>
        <CardDescription>
          You have {have}. Takes about a minute{phone ? " on your computer" : ""}, and you stay signed in.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>Download {latest}.</li>
          <li>Unzip it. Copy everything in its job-catcher folder into your Job Catcher folder, replacing the old files.</li>
          <li>Press Reload on the update row in Job Catcher (or ↻ on Job Catcher in chrome://extensions).</li>
        </ol>
        {!phone && (
          <Button asChild className="min-h-11 gap-2 self-start">
            <a href={href}>
              <Download className="h-4 w-4" /> Download {latest}
            </a>
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
