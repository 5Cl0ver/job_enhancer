import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ChevronLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResumeStep } from "@/components/onboarding/ResumeStep";
import { WantsStep } from "@/components/onboarding/WantsStep";
import { JobCatcherStep } from "@/components/onboarding/JobCatcherStep";
import { useOnboarding, useUpdateOnboarding } from "@/hooks/useOnboarding";
import { cn } from "@/lib/utils";
import { WELCOME_STEPS, WELCOME_TITLES, clampStep } from "@/lib/welcome";

/**
 * The Welcome (spec 061, US5): three short steps. 1: how the four pieces fit,
 * and your résumé. 2: what you want. 3: get Job Catcher (Inbox and Claude
 * optional). Finishing lands on Today. "Skip, do it later" is always there
 * and nothing is lost: progress is kept on the account (any device), and
 * Getting started keeps track of what's left. `?step=1` opens a step
 * directly (the checklist's "Add your résumé").
 */
export default function WelcomePage() {
  const { data, isLoading, isError, refetch } = useOnboarding();
  const update = useUpdateOnboarding();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [step, setStep] = useState<number | null>(params.has("step") ? clampStep(params.get("step")) : null);

  // Pick up where they left off; a finished Welcome opened again starts at 1.
  useEffect(() => {
    if (step === null && data) setStep(data.welcome.done ? 1 : clampStep(data.welcome.step));
  }, [step, data]);

  const go = (next: number) => {
    setStep(next);
    if (next > (data?.welcome.step ?? 0)) update.mutate({ welcome_step: next });
    window.scrollTo?.(0, 0);
  };

  // Into the app only once it's saved, so the front door doesn't send them back.
  const skip = () =>
    update.mutate({ welcome_done: true }, { onSuccess: () => navigate("/"), onError: () => navigate("/find") });

  const finish = () =>
    update.mutate(
      { welcome_step: WELCOME_STEPS, welcome_done: true },
      { onSuccess: () => navigate("/today"), onError: () => navigate("/today") },
    );

  if (isError && step === null) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-4 text-center">
        <p className="text-sm text-muted-foreground">Couldn&rsquo;t load your setup. Check your connection.</p>
        <div className="flex gap-2">
          <Button onClick={() => refetch()}>Try again</Button>
          <Button variant="ghost" onClick={() => navigate("/find")}>
            Skip, do it later
          </Button>
        </div>
      </div>
    );
  }

  if (isLoading || step === null) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3 md:px-10 md:py-6">
        <span className="flex items-center gap-2.5 text-base font-bold">
          <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink dark:bg-paper">
            <span className="h-2.5 w-2.5 rounded-[3px] bg-new" />
          </span>
          Job Enhancer
        </span>
        <Button variant="ghost" size="sm" onClick={skip} disabled={update.isPending} className="md:order-last">
          Skip, do it later
        </Button>
        <div className="flex w-full items-center gap-2 md:ml-auto md:w-auto">
          {step > 1 && (
            <Button variant="ghost" size="icon" className="-ml-2" onClick={() => setStep(step - 1)} aria-label="Back">
              <ChevronLeft className="h-5 w-5" />
            </Button>
          )}
          <ol className="flex items-center gap-2" aria-label={`Step ${step} of ${WELCOME_STEPS}`}>
            {Array.from({ length: WELCOME_STEPS }, (_, i) => i + 1).map((n) => (
              <li
                key={n}
                aria-current={n === step ? "step" : undefined}
                className={cn("h-1 w-7 rounded-full", n <= step ? "bg-foreground" : "bg-input")}
              />
            ))}
          </ol>
          <span className="ml-1 text-sm text-quiet">
            {step} of {WELCOME_STEPS}
          </span>
        </div>
      </header>
      <main
        className={cn(
          "mx-auto flex w-full flex-1 flex-col gap-6 px-4 pb-12 pt-2 md:px-10",
          step === 1 ? "max-w-6xl" : "max-w-3xl",
        )}
      >
        {/* Step 1's title is its big hero line; the others have a page title. */}
        {step > 1 && <h1>{WELCOME_TITLES[step]}</h1>}
        {step === 1 && <ResumeStep onDone={() => go(2)} onLater={() => go(2)} />}
        {step === 2 && <WantsStep onNext={() => go(3)} />}
        {step === 3 && <JobCatcherStep onFinish={finish} finishing={update.isPending} />}
      </main>
    </div>
  );
}
