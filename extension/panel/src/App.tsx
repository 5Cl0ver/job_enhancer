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
import { SignedOut } from "@/views/SignedOut";
import { SignedOutAnswers } from "@/views/SignedOutAnswers";
import { ThisPage } from "@/views/ThisPage";
import { MyJobs } from "@/views/MyJobs";
import { Write, type WriteAsk } from "@/views/Write";
import { Settings } from "@/views/Settings";
import { ReportProblem } from "@/views/Report";
import { AppRunCard } from "@/views/AppRun";
import { BotCard } from "@/views/Bot";
import { OtherAccountCard } from "@/views/Account";

export type { View };

const ICONS: Record<View, typeof ScanSearch> = {
  page: ScanSearch,
  jobs: BriefcaseBusiness,
  write: PenLine,
  me: UserRound,
};
const NAV = PANEL_TABS.map((t) => ({ ...t, Icon: ICONS[t.view] }));

export function Logo({ className }: { className?: string }) {
  // The brand mark (spec 061): an ink tile with a lime dot (paper in the dark theme).
  return (
    <span aria-hidden className={cn("grid size-[26px] shrink-0 place-items-center rounded-[7px] bg-foreground", className)}>
      <span className="size-[9px] rounded-[3px] bg-new" />
    </span>
  );
}

/**
 * Never unknowingly out of date (spec 034, 052, 060): Job Catcher is a zip
 * install, so Chrome can't update it. While a newer one is out, one compact
 * line sits on top of EVERY view, every time the panel opens: "You're on
 * 0.58.1 — newest is 0.64.0 · Update". Update opens the way to do it:
 * Download (that version's zip) and Reload, which loads the new files. You
 * stay signed in. `mustUpdate`: this one is too old to fill (the app's
 * minimum version): the line says "Update Job Catcher to fill" and the
 * steps are open.
 */
export function UpdateCard({ version, latest, mustUpdate = false }: { version: string; latest: string | null; mustUpdate?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const how = open || mustUpdate;
  const link = (url: string) => () => chrome.tabs.create({ url }).catch(() => {});
  const newest = latest || "the newest version";
  return (
    <section
      role="status"
      aria-label="Update Job Catcher"
      data-testid="update-banner"
      className={cn("flex flex-col gap-2 px-4 py-1.5 text-[13px]", mustUpdate ? "bg-problem-soft" : "bg-needs-soft")}
    >
      {mustUpdate && (
        <p className="pt-1 text-sm font-semibold text-problem" data-testid="must-update">
          Update Job Catcher to fill
        </p>
      )}
      <div className="flex min-h-8 items-center gap-2">
        <Download className={cn("size-3.5 shrink-0", mustUpdate ? "text-problem" : "text-needs")} aria-hidden />
        <p className="min-w-0 flex-1" data-testid="update-line">
          {version ? `You're on ${version}` : "This Job Catcher is out of date"}
          {latest ? ` — newest is ${latest}` : ""}
        </p>
        <Button size="sm" variant={how ? "outline" : "default"} aria-expanded={how} onClick={() => setOpen((v) => !v)}>
          Update
        </Button>
      </div>
      {how && (
        <ol className="flex list-decimal flex-col gap-1.5 pb-1 pl-5" data-testid="update-steps">
          <li className="flex flex-col items-start gap-1">
            <span>Download {newest}. Takes 1 minute. You stay signed in.</span>
            <Button size="sm" onClick={link(downloadUrl(latest))}>
              <Download />
              Download {latest || "it"}
            </Button>
          </li>
          <li className="flex flex-col items-start gap-1">
            <span>Unzip the new one over your Job Catcher folder (replace files), then press Reload.</span>
            <Button size="sm" variant="outline" onClick={() => send({ type: "reloadJobCatcher" })}>
              <RotateCw />
              Reload Job Catcher
            </Button>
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
  const updateLine = (auth.latest || auth.mustUpdate) && <UpdateCard version={auth.version || ""} latest={auth.latest || null} mustUpdate={!!auth.mustUpdate} />;
  if (auth.state === "out")
    return (
      <>
        {updateLine}
        {/* Signed out (074 C): Fill from the answers kept on this browser, and the sign-in. */}
        <SignedOut />
      </>
    );

  // "Open app": the app's My Jobs, with Today on top (spec 049 F).
  const openApp = () => chrome.tabs.create({ url: myJobsUrl(appUrl()) });

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-2.5 px-4 pt-4 pb-2">
        <Logo />
        <span className="text-[15px] font-semibold tracking-tight">Job Catcher</span>
        {/* The version, and whether it's the newest: the line under says how to update. */}
        {auth.version && (
          <span className="ml-auto truncate text-[13px] text-quiet" data-testid="version-status">
            {auth.version} · {auth.latest || auth.mustUpdate ? "update ready" : "up to date"}
          </span>
        )}
        <Button variant="ghost" size="icon-sm" className={cn("-mr-2 text-quiet", !auth.version && "ml-auto")} onClick={openApp} aria-label="Open app" title="Open Job Enhancer">
          <ExternalLink />
        </Button>
      </header>
      {updateLine}
      {/* Another account than the app's (069 C): said on every view, with Switch. */}
      {auth.otherAccount && (
        <div className="px-4 pt-1">
          <OtherAccountCard email={auth.email} />
        </div>
      )}
      <BotCard />
      {/* Answers given on this browser while signed out (071 C-2): add them to this account, or not. */}
      <SignedOutAnswers email={auth.email} />

      {/* Every view stays mounted and is only hidden, so work in progress (a
          letter just written, a job being checked) survives switching views. */}
      <main className="flex-1 overflow-y-auto px-4 pt-2 pb-4">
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

      <nav aria-label="Job Catcher" className="grid grid-cols-4 border-t border-divider bg-background px-2 pt-1 pb-1.5">
        {NAV.map(({ view: v, label, Icon }) => (
          <button
            key={v}
            type="button"
            aria-current={view === v ? "page" : undefined}
            onClick={() => setView(v)}
            className="flex cursor-pointer flex-col items-center gap-0.5 rounded-lg py-1 text-[11px] font-medium text-quiet transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:text-foreground"
          >
            {/* The tab you're on: a lime pill behind its icon. */}
            <span className={cn("grid h-7 w-12 place-items-center rounded-full transition-colors", view === v && "bg-new text-new-foreground")}>
              <Icon className="size-[18px]" aria-hidden />
            </span>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
