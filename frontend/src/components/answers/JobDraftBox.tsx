/**
 * "Draft an answer" on a job's page (spec 050 F): paste a question from the
 * application ("Why do you want to work here?") and get a draft that reads
 * this job's posting and your résumé (Smart boost on), plus any saved answer
 * that fits. Nothing is asked until you press Draft.
 */
import { useState } from "react";
import { MessageSquareText } from "lucide-react";
import { DraftAnswer } from "@/components/answers/DraftAnswer";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export function JobDraftBox({ savedJobId }: { savedJobId: string }) {
  const [text, setText] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const q = text.trim();
  return (
    <section
      aria-labelledby="draft-answer"
      className="space-y-2 rounded-lg border p-3"
    >
      <h3
        id="draft-answer"
        className="flex items-center gap-1.5 text-sm font-medium"
      >
        <MessageSquareText
          className="h-4 w-4 text-muted-foreground"
          aria-hidden
        />{" "}
        Draft an answer
      </h3>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (q) setAsked(q);
        }}
      >
        <Textarea
          aria-label="Application question"
          rows={2}
          maxLength={500}
          value={text}
          placeholder="Paste a question from the application, e.g. Why do you want to work here?"
          onChange={(e) => setText(e.target.value)}
        />
        <Button
          type="submit"
          size="sm"
          variant="outline"
          className="min-h-11"
          disabled={!q || q === asked}
        >
          Draft
        </Button>
      </form>
      {asked && (
        <DraftAnswer key={asked} question={asked} jobId={savedJobId} askNow />
      )}
    </section>
  );
}
