import { Link } from "react-router-dom";
import { ShieldCheck } from "lucide-react";

/** When these words last changed (shown on the page; the store links here). */
export const PRIVACY_UPDATED = "December 8, 2026";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">{children}</div>
    </section>
  );
}

/**
 * Job Catcher's privacy policy (spec 057 J0): public, no sign-in, linked from
 * the Chrome Web Store listing. Plain words, and true to what the code does:
 * extension/src (background + content scripts) and the API it calls. Change
 * it whenever Job Catcher starts reading or sending something new.
 */
export default function JobCatcherPrivacyPage() {
  return (
    <div className="min-h-screen bg-background">
      <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-8 md:py-12">
        <header className="space-y-2">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <ShieldCheck className="h-6 w-6 shrink-0 text-primary" aria-hidden /> Job Catcher privacy
          </h1>
          <p className="text-sm text-muted-foreground">
            Job Catcher is the Chrome extension for Job Enhancer, a job search app. It saves jobs you choose and
            fills job applications when you press Fill. Updated {PRIVACY_UPDATED}.
          </p>
        </header>

        <div role="note" className="rounded-lg border bg-muted/40 p-4 text-sm">
          <p className="font-medium">The short version</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
            <li>
              Your data goes to your own Job Enhancer account, and to an AI service only if you connect or turn one
              on yourself.
            </li>
            <li>It is never sold, never used for ads, and never shared to track you.</li>
            <li>Job Catcher never reads, sends or keeps the passwords you type on other sites.</li>
            <li>
              It doesn't record your browsing. It reads a page to save a job, fill a form, or for a run you started.
              While a Scout search you started is going, any open tab that looks like a job posting is sent whole.
            </li>
          </ul>
        </div>

        <Section title="What Job Catcher reads on a page">
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              <span className="font-medium text-foreground">Job pages, when you press Save</span>: the job's title,
              company, place, pay, description and address.
            </li>
            <li>
              <span className="font-medium text-foreground">The open job on Indeed, LinkedIn and ZipRecruiter</span>
              : its title, company and address, checked with your account to show whether it's already saved. If
              a job you saved is missing its description, the full one is added. On Indeed's "My jobs" page, the
              list of jobs you applied to, when you sync it.
            </li>
            <li>
              <span className="font-medium text-foreground">Application forms</span>: the questions and boxes on
              the page, so it can fill them with your answers when you press Fill. It checks whether a page is an
              application so it can say so on its icon; it fills nothing until you press.
            </li>
            <li>
              <span className="font-medium text-foreground">What you type into application boxes</span>, so it can
              offer to remember an answer for next time. Password boxes and one-time codes are always skipped.
            </li>
            <li>
              <span className="font-medium text-foreground">Things you start</span>: a job bot opens and reads the
              job board searches you set up; during a Scout (Find) run, every open tab is checked for a job posting;
              Apply for me and Apply with Claude read the application tab and take photos of it while they work.
            </li>
          </ul>
        </Section>

        <Section title="What it sends, and where">
          <p>Everything goes over an encrypted (https) connection to your Job Enhancer account:</p>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>Jobs you save, and which ones you applied to (the job's details when you submit an application).</li>
            <li>Answers you chose to remember, with the question's words and the site's name.</li>
            <li>Cover letters you write in the panel, and text you bring back from your own AI.</li>
            <li>A job's company apply-page link, when you say Yes to keeping it.</li>
            <li>
              <span className="font-medium text-foreground">Scout (Find) runs</span>: while a Google Jobs or Local
              companies run you started is going, the full text of any page that looks like a job posting, in any
              open tab.
            </li>
            <li>
              <span className="font-medium text-foreground">Job bots</span>: the job listings they find in the
              searches you set up.
            </li>
            <li>
              <span className="font-medium text-foreground">Apply for me and Apply with Claude</span>, during a run
              you started: the tab's full address (including anything after a "?"), the page's title, each box's
              question with its current value and choices (including what you typed), the names of attached files,
              the addresses of new tabs the application opens, what happened at each step, and photos of the tab.
            </li>
            <li>
              When you press Report a problem: what you wrote, the page's address (without anything after a "?"),
              Job Catcher's version and the browser's name.
            </li>
            <li>
              When you press "Save this page for testing": the page's layout, with your own details replaced by
              placeholders before it leaves Chrome. Passwords, files and your choices on sensitive questions (like
              race, gender, disability, veteran status or visa) are never included.
            </li>
            <li>
              When saving, filling or attaching a résumé fails: a short note with the kind of failure, the page's
              site and path, and the version. Never what's in the page's boxes or your details.
            </li>
            <li>
              Its version, the browser's name (like "Chrome (Windows)") and a random id for this copy, so the app
              can tell you when it's out of date.
            </li>
            <li>
              <span className="font-medium text-foreground">Fill history</span>: after each fill, how it went, as
              counts: the site's domain (never the page's full address), which saved job it was for, Job Catcher's
              version, and for each box what kind of answer it takes (like "phone", or just "custom") and whether
              it was filled, needs a check, was left for you or you changed it. Never what was typed, the
              question's words or a choice's text.
            </li>
            <li>
              <span className="font-medium text-foreground">Which profile field a question asks for</span>: when
              you type one of your own profile details (like your GitHub link) into a box Job Catcher couldn't read,
              or keep or change what it filled from the shared list, it sends a fingerprint of the question (a
              one-way hash, never its words or choices) and which profile field it was, never what you typed. Once
              several people agree, everyone's Job Catcher fills that question. Never for work authorization,
              sponsorship, pay or questions about who you are. Turn it off in Job Catcher's Settings.
            </li>
          </ul>
          <p>
            To fill forms, Job Catcher downloads your profile, remembered answers and your résumé from your account
            and keeps a copy in Chrome on this computer. Signing out or removing Job Catcher deletes that copy.
          </p>
          <p>
            AI is off unless you turn it on. If you do, the job, your résumé and the questions that need writing go
            to the AI service you picked in the app. If you connect Claude (or another AI) to Job Enhancer and use
            Apply with Claude, everything an apply run sends, photos included, is passed to that AI so it can
            work on the application.
          </p>
        </Section>

        <Section title="Passwords">
          <p>
            Job Catcher never reads, stores or sends passwords you type on job sites. It doesn't fill password boxes
            or one-time codes, and it never signs in to a site for you. If you sign in to Job Catcher with your Job
            Enhancer password instead of pressing Connect, that password goes only to the sign-in service and isn't
            kept: Job Catcher keeps a sign-in pass instead.
          </p>
        </Section>

        <Section title="Who else sees it">
          <p>
            No one buys your data. Job Enhancer runs on hosting services that store it for us and can't use it for
            anything else: Supabase (database, files and sign-in), Render (the server) and Vercel (the website).
            The only other place it goes is an AI service you chose to turn on or connect yourself (see above),
            under that service's own terms. There are no ads, trackers or analytics in Job Catcher.
          </p>
          <p>
            Job Enhancer's use of information received from Chrome follows the Chrome Web Store User Data Policy,
            including the Limited Use requirements.
          </p>
        </Section>

        <Section title="Your control">
          <ul className="list-disc space-y-1.5 pl-5">
            <li>Remembered answers can be seen, changed or deleted in the app under Me → Profile.</li>
            <li>You can download all your data, or delete your account and everything in it, in Me → Account.</li>
            <li>Disconnect a computer's Job Catcher at any time on the Job Catcher page.</li>
          </ul>
        </Section>

        <Section title="Questions">
          <p>
            Open an issue on{" "}
            <a
              href="https://github.com/5Cl0ver/job_enhancer/issues"
              className="font-medium text-primary underline underline-offset-2"
            >
              the project's GitHub page
            </a>
            , or use Report a problem in the app.
          </p>
        </Section>

        <p className="text-sm">
          <Link to="/me/job-catcher" className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-2">
            Back to Job Catcher
          </Link>
        </p>
      </main>
    </div>
  );
}
