// Job Catcher's side panel: what you're doing on the tab beside it comes first
// (This page), everything else is one tap away in the bottom bar.
import * as React from "react";
import { BriefcaseBusiness, Download, ExternalLink, PenLine, RotateCw, ScanSearch, UserRound } from "lucide-react";
import { Button, Spinner } from "@/ui";
import { cn } from "@/lib/utils";
import { appUrl, send } from "@/lib/chrome";
import { downloadUrl } from "@/lib/update";
import { PANEL_TABS, myJobsUrl, type View } from "@/lib/nav";
import { usePageJob } from "@/lib/pageJob";
import { usePanel } from "@/lib/store";
import { SignIn } from "@/views/SignIn";
import { ThisPage } from "@/views/ThisPage";
import { MyJobs } from "@/views/MyJobs";
import { Write, type WriteAsk } from "@/views/Write";
import { Settings } from "@/views/Settings";
import { ReportProblem } from "@/views/Report";
import { AppRunCard } from "@/views/AppRun";
import { BotCard } from "@/views/Bot";

export type { View };

const ICONS: Record<View, typeof ScanSearch> = {
  page: ScanSearch,
  jobs: BriefcaseBusiness,
  write: PenLine,
  me: UserRound,
};
const NAV = PANEL_TABS.map((t) => ({ ...t, Icon: ICONS[t.view] }));

export function Logo({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-7 place-items-center rounded-lg bg-primary text-primary-foreground shadow-sm",
        className,
      )}
    >
      <BriefcaseBusiness className="size-4" />
    </span>
  );
}

/**
 * Never out of date (spec 034, 052): Job Catcher is a zip install, so Chrome
 * can't update it. When a newer one is out this row sits on top of every
 * view: "Update ready", Download (that version's zip) and How to update —
 * three steps, the last a Reload button that loads the new files. You stay
 * signed in.
 */
export function UpdateCard({ version, latest }: { version: string; latest: string }) {
  const [how, setHow] = React.useState(false);
  const link = (url: string) => () => chrome.tabs.create({ url }).catch(() => {});
  return (
    <section
      role="status"
      aria-label="Update Job Catcher"
      data-testid="update-banner"
      className="flex flex-col gap-2 border-b border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-sm"
    >
      <div className="flex items-start gap-2">
        <Download className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Update ready: {latest}</p>
          <p className="text-xs text-muted-foreground">
            {version ? `You have ${version}.` : ""} Takes 1 minute. You stay signed in.
          </p>
        </div>
      </div>
      <div className="flex gap-2">
        <Button size="sm" className="flex-1" onClick={link(downloadUrl(latest))}>
          <Download />
          Download {latest}
        </Button>
        <Button size="sm" variant="outline" aria-expanded={how} onClick={() => setHow((v) => !v)}>
          How to update
        </Button>
      </div>
      {how && (
        <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-xs" data-testid="update-steps">
          <li>Press Download {latest}.</li>
          <li>
            Unzip it. It makes a <span className="font-medium">job-catcher</span> folder: copy everything inside it
            into your Job Catcher folder, replacing the old files.
          </li>
          <li className="flex flex-col items-start gap-1">
            <span>Then press Reload. Job Catcher closes and opens again as {latest}.</span>
            <Button size="sm" variant="outline" onClick={() => send({ type: "reloadJobCatcher" })}>
              <RotateCw />
              Reload Job Catcher
            </Button>
            <span className="text-muted-foreground">
              Or press ↻ on Job Catcher in{" "}
              <button
                type="button"
                className="cursor-pointer font-medium text-primary underline underline-offset-2"
                onClick={link("chrome://extensions")}
              >
                chrome://extensions
              </button>
              .
            </span>
          </li>
        </ol>
      )}
    </section>
  );
}

export function App() {
  const { auth, tab, fill } = usePanel();
  const { match } = usePageJob();
  const [view, setView] = React.useState<View>("page");
  // Settings' "Report a problem" opens the form under This page (spec 044).
  const [reportAsk, setReportAsk] = React.useState(0);
  // An application form in the tab opens on This page (spec 044), once per
  // page: the user can still go elsewhere. Never away from a letter in Write.
  const isForm = tab.ctx.kind === "application" || !!fill.presence?.app;
  const shownFormOn = React.useRef("");
  React.useEffect(() => {
    if (!isForm || !tab.url || shownFormOn.current === tab.url) return;
    shownFormOn.current = tab.url;
    setView((v) => (v === "write" ? v : "page"));
  }, [isForm, tab.url]);
  // An explicit ask from This page ("Write for this job", "Write one"): Write
  // always switches to its job. The tab's own job is only followed (spec 041).
  // Each ask keeps the account it was made under: another account's never
  // reaches Write (which starts again, keyed by the email).
  const [ask, setAsk] = React.useState<(WriteAsk & { email: string }) | null>(null);
  const preferJob = match?.job_listing_id || null;

  if (auth.state === "loading") return <Spinner label="Starting…" />;
  if (auth.state === "out") return <SignIn />;

  // "Open app": the app's My Jobs, with Today on top (spec 049 F).
  const openApp = () => chrome.tabs.create({ url: myJobsUrl(appUrl()) });

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-2 border-b px-3 py-2.5">
        <Logo />
        <span className="font-semibold tracking-tight">Job Catcher</span>
        <Button variant="ghost" size="sm" className="ml-auto" onClick={openApp} title="Open Job Enhancer">
          <ExternalLink />
          Open app
        </Button>
      </header>
      {auth.latest && <UpdateCard version={auth.version || ""} latest={auth.latest} />}
      <BotCard />

      {/* Every view stays mounted and is only hidden, so work in progress (a
          letter just written, a job being checked) survives switching views. */}
      <main className="flex-1 overflow-y-auto px-3 py-3">
        <div hidden={view !== "page"} className="flex flex-col gap-3">
          {/* Apply for me (spec 045): where the app's run is, first. */}
          <AppRunCard />
          <ThisPage
            onWrite={(jobListingId, own) => {
              if (jobListingId) setAsk((a) => ({ job: jobListingId, own: !!own, n: (a?.n || 0) + 1, email: auth.email }));
              setView("write");
            }}
          />
          {/* "Report a problem" (spec 032, everyone since 044), under whatever the page offers. */}
          <ReportProblem ask={reportAsk} />
        </div>
        <div hidden={view !== "jobs"}>
          <MyJobs />
        </div>
        <div hidden={view !== "write"}>
          <Write key={auth.email} preferJob={preferJob} ask={ask?.email === auth.email ? ask : null} shown={view === "write"} />
        </div>
        <div hidden={view !== "me"}>
          <Settings
            onReport={() => {
              setView("page");
              setReportAsk((n) => n + 1);
            }}
          />
        </div>
      </main>

      <nav aria-label="Job Catcher" className="grid grid-cols-4 border-t bg-background">
        {NAV.map(({ view: v, label, Icon }) => (
          <button
            key={v}
            type="button"
            aria-current={view === v ? "page" : undefined}
            onClick={() => setView(v)}
            className={cn(
              "flex cursor-pointer flex-col items-center gap-0.5 py-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              view === v ? "text-primary" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="size-[18px]" aria-hidden />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
