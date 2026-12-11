/**
 * Welcome step 3 (spec 061, US5): get Job Catcher, in plain words, with ONE
 * download button and three short numbered steps. While this step is open it
 * checks every 5 seconds, so "Connected ✓" shows up by itself when Job
 * Catcher signs in on this account. Below: Inbox and Claude, both optional,
 * each with "Not now". Finish lands on Today.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Bot, Check, Download, Inbox, Loader2, Puzzle } from "lucide-react";
import { Row, RowList, Section } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { CopyButton, ShareJobCatcherCard } from "@/components/jobcatcher/ShareCard";
import { useIsPhone } from "@/hooks/useIsPhone";
import { useJobCatcherRelease } from "@/hooks/useJobCatcher";
import { useOnboarding } from "@/hooks/useOnboarding";
import { STORE_URL, downloadUrlFor } from "@/lib/jobCatcher";
import { ME } from "@/lib/me";
import { cn } from "@/lib/utils";

/** The zip is flat (manifest.json at its root): the unzipped folder is the one to load. */
const STEPS: { text: string; copy?: string }[] = [
  { text: "Unzip the file you just downloaded." },
  {
    text: "Open chrome://extensions, turn on Developer mode, press Load unpacked and pick the unzipped folder.",
    copy: "chrome://extensions",
  },
  { text: "Click Job Catcher in Chrome's toolbar, then Connect to Job Enhancer." },
];

const EXTRAS = [
  {
    key: "email",
    icon: Inbox,
    title: "Inbox",
    text: "If job emails (interviews, rejections) come to one inbox, your jobs move along by themselves.",
    to: ME.email,
  },
  {
    key: "claude",
    icon: Bot,
    title: "Claude",
    text: "Have a Claude account? Connect it and Claude can search job sites and save what it finds.",
    to: `${ME.boost}#connect`,
  },
] as const;

export function JobCatcherStep({ onFinish, finishing = false }: { onFinish: () => void; finishing?: boolean }) {
  const phone = useIsPhone();
  const { data } = useOnboarding(5000);
  const release = useJobCatcherRelease();
  // Connected to THIS account, as the server knows it: a copy in this browser
  // signed in elsewhere ticks Getting started, but isn't "Connected" (070 C).
  const jc = data?.items.find((i) => i.key === "job_catcher");
  const connected = !!jc?.done && !jc.here;
  const [skipped, setSkipped] = useState<string[]>([]);
  const href = release.data?.download_url || downloadUrlFor(release.data?.version);

  return (
    <div className="flex flex-col gap-8">
      <p className="flex items-start gap-2.5 text-lg text-muted-foreground">
        <Puzzle className="mt-1 h-5 w-5 shrink-0 text-foreground" aria-hidden />
        <span>
          Job Catcher sits in Chrome on your computer. It saves jobs from any site, and on an
          application it fills in what it knows when you press Fill.
        </span>
      </p>

      {connected ? (
        <p
          role="status"
          className="flex items-center gap-2 rounded-card bg-done-soft p-4 text-base font-medium text-done"
        >
          <Check className="h-5 w-5" aria-hidden /> Connected ✓
        </p>
      ) : phone ? (
        <ShareJobCatcherCard />
      ) : (
        <div className="flex flex-col gap-5 rounded-card border bg-card p-5 md:p-7">
          <Button asChild size="lg" className="h-12 gap-2 self-start rounded-xl px-6 text-[15px]">
            {STORE_URL ? (
              <a href={STORE_URL} target="_blank" rel="noreferrer">
                <Puzzle className="h-4 w-4" aria-hidden /> Add Job Catcher to Chrome
              </a>
            ) : (
              <a href={href}>
                <Download className="h-4 w-4" aria-hidden /> Download Job Catcher
              </a>
            )}
          </Button>
          {!STORE_URL && (
            <ol className="flex flex-col gap-3" aria-label="Then">
              {STEPS.map((s, i) => (
                <li key={i} className="flex items-start gap-3.5">
                  <span
                    aria-hidden
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary font-display text-xl leading-none"
                  >
                    {i + 1}
                  </span>
                  <span className="flex min-w-0 flex-col items-start gap-1 pt-1 text-[15px]">
                    {s.text}
                    {s.copy && <CopyButton text={s.copy} label="Copy address" />}
                  </span>
                </li>
              ))}
            </ol>
          )}
          <p className="text-sm text-quiet">
            When it&rsquo;s connected, this page says so by itself.{" "}
            <Link to="/me/job-catcher" className="underline underline-offset-2 hover:text-foreground">
              More help
            </Link>
          </p>
        </div>
      )}

      <Section label="Optional">
        <RowList>
          {EXTRAS.map((x) => {
            const off = skipped.includes(x.key);
            return (
              <Row
                key={x.key}
                className={cn(off && "opacity-50")}
                icon={<x.icon aria-hidden />}
                title={x.title}
                detail={x.text}
                trailing={
                  <>
                    <Button asChild size="sm" variant="outline" className="max-md:min-h-11">
                      <Link to={x.to}>Set up</Link>
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="max-md:min-h-11"
                      aria-pressed={off}
                      onClick={() => setSkipped((s) => (s.includes(x.key) ? s : [...s, x.key]))}
                    >
                      Not now
                    </Button>
                  </>
                }
              />
            );
          })}
        </RowList>
      </Section>

      <Button size="lg" className="self-start" onClick={onFinish} disabled={finishing}>
        {finishing && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        Finish
      </Button>
    </div>
  );
}
