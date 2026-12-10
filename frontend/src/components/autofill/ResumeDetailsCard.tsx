import { useCallback, useEffect, useState, type ComponentProps } from "react";
import { Check, FileText, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useResumes } from "@/hooks/useAI";
import { useWarnBeforeLeave } from "@/hooks/useWarnBeforeLeave";
import { useSavePart } from "@/components/kit";
import { readMonth, readYear, showMonth } from "@/lib/monthYear";
import {
  useReadResume,
  useResumeDetails,
  useSaveResumeDetails,
  type ResumeDetails,
  type SchoolEntry,
  type WorkEntry,
} from "@/hooks/useResumeDetails";

const EMPTY: ResumeDetails = { work: [], education: [], skills: [], certifications: [], websites: [] };
const NEW_JOB: WorkEntry = { title: "", company: "", location: "", start_month: null, start_year: null, end_month: null, end_year: null, current: false, description: "" };
const NEW_SCHOOL: SchoolEntry = { school: "", degree: "", field_of_study: "", start_month: null, start_year: null, end_month: null, end_year: null };

const lines = (v: string) => v.split(/\n/).map((s) => s.trim()).filter(Boolean);

/**
 * A month or year box (spec 044, 056 D1). What's typed counts at once — no
 * Tab needed before Save — and what can't be saved ("13", "23") stays in the
 * box, in red, with why: never quietly emptied. A month reads "03", not "3".
 */
function DateBox({
  kind,
  value,
  onValue,
  onProblem,
  ...props
}: Omit<ComponentProps<typeof Input>, "value" | "onChange" | "aria-label"> & {
  "aria-label": string;
  kind: "month" | "year";
  value: number | null;
  onValue: (v: number | null) => void;
  onProblem: (box: string, why: string | null) => void;
}) {
  const box = props["aria-label"];
  const read = kind === "month" ? readMonth : readYear;
  const show = (v: number | null) => (kind === "month" ? showMonth(v) : v != null ? String(v) : "");
  const [text, setText] = useState(() => show(value));
  const reading = read(text);
  // Changed from outside (loaded, read again, "I work here now"): shown.
  useEffect(() => {
    const now = read(text);
    if (!now.ok || now.value !== value) {
      setText(show(value));
      onProblem(box, null);
    }
    // Only when the saved value changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  // A removed box has nothing left to fix.
  useEffect(() => () => onProblem(box, null), [box, onProblem]);
  return (
    <Input
      {...props}
      value={text}
      aria-invalid={!reading.ok}
      className={!reading.ok ? "border-destructive" : undefined}
      onChange={(e) => {
        setText(e.target.value);
        const r = read(e.target.value);
        if (r.ok) onValue(r.value);
        onProblem(box, r.ok ? null : r.why);
      }}
      onBlur={() => {
        if (reading.ok) setText(show(reading.value));
      }}
    />
  );
}

/** What's wrong with an entry's dates, under them: "End month: A month is 1 to 12." */
function DateProblems({ problems, entry }: { problems: Record<string, string>; entry: string }) {
  const mine = Object.entries(problems).filter(([box]) => box.startsWith(`${entry} `));
  if (!mine.length) return null;
  return (
    <ul role="alert" className="text-xs text-destructive sm:col-span-2">
      {mine.map(([box, why]) => {
        const part = box.slice(entry.length + 1);
        return (
          <li key={box}>
            {part.charAt(0).toUpperCase() + part.slice(1)}: {why}
          </li>
        );
      })}
    </ul>
  );
}
const nativeSelect =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-sm pointer-coarse:h-11 pointer-coarse:text-base focus:outline-none focus:ring-1 focus:ring-ring";

/**
 * Your résumé details (spec 020): what Job Catcher fills "enter your résumé
 * again" pages with — jobs, schools, skills, certifications, websites. Read
 * from each résumé file with no AI, so the user checks and fixes them here.
 */
export function ResumeDetailsCard() {
  const { data: resumes = [], isLoading } = useResumes();
  const [resumeId, setResumeId] = useState<string>("");
  useEffect(() => {
    if (!resumeId && resumes.length) setResumeId((resumes.find((r) => r.is_active) || resumes[0]).id);
  }, [resumes, resumeId]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileText className="h-5 w-5" aria-hidden />
          Your résumé details
        </CardTitle>
        <CardDescription>
          Job Catcher fills job, school and skills sections from these. Check them: they're read from your
          résumé file and may need a fix.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {isLoading ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />
        ) : !resumes.length ? (
          <p className="text-sm text-muted-foreground">Upload a résumé in Me › Résumés first; its details show up here.</p>
        ) : (
          <>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Résumé
              <select className={nativeSelect} aria-label="Résumé" value={resumeId} onChange={(e) => setResumeId(e.target.value)}>
                {resumes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.filename}
                    {r.is_active ? " (your usual one)" : ""}
                  </option>
                ))}
              </select>
            </label>
            {resumeId && <DetailsEditor key={resumeId} resumeId={resumeId} />}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function DetailsEditor({ resumeId }: { resumeId: string }) {
  const { data, isLoading } = useResumeDetails(resumeId);
  const save = useSaveResumeDetails(resumeId);
  const reread = useReadResume(resumeId);
  const [draft, setDraft] = useState<ResumeDetails>(EMPTY);
  const [skills, setSkills] = useState("");
  const [certs, setCerts] = useState("");
  const [sites, setSites] = useState("");
  const [saved, setSaved] = useState(false);
  // Date boxes that can't be saved as typed, by box: why (spec 056 D1).
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [blocked, setBlocked] = useState(false);
  // Bumped when an entry is removed: the boxes below it start over from what's kept.
  const [layout, setLayout] = useState(0);
  const onProblem = useCallback((box: string, why: string | null) => {
    setProblems((p) => {
      if ((p[box] ?? null) === why) return p;
      const next = { ...p };
      if (why) next[box] = why;
      else delete next[box];
      return next;
    });
  }, []);

  useEffect(() => {
    if (!data) return;
    setDraft({ work: data.work, education: data.education, skills: data.skills, certifications: data.certifications, websites: data.websites });
    setSkills(data.skills.join("\n"));
    setCerts(data.certifications.join("\n"));
    setSites(data.websites.join("\n"));
  }, [data]);

  const payload: ResumeDetails = { ...draft, skills: lines(skills), certifications: lines(certs), websites: lines(sites) };
  // Typed but not saved: said beside Save, and asked about before a reload.
  const unsaved =
    !!data &&
    JSON.stringify(payload) !==
      JSON.stringify({ work: data.work, education: data.education, skills: data.skills, certifications: data.certifications, websites: data.websites });
  useWarnBeforeLeave(unsaved || Object.keys(problems).length > 0);
  // On Me › Résumés: the page's one Save bar saves it (spec 061 FR-012).
  const scoped = useSavePart({
    dirty: unsaved || Object.keys(problems).length > 0,
    discard: () => {
      if (!data) return;
      setDraft({ work: data.work, education: data.education, skills: data.skills, certifications: data.certifications, websites: data.websites });
      setSkills(data.skills.join("\n"));
      setCerts(data.certifications.join("\n"));
      setSites(data.websites.join("\n"));
      setBlocked(false);
      setLayout((n) => n + 1);
    },
    save: async () => {
      if (Object.keys(problems).length) {
        setBlocked(true);
        throw new Error("Fix the dates in red first.");
      }
      setBlocked(false);
      await save.mutateAsync(payload);
    },
  });

  if (isLoading || !data) return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading details" />;

  const setJob = (i: number, patch: Partial<WorkEntry>) => {
    setSaved(false);
    setDraft((d) => ({ ...d, work: d.work.map((j, k) => (k === i ? { ...j, ...patch } : j)) }));
  };
  const setSchool = (i: number, patch: Partial<SchoolEntry>) => {
    setSaved(false);
    setDraft((d) => ({ ...d, education: d.education.map((s, k) => (k === i ? { ...s, ...patch } : s)) }));
  };
  const remove = (part: "work" | "education", i: number) => {
    setSaved(false);
    setDraft((d) => ({ ...d, [part]: (d[part] as unknown[]).filter((_, k) => k !== i) }));
    setLayout((n) => n + 1);
  };
  const problemCount = Object.keys(problems).length;

  async function onSave() {
    setSaved(false);
    // Never save with a box quietly emptied: say which ones to fix.
    if (problemCount) {
      setBlocked(true);
      return;
    }
    setBlocked(false);
    await save.mutateAsync(payload);
    setSaved(true);
  }

  return (
    <div className="flex flex-col gap-4">
      {!data.read && (
        <p className="rounded-md bg-needs-soft p-3 text-sm text-needs">
          This résumé hasn't been read yet. Press Read my résumé, or type your details in.
        </p>
      )}
      {data.read && <p className="text-sm text-muted-foreground">Check these: read from your résumé.</p>}

      <section aria-label="Jobs" className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">Jobs</h3>
        {draft.work.map((j, i) => (
          <fieldset key={`${layout}-${i}`} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
            <legend className="px-1 text-xs text-muted-foreground">Job {i + 1}</legend>
            <Input aria-label={`Job ${i + 1} title`} placeholder="Job title" value={j.title} onChange={(e) => setJob(i, { title: e.target.value })} />
            <Input aria-label={`Job ${i + 1} company`} placeholder="Company" value={j.company} onChange={(e) => setJob(i, { company: e.target.value })} />
            <Input aria-label={`Job ${i + 1} location`} placeholder="City, State" value={j.location} onChange={(e) => setJob(i, { location: e.target.value })} />
            <div className="grid grid-cols-4 gap-2">
              <DateBox kind="month" aria-label={`Job ${i + 1} start month`} placeholder="MM" inputMode="numeric" value={j.start_month} onValue={(v) => setJob(i, { start_month: v })} onProblem={onProblem} />
              <DateBox kind="year" aria-label={`Job ${i + 1} start year`} placeholder="YYYY" inputMode="numeric" value={j.start_year} onValue={(v) => setJob(i, { start_year: v })} onProblem={onProblem} />
              <DateBox kind="month" aria-label={`Job ${i + 1} end month`} placeholder="MM" inputMode="numeric" disabled={j.current} value={j.end_month} onValue={(v) => setJob(i, { end_month: v })} onProblem={onProblem} />
              <DateBox kind="year" aria-label={`Job ${i + 1} end year`} placeholder="YYYY" inputMode="numeric" disabled={j.current} value={j.end_year} onValue={(v) => setJob(i, { end_year: v })} onProblem={onProblem} />
            </div>
            <DateProblems problems={problems} entry={`Job ${i + 1}`} />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={j.current} onChange={(e) => setJob(i, { current: e.target.checked, ...(e.target.checked ? { end_month: null, end_year: null } : {}) })} />
              I work here now
            </label>
            <Button type="button" variant="ghost" size="sm" className="justify-self-end" aria-label={`Remove job ${i + 1}`} onClick={() => remove("work", i)}>
              <Trash2 className="h-4 w-4" /> Remove
            </Button>
            <Textarea className="sm:col-span-2" rows={3} aria-label={`Job ${i + 1} description`} placeholder="What you did" value={j.description} onChange={(e) => setJob(i, { description: e.target.value })} />
          </fieldset>
        ))}
        <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => {
            setSaved(false);
            setDraft((d) => ({ ...d, work: [...d.work, NEW_JOB] }));
          }}>
          <Plus className="h-4 w-4" /> Add a job
        </Button>
      </section>

      <section aria-label="Schools" className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">Schools</h3>
        {draft.education.map((s, i) => (
          <fieldset key={`${layout}-${i}`} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
            <legend className="px-1 text-xs text-muted-foreground">School {i + 1}</legend>
            <Input aria-label={`School ${i + 1} name`} placeholder="School" value={s.school} onChange={(e) => setSchool(i, { school: e.target.value })} />
            <Input aria-label={`School ${i + 1} degree`} placeholder="Degree" value={s.degree} onChange={(e) => setSchool(i, { degree: e.target.value })} />
            <Input aria-label={`School ${i + 1} field`} placeholder="Field of study" value={s.field_of_study} onChange={(e) => setSchool(i, { field_of_study: e.target.value })} />
            {/* Months too (spec 044): forms ask "Start Date Month" for a school. */}
            <div className="grid grid-cols-4 gap-2">
              <DateBox kind="month" aria-label={`School ${i + 1} start month`} placeholder="MM" inputMode="numeric" value={s.start_month ?? null} onValue={(v) => setSchool(i, { start_month: v })} onProblem={onProblem} />
              <DateBox kind="year" aria-label={`School ${i + 1} start year`} placeholder="From (YYYY)" inputMode="numeric" value={s.start_year} onValue={(v) => setSchool(i, { start_year: v })} onProblem={onProblem} />
              <DateBox kind="month" aria-label={`School ${i + 1} end month`} placeholder="MM" inputMode="numeric" value={s.end_month ?? null} onValue={(v) => setSchool(i, { end_month: v })} onProblem={onProblem} />
              <DateBox kind="year" aria-label={`School ${i + 1} end year`} placeholder="To (YYYY)" inputMode="numeric" value={s.end_year} onValue={(v) => setSchool(i, { end_year: v })} onProblem={onProblem} />
            </div>
            <DateProblems problems={problems} entry={`School ${i + 1}`} />
            <Button type="button" variant="ghost" size="sm" className="justify-self-end sm:col-span-2" aria-label={`Remove school ${i + 1}`} onClick={() => remove("education", i)}>
              <Trash2 className="h-4 w-4" /> Remove
            </Button>
          </fieldset>
        ))}
        <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => {
            setSaved(false);
            setDraft((d) => ({ ...d, education: [...d.education, NEW_SCHOOL] }));
          }}>
          <Plus className="h-4 w-4" /> Add a school
        </Button>
      </section>

      <label className="flex flex-col gap-1 text-sm font-semibold">
        Skills <span className="text-xs font-normal text-muted-foreground">One per line</span>
        <Textarea rows={5} aria-label="Skills" value={skills} onChange={(e) => {
          setSaved(false);
          setSkills(e.target.value);
        }} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Certifications <span className="text-xs font-normal text-muted-foreground">One per line</span>
        <Textarea rows={3} aria-label="Certifications" value={certs} onChange={(e) => setCerts(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Websites <span className="text-xs font-normal text-muted-foreground">One per line (LinkedIn, GitHub, portfolio)</span>
        <Textarea rows={3} aria-label="Websites" value={sites} onChange={(e) => setSites(e.target.value)} />
      </label>

      {blocked && problemCount > 0 && (
        <p role="alert" className="text-sm text-destructive">
          Not saved: fix the {problemCount === 1 ? "date" : `${problemCount} dates`} in red first.
        </p>
      )}
      {(save.isError || reread.isError) && (
        <p className="text-sm text-destructive">
          {save.isError ? "Couldn't save that. Check the dates and links, then try again." : "Couldn't read the résumé. Try again later."}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {!scoped && (
          <Button type="button" onClick={onSave} disabled={save.isPending}>
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : saved && !unsaved ? <Check className="h-4 w-4" /> : null}
            {saved && !unsaved ? "Saved" : "Save details"}
          </Button>
        )}
        <Button type="button" variant="outline" disabled={reread.isPending} onClick={() => reread.mutate()}>
          {reread.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Read my résumé
        </Button>
      </div>
      {!scoped && unsaved && !save.isPending && (
        <p role="status" className="text-xs font-medium text-needs">
          You have changes here that aren't saved yet. Press Save details.
        </p>
      )}
      <p className="text-xs text-muted-foreground">Read my résumé replaces what's above with a fresh reading of the file.</p>
    </div>
  );
}
