/**
 * A draft answer for one application question (spec 050 F), from the Ask
 * bar ("Why do you want to work here?") or a job's "Draft an answer" box.
 *
 *   Smart boost on:  once you press Draft (never before), the AI's draft
 *                    from your résumé (and the job, when there
 *                    is one), to change, Copy, or Save as answer (your saved
 *                    answers, on your press only). Never for legal status,
 *                    identity, age or pay: the server refuses those, and
 *                    only your profile's own answer is shown.
 *   Smart boost off: one line says where to turn it on.
 * Either way, your saved answers that fit the question are shown first.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, Copy, Loader2, Save, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { errorText } from "@/components/scout/errorText";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useBoostAnswer, useBoostOn } from "@/hooks/useBoost";
import {
  useCustomAnswers,
  useSaveCustomAnswer,
} from "@/hooks/useCustomAnswers";
import { MY_AI, questionKey, savedFor } from "@/lib/boostWords";

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Copied");
  } catch {
    toast.error("Couldn't copy. Select the text and copy it.");
  }
}

function CopyButton({
  text,
  label = "Copy",
}: {
  text: string;
  label?: string;
}) {
  return (
    <Button
      size="sm"
      variant="outline"
      className="min-h-11 gap-1.5"
      onClick={() => void copy(text)}
    >
      <Copy className="h-4 w-4" aria-hidden /> {label}
    </Button>
  );
}

export function DraftAnswer({
  question,
  jobId,
  askNow = false,
}: {
  question: string;
  jobId?: string;
  /** The person already pressed Draft (the job page's box). Otherwise the
   * AI is asked only once they press Draft here. */
  askNow?: boolean;
}) {
  const on = useBoostOn();
  const [pressed, setPressed] = useState(askNow);
  const { data: answers = [] } = useCustomAnswers();
  const saved = savedFor(question, answers);
  return (
    <div className="space-y-3">
      {saved.length > 0 && (
        <div className="space-y-2" aria-label="Your saved answers">
          <p className="text-xs font-medium text-muted-foreground">
            {saved.length === 1 ? "Your saved answer" : "Your saved answers"}
          </p>
          {saved.map((a) => (
            <div
              key={a.question_key}
              className="space-y-1.5 rounded-md border bg-muted/40 p-2.5"
            >
              <p className="text-xs text-muted-foreground">
                {a.question_text || a.question_key}
              </p>
              <p className="whitespace-pre-wrap break-words text-sm">
                {a.answer}
              </p>
              <CopyButton text={a.answer} />
            </div>
          ))}
        </div>
      )}
      {on && pressed ? (
        <AiDraft
          question={question}
          jobId={jobId}
          hasSaved={saved.length > 0}
        />
      ) : on ? (
        <Button
          size="sm"
          className="min-h-11 gap-1.5"
          onClick={() => setPressed(true)}
        >
          <Sparkles className="h-4 w-4" aria-hidden /> Draft
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="boost-off">
          Turn on Smart boost in Me → My AI to draft answers.{" "}
          <Link
            to={MY_AI}
            className="font-medium text-primary underline underline-offset-2"
          >
            Open My AI
          </Link>
        </p>
      )}
    </div>
  );
}

function AiDraft({
  question,
  jobId,
  hasSaved,
}: {
  question: string;
  jobId?: string;
  hasSaved: boolean;
}) {
  const { data, isLoading, isError } = useBoostAnswer({ question, jobId });
  const save = useSaveCustomAnswer();
  const [edited, setEdited] = useState<string | null>(null);
  const [kept, setKept] = useState(false);
  if (isLoading)
    return (
      <div className="space-y-1" aria-label="Drafting">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Drafting
          from your résumé…
        </p>
        <Skeleton className="h-12 w-full" />
      </div>
    );
  if (isError || !data)
    return (
      <p className="text-sm text-muted-foreground">
        Couldn't draft one. Try again.
      </p>
    );
  if (!data.available) {
    const why =
      data.reason === "private"
        ? "This one is yours to answer. Smart boost never drafts answers about work status, identity, age or pay."
        : data.reason === "known"
          ? hasSaved
            ? "You already have an answer for this one."
            : "You already have an answer for this one in Me → Profile & answers."
          : "No draft right now (today's limit, or the AI didn't answer). Try later.";
    return (
      <p className="text-sm text-muted-foreground" data-testid="no-draft">
        {why}
      </p>
    );
  }
  const text = edited ?? data.draft;
  const keep = () =>
    save.mutate(
      {
        question_key: questionKey(question),
        question_text: question.trim(),
        answer: text.trim(),
      },
      {
        onSuccess: () => {
          setKept(true);
          toast.success("Saved to your answers");
        },
        onError: (e) =>
          toast.error(errorText(e, "Couldn't save it. Try again.")),
      },
    );
  return (
    <div
      className="space-y-2 rounded-md border border-dashed bg-muted/40 p-2.5"
      aria-label="Draft answer"
    >
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        <Sparkles className="h-3.5 w-3.5" aria-hidden />
        {data.from_profile
          ? "From your profile"
          : "Drafted by AI from your résumé. Check it before you use it."}
      </p>
      {data.from_profile ? (
        <p className="whitespace-pre-wrap break-words text-sm">{data.draft}</p>
      ) : (
        <Textarea
          aria-label="Draft"
          rows={4}
          value={text}
          onChange={(e) => {
            setEdited(e.target.value);
            setKept(false);
          }}
        />
      )}
      {data.why && !data.from_profile && (
        <p className="text-xs text-muted-foreground">{data.why}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <CopyButton text={text} />
        {!data.from_profile && (
          <Button
            size="sm"
            className="min-h-11 gap-1.5"
            disabled={save.isPending || kept || !text.trim()}
            onClick={keep}
          >
            {save.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : kept ? (
              <Check className="h-4 w-4" aria-hidden />
            ) : (
              <Save className="h-4 w-4" aria-hidden />
            )}
            {kept ? "Saved" : "Save as answer"}
          </Button>
        )}
      </div>
    </div>
  );
}
