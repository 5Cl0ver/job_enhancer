import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RowList } from "@/components/kit";
import { useForgetWorkFollowUp, useSaveWorkFollowUp, useWorkFollowUps, type FollowUpKind, type WorkFollowUp } from "@/hooks/useWorkFollowUps";

const ASKS: { kind: FollowUpKind; label: string; max: number }[] = [
  { kind: "reason_leaving", label: "Reason for leaving", max: 200 },
  { kind: "supervisor", label: "Supervisor", max: 200 },
  { kind: "supervisor_phone", label: "Supervisor's phone", max: 40 },
  { kind: "may_contact", label: "May we contact (Yes or No)", max: 3 },
];

/**
 * The answers Job Catcher keeps per past job (spec 085 part C): one row per
 * job, each answer changeable, or the job's answers forgotten (Job Catcher
 * asks again). Shows nothing until Job Catcher has kept one.
 */
export function WorkFollowUpsCard() {
  const { data } = useWorkFollowUps();
  const rows = (data || []).filter((r) => Object.keys(r.answers).length > 0);
  if (!rows.length) return null;
  return (
    <RowList>
      {rows.map((r) => (
        <li key={r.id}>
          <FollowUpRow row={r} />
        </li>
      ))}
    </RowList>
  );
}

function FollowUpRow({ row }: { row: WorkFollowUp }) {
  const save = useSaveWorkFollowUp();
  const forget = useForgetWorkFollowUp();
  const [draft, setDraft] = useState(row.answers);
  const [error, setError] = useState("");
  useEffect(() => setDraft(row.answers), [row.answers]);
  const changed = ASKS.some(({ kind }) => (draft[kind] || "") !== (row.answers[kind] || ""));
  const mayContact = (draft.may_contact || "").trim();
  const valid = !mayContact || mayContact === "Yes" || mayContact === "No";
  const send = () => {
    setError("");
    const answers = Object.fromEntries(ASKS.map(({ kind }) => [kind, (draft[kind] || "").trim()]));
    save.mutate({ job_key: row.job_key, job_label: row.job_label, answers }, { onError: () => setError("Couldn't save. Try again.") });
  };
  return (
    <div className="space-y-2 p-4">
      <p className="text-base">{row.job_label || "A past job"}</p>
      {ASKS.map(({ kind, label, max }) => (
        <label key={kind} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="w-44 shrink-0 text-quiet">{label}</span>
          <Input
            className="min-w-0 flex-1 basis-40"
            maxLength={max}
            value={draft[kind] || ""}
            onChange={(e) => setDraft((d) => ({ ...d, [kind]: e.target.value }))}
          />
        </label>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!changed || !valid || save.isPending} onClick={send}>
          Save
        </Button>
        <Button size="sm" variant="outline" disabled={forget.isPending} onClick={() => forget.mutate(row.id, { onError: () => setError("Couldn't forget it. Try again.") })}>
          Forget, ask me again
        </Button>
        {!valid && <span className="text-sm text-problem">May we contact: Yes or No.</span>}
        {error && (
          <span role="alert" className="text-sm text-problem">
            {error}
          </span>
        )}
      </div>
    </div>
  );
}
