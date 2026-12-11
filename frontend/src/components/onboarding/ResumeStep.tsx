import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle, Loader2, Upload } from "lucide-react";
import { RESUME_ACCEPT, UploadNoteLine, useResumeUploader } from "@/components/ai/ResumeUpload";
import { FileButton } from "@/components/common/FileButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useResumes } from "@/hooks/useAI";
import {
  useApplicationProfile,
  useFillProfileFromResume,
  useUpdateApplicationProfile,
  type ApplicationProfile,
} from "@/hooks/useApplicationProfile";
import { useUpdateOnboarding } from "@/hooks/useOnboarding";
import { useReadResume, useResumeDetails } from "@/hooks/useResumeDetails";
import { useServerReady } from "@/hooks/useServerReady";

const FIELDS: { key: keyof ApplicationProfile; label: string; auto?: string; wide?: boolean }[] = [
  { key: "first_name", label: "First name", auto: "given-name" },
  { key: "last_name", label: "Last name", auto: "family-name" },
  { key: "phone", label: "Phone", auto: "tel" },
  { key: "city", label: "City", auto: "address-level2" },
  { key: "state", label: "State", auto: "address-level1" },
  { key: "linkedin_url", label: "LinkedIn (optional)", wide: true },
];

export const READ_FAILED =
  "We saved your résumé but couldn't read it right now. Fill these in by hand, or try again later.";

/** The four pieces (spec 061, US5), in the order they're used. */
export const PIECES = [
  {
    title: "Your Main résumé",
    text: "Upload it once. We read your name, contact details, jobs and skills from it, so you don't type them.",
  },
  {
    title: "Each job gets its own files",
    text: "Save a job and pick which résumé and cover letter go with it, or tailor one in a tap. They're always on the job's page.",
  },
  {
    title: "Job Catcher fills it in",
    text: "On the employer's site, press Fill. Anything new, you answer once on a quick card, and it remembers for every site.",
  },
  {
    title: "Smart boost, if you want it",
    text: "Optional AI that answers questions Job Catcher hasn't seen, using only that job's résumé. You can turn it off any time.",
  },
] as const;

/**
 * Welcome step 1 (spec 061, US5): how the four pieces fit, then the résumé.
 * The hero is ink in both themes (its own dark scope, so every token inside
 * reads as dark). Upload a résumé and we read it with the built-in reader, no
 * AI (research R13); then check what was read. Nothing counts as checked
 * until the person presses Looks right.
 */
export function ResumeStep({ onDone, onLater }: { onDone: () => void; onLater: () => void }) {
  const { data: resumes, isLoading } = useResumes();
  const [resumeId, setResumeId] = useState<string | null>(null);
  const [fresh, setFresh] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const active = resumes?.find((r) => r.is_active) ?? resumes?.[0];
  const id = resumeId ?? active?.id ?? null;
  // Wake the free server while they read the four pieces, so the upload
  // doesn't wait on it (spec 070 C).
  useServerReady();
  const uploader = useResumeUploader((r) => {
    setResumeId(r.id);
    setFresh(true);
    setReplacing(false);
  });
  const asking = !isLoading && (!id || replacing);
  const name = resumes?.find((r) => r.id === id)?.filename;

  return (
    <div className="flex flex-col gap-6">
      <section className="dark flex flex-col gap-9 rounded-[28px] border border-border bg-ink p-6 text-foreground md:gap-11 md:p-12">
        <div className="flex max-w-3xl flex-col gap-3.5">
          <h1 style={{ fontSize: "clamp(2.6rem, 6vw, 4.5rem)", lineHeight: 0.98 }}>
            Apply faster, <em className="text-new">and it gets faster</em> every time.
          </h1>
          <p className="text-lg text-muted-foreground md:text-[19px]">
            Here&rsquo;s how the pieces fit. It takes about two minutes to set up.
          </p>
        </div>
        <ol className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {PIECES.map((p, i) => (
            <li
              key={p.title}
              className="grid grid-cols-[1.75rem_1fr] gap-x-3 gap-y-1 rounded-[18px] border bg-card p-4 sm:flex sm:flex-col sm:gap-3.5 sm:p-6"
            >
              <span aria-hidden className="row-span-2 font-display text-[32px] leading-none text-new sm:text-[40px]">
                {i + 1}
              </span>
              <span className="text-[17px] font-semibold sm:text-[19px]">{p.title}</span>
              <span className="text-[15px] leading-relaxed text-muted-foreground">{p.text}</span>
            </li>
          ))}
        </ol>

        {isLoading ? (
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
        ) : asking ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {/* The file box's own label (spec 054, again in 070 C): the
                  browser opens its chooser itself, no script click on a
                  hidden box in between. */}
              <FileButton
                label="Résumé file"
                accept={RESUME_ACCEPT}
                onFile={uploader.handleFile}
                disabled={uploader.pending}
                testId="welcome-resume-file"
                className="h-12 rounded-xl border-transparent bg-new px-6 text-[15px] text-new-foreground hover:bg-new/90 hover:text-new-foreground max-sm:w-full"
              >
                {uploader.pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Upload className="h-4 w-4" aria-hidden />}
                {uploader.pending ? (uploader.waking ? "Waking the server…" : "Uploading…") : "Upload my résumé"}
              </FileButton>
              {replacing ? (
                <Button variant="ghost" size="lg" className="h-12 text-muted-foreground" onClick={() => setReplacing(false)}>
                  Keep {name ?? "the one I have"}
                </Button>
              ) : (
                <Button variant="ghost" size="lg" className="h-12 text-muted-foreground max-sm:w-full" onClick={onLater}>
                  I&rsquo;ll do it later
                </Button>
              )}
              <span className="text-sm text-quiet">
                PDF or Word. Nothing is sent to an employer without you pressing Submit.
              </span>
            </div>
            <UploadNoteLine note={uploader.note} onRetry={uploader.retry} />
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[15px]">
            <span className="inline-flex min-w-0 items-center gap-2 rounded-full bg-done-soft px-3.5 py-1.5 font-medium text-done">
              <CheckCircle className="h-4 w-4 shrink-0" aria-hidden />
              <span className="truncate">{name ?? "Your résumé"}</span>
            </span>
            <span className="text-muted-foreground">is your résumé. Check what we read from it below.</span>
            <button
              type="button"
              className="min-h-11 text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
              onClick={() => setReplacing(true)}
            >
              Use another
            </button>
          </div>
        )}
      </section>

      {id && !replacing && !isLoading && (
        <section aria-label="What we read" className="flex flex-col gap-4 rounded-card border bg-card p-5 md:p-7">
          <h2 className="text-lg font-semibold">Is this you?</h2>
          <Review key={id} resumeId={id} fresh={fresh} onDone={onDone} />
        </section>
      )}
    </div>
  );
}

function Review({ resumeId, fresh, onDone }: { resumeId: string; fresh: boolean; onDone: () => void }) {
  const fill = useFillProfileFromResume();
  const read = useReadResume(resumeId);
  const details = useResumeDetails(resumeId);
  const { data: saved, isError: savedFailed } = useApplicationProfile();
  const save = useUpdateApplicationProfile();
  const step = useUpdateOnboarding();
  const [form, setForm] = useState<Partial<ApplicationProfile> | null>(null);
  const started = useRef(false);

  // Once the saved profile is known: a résumé just uploaded (or a profile
  // with none of these filled yet) is read into it, empty fields only; else
  // the saved profile is shown as it is. Reading fails → the saved one,
  // never a blank form that would wipe it.
  useEffect(() => {
    if (started.current || (!saved && !savedFailed)) return;
    started.current = true;
    const blank = !saved || FIELDS.every((f) => !saved[f.key]);
    if (fresh) read.mutate();
    if (fresh || blank) {
      fill.mutate(undefined, {
        onSuccess: (r) => setForm(r.profile),
        onError: () => setForm(saved ?? {}),
      });
    } else {
      setForm(saved);
    }
  }, [saved, savedFailed, fresh, fill, read]);

  if (!form) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Reading your résumé…
      </p>
    );
  }

  const jobs = details.data?.work.length ?? 0;
  const schools = details.data?.education.length ?? 0;
  const set = (key: keyof ApplicationProfile, value: string) =>
    setForm((f) => ({ ...f, [key]: value || null }));

  const confirm = () => {
    const reviewed = () =>
      step.mutate({ profile_reviewed: true, welcome_step: 2 }, { onSuccess: onDone });
    // Only what the person changed here: nothing else in the profile is touched.
    const before = (fill.data?.profile ?? saved ?? {}) as Partial<ApplicationProfile>;
    const changes = Object.fromEntries(
      FIELDS.filter((f) => (form[f.key] ?? null) !== (before[f.key] ?? null)).map((f) => [
        f.key,
        form[f.key] ?? null,
      ]),
    );
    if (Object.keys(changes).length) save.mutate(changes, { onSuccess: reviewed });
    else reviewed();
  };

  return (
    <div className="flex flex-col gap-4">
      {fill.isError && (
        <p role="alert" className="rounded-lg border border-needs/30 bg-needs-soft p-3 text-sm">
          {READ_FAILED}
        </p>
      )}
      <p className="text-sm text-muted-foreground">Check these. Fix anything that's wrong.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {FIELDS.map((f) => (
          <div key={f.key} className={f.wide ? "space-y-1.5 sm:col-span-2" : "space-y-1.5"}>
            <Label htmlFor={`welcome-${f.key}`}>{f.label}</Label>
            <Input
              id={`welcome-${f.key}`}
              autoComplete={f.auto}
              value={(form[f.key] as string | null) ?? ""}
              onChange={(e) => set(f.key, e.target.value)}
            />
          </div>
        ))}
      </div>
      <p className="text-sm text-muted-foreground" data-testid="welcome-found">
        {details.isLoading || read.isPending ? (
          "Reading your jobs and schools…"
        ) : (
          <>
            We found {jobs} {jobs === 1 ? "job" : "jobs"} and {schools} {schools === 1 ? "school" : "schools"} on your
            résumé. Job Catcher fills job applications with them.{" "}
            {/* Jobs and schools live in Me › Résumés; a new tab keeps the Welcome open. */}
            <Link
              to="/me/resumes#details"
              target="_blank"
              rel="noopener"
              className="font-medium text-primary underline underline-offset-2"
            >
              Check them<span className="sr-only"> (opens in a new tab)</span>
            </Link>
          </>
        )}
      </p>
      {save.isError && (
        <p role="alert" className="text-sm text-destructive">
          {save.error.message || "Couldn't save. Check the phone number and try again."}
        </p>
      )}
      {step.isError && !save.isError && (
        <p role="alert" className="text-sm text-destructive">
          Couldn&rsquo;t save. Try again.
        </p>
      )}
      <Button onClick={confirm} disabled={save.isPending || step.isPending} className="self-start" size="lg">
        {save.isPending || step.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Looks right
      </Button>
    </div>
  );
}
