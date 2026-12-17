import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Row, RowList } from "@/components/kit";
import { api } from "@/lib/api";

interface MeaningPair {
  id: string;
  question: string;
  field_key: string;
  label: string;
  verdict: "same" | "different";
  by: "ai" | "you";
  updated_at: string | null;
}

const KEY = ["answers", "answer-once", "pairs"];

function says(p: MeaningPair): string {
  if (p.verdict === "same") {
    return p.by === "you"
      ? `You said it's the same as "${p.label}": it fills from that answer.`
      : `Filled from "${p.label}" and left as it was.`;
  }
  return p.by === "you"
    ? `You said it's not the same as "${p.label}": never offered.`
    : `You changed the answer filled from "${p.label}": only offered, never filled.`;
}

/**
 * Answer once (spec 086 A): the questions Job Catcher matched to one of your
 * earlier answers by meaning, and what you said about them. Undo takes a
 * pair back (and the link it made). Never an answer's value here.
 */
export function MeaningPairsCard() {
  const qc = useQueryClient();
  const { data } = useQuery<{ pairs: MeaningPair[] }>({
    queryKey: KEY,
    queryFn: () => api.get<{ pairs: MeaningPair[] }>("/v1/answers/answer-once/pairs"),
  });
  const undo = useMutation({
    mutationFn: (id: string) => api.delete(`/v1/answers/answer-once/pairs/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
  const pairs = data?.pairs ?? [];
  if (!pairs.length) {
    return (
      <p className="text-sm text-muted-foreground">
        Nothing yet. When Job Catcher reuses one of your answers for a question worded differently, it shows here.
      </p>
    );
  }
  return (
    <RowList>
      {pairs.map((p) => (
        <Row
          key={p.id}
          title={p.question}
          detail={says(p)}
          trailing={
            <Button size="sm" variant="outline" disabled={undo.isPending} onClick={() => undo.mutate(p.id)}>
              Undo
            </Button>
          }
        />
      ))}
    </RowList>
  );
}
