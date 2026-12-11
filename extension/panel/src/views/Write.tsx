// "Write": a cover letter or a tailored résumé for one saved job, by the app's
// free AI (only while it's on), by the user's own Claude (we build the prompt;
// they paste the answer back), or a cover letter by the user themself (spec
// 041, no AI). A cover letter saved here is the job's letter, so its
// application gets it; a tailored résumé is uploaded by the next Autofill.
//
// Which job (spec 041): ONE `jobId`. An explicit ask ("Write one", "Write for
// this job", the user's own pick here) always switches to its job; following
// the tab beside the panel never moves away from work in progress or a job
// asked for. What's typed or pasted is kept per job, and a reply that comes
// back after the job changed is never shown under the new one.
import * as React from "react";
import { Bot, CheckCircle2, ClipboardCopy, Download, ExternalLink, FileText, Mail, PenLine, RotateCw, Save, Sparkles, User, Wand2 } from "lucide-react";
import { Alert, Button, Card, Field, InfoBubble, Muted, SectionTitle, Segmented, Select, Textarea } from "@/ui";
import { HELP } from "@/lib/help";
import { appUrl, copyText, hasClaudeTab, openClaude, openClaudeProject, pdfBlobUrl, send } from "@/lib/chrome";
import { downloadFilename } from "@/lib/context";
import { usePanel } from "@/lib/store";
import { BOOST_OFF, BOOST_REFUSED, boostUrl, buildResumeUrl, defaultEngine, enginesFor, freeAiState, letterProblems, type DocType, type Engine, type FreeAi } from "@/lib/write";

type Note = { tone: "info" | "success" | "warning" | "error"; text: string };
type Letter = { text: string; edited: boolean };

const LETTER_SAVED = "Saved as this job's cover letter. It goes in the next time you fill this job's application.";

/**
 * An explicit ask to write for a job, from This page (`n` counts the asks):
 * "Write for this job", or "Write one" for a cover-letter box (`own`: the
 * user's own letter).
 */
export type WriteAsk = { job: string; own: boolean; n: number } | null;

/** "IT Support Technician at Acme". */
const nameOf = (job: { title: string; company: string } | null) => (job ? [job.title, job.company].filter(Boolean).join(" at ") : "this job");

/**
 * `preferJob`: the job the tab beside the panel is about (followed only
 * while nothing is in progress and no job was asked for); `ask`: an explicit
 * ask, which always switches; `shown`: the Write view is open (a job's letter
 * is only loaded then).
 */
export function Write({ preferJob, ask = null, shown = true }: { preferJob: string | null; ask?: WriteAsk; shown?: boolean }) {
  const { saved, signedOut, claudeUrl, reloadSaved } = usePanel();
  const jobs = saved.jobs.filter((j) => j.job_listing_id);
  const [jobId, setJobId] = React.useState(preferJob || "");
  const [docType, setDocType] = React.useState<DocType>("cover_letter");
  // Null until the background says: the free AI is never offered unknown.
  // "locked": on, but this person's Smart boost is off (069 C).
  const [free, setFree] = React.useState<FreeAi | null>(null);
  const aiWriting = free === null ? null : free !== "paused";
  // The way the user picked (null: the default for what can work now).
  const [picked, setEngine] = React.useState<Engine | null>(null);
  // Per job: the letter in the "Myself" editor (loaded, or typed: `edited`),
  // and Claude's pasted answer.
  const [letters, setLetters] = React.useState<Record<string, Letter>>({});
  const [pastes, setPastes] = React.useState<Record<string, string>>({});
  // A job asked for explicitly stays the job until the user changes it here,
  // the kind of document changes, or its letter is saved.
  const [held, setHeld] = React.useState(false);
  // The text the user was warned about (a [placeholder]…): saved as it is on the next press.
  const [warned, setWarned] = React.useState<string | null>(null);
  // The tailored résumé (its document) just made the job's own.
  const [usedAs, setUsedAs] = React.useState<string | null>(null);
  // Claude's answer the user was told would replace their typed letter.
  const [replacing, setReplacing] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"write" | "save" | "pdf" | null>(null);
  const [note, setNote] = React.useState<Note | null>(null);
  // The current job's output, never another's (cleared on every switch).
  const [output, setOutput] = React.useState("");
  const [docId, setDocId] = React.useState<string | null>(null);
  const [prompt, setPrompt] = React.useState("");
  const [bridgeResumeId, setBridgeResumeId] = React.useState<string | null>(null);
  const [resumeFilename, setResumeFilename] = React.useState("");
  const [copied, setCopied] = React.useState<"prompt" | "output" | "failed" | null>(null);
  const outputRef = React.useRef<HTMLTextAreaElement>(null);
  // What's on screen now: a reply for another job or kind is dropped.
  const now = React.useRef({ jobId, docType });
  now.current = { jobId, docType };
  const stillOn = (at: { jobId: string; docType: DocType }) => now.current.jobId === at.jobId && now.current.docType === at.docType;

  // Asked again each time Write opens: the switches can change meanwhile
  // (the background reads them from the server first, 069 C). A warning
  // left from the last visit ("Turn on Smart boost first") is never shown
  // as if it were about now.
  const checkOptions = React.useCallback(async () => {
    const r = await send({ type: "getWriteOptions" });
    return freeAiState({ aiWriting: r?.aiWriting === true, smartBoost: r?.smartBoost === true });
  }, []);
  React.useEffect(() => {
    if (!shown) return;
    let live = true;
    setNote((n) => (n && (n.tone === "warning" || n.tone === "error") ? null : n));
    checkOptions().then((f) => live && setFree(f));
    return () => {
      live = false;
    };
  }, [shown, checkOptions]);

  // Only a way that can work: the free AI while it and Smart boost are on,
  // "Myself" for letters. A locked free AI is shown, turned off (069 C).
  const engines = enginesFor(docType, free === "ready");
  const engine: Engine = picked && engines.includes(picked) ? picked : defaultEngine(engines);

  const job = jobs.find((j) => j.job_listing_id === jobId) || null;
  const letterId = job?.cover_letter_id || null;
  const mine = letters[jobId];
  const pasted = pastes[jobId] || "";
  const hasWork = (id: string) => !!letters[id]?.edited || !!pastes[id]?.trim() || (id === jobId && (!!output || !!prompt));

  /** The one way the job changes: the last job's output goes, its typed work stays. */
  function switchTo(next: string, hold: boolean) {
    setHeld(hold);
    if (next === jobId) return;
    setJobId(next);
    clearOutput();
    // A loaded letter nobody typed in is loaded fresh next time.
    setLetters((all) => Object.fromEntries(Object.entries(all).filter(([, l]) => l.edited)));
  }

  function clearOutput() {
    setOutput("");
    setDocId(null);
    setPrompt("");
    setNote(null);
    setWarned(null);
    setUsedAs(null);
  }

  // An explicit ask always switches (never mid-save: then it says so).
  React.useEffect(() => {
    if (!ask) return;
    if (busy) {
      // Already this job, and nothing else to change: nothing to wait for.
      if (ask.job === jobId && !(ask.own && docType !== "cover_letter")) return;
      const asked = jobs.find((j) => j.job_listing_id === ask.job) || null;
      setNote({ tone: "warning", text: `Wait for this to finish, then press "${ask.own ? "Write one" : "Write for this job"}" again for ${nameOf(asked)}.` });
      return;
    }
    switchTo(ask.job, true);
    if (ask.own) {
      // Another kind of document: the last one's output goes too.
      if (docType !== "cover_letter") clearOutput();
      setDocType("cover_letter");
      setEngine("self");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask?.n]);

  // The tab beside the panel: followed only while nothing is in progress here
  // and no job was asked for.
  React.useEffect(() => {
    if (preferJob && !held && !busy && !hasWork(jobId) && jobs.some((j) => j.job_listing_id === preferJob)) switchTo(preferJob, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferJob]);

  // Default to the first saved job; a job that's gone lets go of the hold.
  React.useEffect(() => {
    if (!jobs.length) return;
    if (jobId && jobs.some((j) => j.job_listing_id === jobId)) return;
    // The tab's job when it's saved (the list often comes after the tab), else the first.
    switchTo(preferJob && jobs.some((j) => j.job_listing_id === preferJob) ? preferJob : jobs[0].job_listing_id, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs, jobId]);

  // "Myself": the job's letter, to change, or a new one.
  React.useEffect(() => {
    if (!shown || aiWriting === null || engine !== "self" || docType !== "cover_letter" || !jobId || mine) return;
    if (!letterId) {
      setLetters((all) => (all[jobId] ? all : { ...all, [jobId]: { text: "", edited: false } }));
      return;
    }
    let live = true;
    const forJob = jobId;
    send({ type: "getJobLetter", letterId }).then((r) => {
      if (!live) return;
      setLetters((all) => (all[forJob] ? all : { ...all, [forJob]: { text: r?.ok && typeof r.text === "string" ? r.text : "", edited: false } }));
      if (!r?.ok) setNote({ tone: "warning", text: "Couldn't load this job's letter. Write a new one, or try again later." });
    });
    return () => {
      live = false;
    };
  }, [shown, aiWriting, engine, docType, jobId, letterId, mine]);

  // The PDF is the last SAVED letter: unsaved changes go in it once saved.
  const savedLetterId = engine === "self" && docType === "cover_letter" ? docId || letterId : null;
  const pdfWhy = React.useId();

  /**
   * A tailored résumé becomes ITS job's own résumé (spec 041): Job Catcher
   * uploads it on that job's application (or offers it where the job is only
   * suggested), and nowhere else. It opens for a look.
   */
  async function useAsJobResume(id: string | null, forJob: typeof job, at: { jobId: string; docType: DocType }) {
    if (!id || !forJob) return;
    setBusy("save");
    const res = await send({ type: "useResumeForJob", savedJobId: forJob.id, docId: id });
    setBusy(null);
    if (res?.ok) reloadSaved();
    if (!stillOn(at)) return;
    if (!res?.ok) return failed(res, "Couldn't use it for this job. Try again.");
    setUsedAs(id);
    setNote({ tone: "success", text: `Now ${nameOf(forJob)}'s résumé: Job Catcher uploads it on this job's application, and only there.` });
    const pdf = await send({ type: "getDocumentPdf", docId: id });
    if (pdf?.ok && pdf.b64) {
      const url = pdfBlobUrl(pdf.b64);
      chrome.tabs.create({ url });
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
  }

  const failed = (res: { error?: string } | null, fallback: string) => {
    if (res?.error === "NOT_SIGNED_IN") return signedOut();
    if (res?.error === "NO_RESUME") return setNote({ tone: "warning", text: "Upload a résumé in Job Enhancer (AI Apply) first." });
    setNote({ tone: "error", text: res?.error || fallback });
  };

  async function writeWithAi() {
    const at = { jobId, docType };
    setBusy("write");
    setNote({ tone: "info", text: "Writing with AI, about 15 seconds…" });
    const res = await send({ type: "generateDocument", job_listing_id: at.jobId, docType: at.docType });
    setBusy(null);
    if (!stillOn(at)) return;
    // Smart boost was turned off since Write opened: the AI choice turns off
    // too, saying how to turn it back on (069 C), never a bare error.
    if (!res?.ok && BOOST_REFUSED.test(res?.error || "")) {
      setNote(null);
      setFree(await checkOptions().then((f) => (f === "ready" ? "locked" : f)));
      return;
    }
    if (!res?.ok || !res.content) return failed(res, "Couldn't write it. Try again.");
    setOutput(res.content);
    setDocId(res.docId || null);
    if (res.resumeFilename) setResumeFilename(res.resumeFilename);
    if (at.docType === "resume") {
      setNote({ tone: "success", text: `Done. Read it, then press "Use as ${nameOf(job)}'s résumé" to send it with this job's application.` });
    } else {
      setNote({ tone: "success", text: "Done. Copy it into the application." });
    }
  }

  async function draftWithClaude() {
    const at = { jobId, docType };
    setBusy("write");
    setNote({ tone: "info", text: "Building your prompt…" });
    const res = await send({ type: "buildPrompt", job_listing_id: at.jobId, docType: at.docType });
    setBusy(null);
    if (!stillOn(at)) return;
    if (!res?.ok || !res.prompt) return failed(res, "Couldn't build the prompt. Try again.");
    setPrompt(res.prompt);
    setBridgeResumeId(res.resumeId || null);
    if (res.resumeFilename) setResumeFilename(res.resumeFilename);
    await copyText(res.prompt);
    // Résumé: always your Claude Project. Cover letter: stay in the chat you're in.
    const how = at.docType === "resume" ? await openClaudeProject(claudeUrl) : (await hasClaudeTab()) ? "copied" : await openClaude(claudeUrl);
    if (!stillOn(at)) return;
    setNote({
      tone: "success",
      text:
        how === "copied"
          ? "Prompt copied. Paste it in your Claude chat, then paste Claude's answer below."
          : "Prompt copied and Claude is open. Paste it there, then paste Claude's answer below.",
    });
  }

  /**
   * The letter goes onto real applications: a [placeholder] or an AI's note
   * is said first. Saved as the job's letter (spec 041), for the job it was
   * written for, whatever is on screen when the reply comes back.
   */
  async function saveText(text: string) {
    if (!job) return;
    const problems = letterProblems(text, {
      company: job.company,
      others: jobs.filter((j) => j.job_listing_id !== jobId).map((j) => j.company),
    });
    if (problems.length && warned !== text) {
      setWarned(text);
      return setNote({ tone: "warning", text: `${problems.join(" ")} Fix it, or press Save anyway.` });
    }
    const at = { jobId, docType };
    const savedJob = job.id;
    setBusy("save");
    const res = await send({ type: "writeOwnLetter", savedJobId: savedJob, text });
    setBusy(null);
    const id = res?.ok && typeof res.docId === "string" ? res.docId : null;
    if (id) {
      // Saved: it's the job's letter (This page and the jobs list hear of it),
      // nothing unsaved is left, and the tab can be followed again.
      setLetters((all) => ({ ...all, [at.jobId]: { text, edited: false } }));
      setPastes((all) => ({ ...all, [at.jobId]: "" }));
      reloadSaved();
    }
    if (!stillOn(at)) return;
    if (!id) return failed(res, "Couldn't save it. Try again.");
    setHeld(false);
    setWarned(null);
    setDocId(id);
    setNote({ tone: "success", text: LETTER_SAVED });
  }

  async function saveMine() {
    const text = mine?.text.trim() || "";
    if (!text) return setNote({ tone: "warning", text: "Write your letter first." });
    await saveText(text);
  }

  async function saveClaudeAnswer() {
    const content = pasted.trim();
    if (!content) return setNote({ tone: "warning", text: "Paste Claude's answer first." });
    if (docType === "cover_letter") {
      // Over a letter typed for this job and not saved: asked first.
      const typed = mine?.edited ? mine.text.trim() : "";
      if (typed && typed !== content && replacing !== content) {
        setReplacing(content);
        return setNote({ tone: "warning", text: `This takes the place of the letter you typed for ${nameOf(job)}. Press again to use Claude's.` });
      }
      setReplacing(null);
      // Into the letter editor, where it can be changed and saved again.
      setEngine("self");
      setLetters((all) => ({ ...all, [jobId]: { text: content, edited: true } }));
      setPastes((all) => ({ ...all, [jobId]: "" }));
      setPrompt("");
      return saveText(content);
    }
    const at = { jobId, docType };
    const forJob = job;
    setBusy("save");
    const res = await send({ type: "saveManualDocument", job_listing_id: at.jobId, docType: at.docType, content, resume_id: bridgeResumeId });
    setBusy(null);
    if (res?.ok) setPastes((all) => ({ ...all, [at.jobId]: "" }));
    if (!stillOn(at)) return;
    if (!res?.ok) return failed(res, "Couldn't save it. Try again.");
    setDocId(res.docId || null);
    setOutput(content);
    setPrompt("");
    await useAsJobResume(res.docId || null, forJob, at);
  }

  async function downloadPdf(id: string | null) {
    if (!id) return;
    const at = { jobId, docType };
    setBusy("pdf");
    const res = await send({ type: "getDocumentPdf", docId: id });
    setBusy(null);
    if (!stillOn(at)) return;
    if (!res?.ok || !res.b64) return setNote({ tone: "error", text: "Couldn't make the PDF. Try again." });
    const url = pdfBlobUrl(res.b64);
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadFilename(resumeFilename, at.docType);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function copy(what: "prompt" | "output") {
    const ok = await copyText(what === "prompt" ? prompt : output);
    if (!ok && what === "output") outputRef.current?.select(); // so Ctrl+C works
    setCopied(ok ? what : "failed");
    setTimeout(() => setCopied(null), 2200);
  }

  if (!saved.loaded && saved.error) {
    return (
      <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
        <SectionTitle>Your jobs didn't load</SectionTitle>
        <Muted>Open My Jobs and press Retry, then come back here.</Muted>
      </div>
    );
  }

  if (saved.loaded && !jobs.length) {
    return (
      <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
        <SectionTitle>Save a job first</SectionTitle>
        <Muted>Then write a cover letter or a tailored résumé for it here.</Muted>
      </div>
    );
  }

  const what = docType === "resume" ? "résumé" : "cover letter";
  const buildUrl = buildResumeUrl(appUrl(), jobId);
  const name = nameOf(job);
  const myText = mine?.text.trim() || "";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1">
        <SectionTitle>Write for a job</SectionTitle>
        <InfoBubble help={HELP.writeForJob} />
      </div>
      <Card className="flex flex-col gap-3">
        <Field label="Job">
          {(id) => (
            <Select id={id} value={jobId} disabled={!!busy} onChange={(e) => switchTo(e.target.value, false)}>
              {jobs.map((j) => (
                <option key={j.job_listing_id} value={j.job_listing_id}>
                  {[j.title, j.company].filter(Boolean).join(" · ")}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Segmented
          label="What to write"
          disabled={!!busy}
          value={docType}
          onChange={(v) => { setDocType(v); setHeld(false); clearOutput(); }}
          options={[
            { value: "cover_letter", label: "Cover letter", icon: <Mail /> },
            { value: "resume", label: "Tailored résumé", icon: <FileText /> },
          ]}
        />
        {aiWriting === null ? (
          <Muted>Loading…</Muted>
        ) : (
          <>
            <Segmented
              label="Who writes it"
              disabled={!!busy}
              value={engine}
              onChange={(v) => { setEngine(v); clearOutput(); }}
              options={[...(free === "locked" ? (["nvidia"] as const) : []), ...engines].map((e) =>
                e === "nvidia"
                  ? { value: e, label: "Free AI", icon: <Bot />, disabled: free !== "ready" }
                  : e === "claude"
                    ? { value: e, label: "My Claude", icon: <Sparkles /> }
                    : { value: e, label: "Myself", icon: <User /> },
              )}
            />
            {free === "locked" && (
              // Smart boost is off for this person (069 C): the AI choice is off, and says how to turn it on.
              <p className="text-xs text-muted-foreground" data-testid="boost-off">
                Free AI: {BOOST_OFF}{" "}
                <button type="button" className="cursor-pointer font-medium text-foreground underline underline-offset-2" onClick={() => chrome.tabs.create({ url: boostUrl(appUrl()) })}>
                  Open Smart boost
                </button>
              </p>
            )}
            {engine === "self" ? (
              <Muted>{letterId ? "This job's letter is below: change it and save, or write a new one." : "Type or paste your letter. Your name and contact go on top by themselves."}</Muted>
            ) : (
              <>
                <Button onClick={engine === "claude" ? draftWithClaude : writeWithAi} busy={busy === "write"} disabled={!jobId} className="w-full">
                  {busy !== "write" && (engine === "claude" ? <Sparkles /> : <PenLine />)}
                  {engine === "claude" ? `Draft my ${what} with Claude` : `Write my ${what}`}
                </Button>
                {engine === "claude" && <Muted>Uses your own Claude: we copy the prompt, you paste Claude's answer back here.</Muted>}
              </>
            )}
            {aiWriting === false && <Muted>The free AI writer is paused for now.</Muted>}
          </>
        )}
        {docType === "resume" && buildUrl && (
          // No AI: the app picks your own lines for this job (spec 047 B).
          <Button variant="link" className="self-start" onClick={() => chrome.tabs.create({ url: buildUrl })}>
            <Wand2 />
            Build my résumé from my own lines
            <ExternalLink />
          </Button>
        )}
      </Card>

      {note && <Alert tone={note.tone}>{note.text}</Alert>}

      {aiWriting !== null && engine === "self" && docType === "cover_letter" && (
        <Card className="flex flex-col gap-2.5">
          <SectionTitle className="text-sm">Your cover letter</SectionTitle>
          <JobFor job={job} />
          <Textarea
            aria-label="Your cover letter"
            rows={10}
            placeholder={!mine ? "Loading…" : "Type or paste your cover letter."}
            disabled={!mine}
            value={mine?.text || ""}
            onChange={(e) => {
              const text = e.target.value;
              setLetters((all) => ({ ...all, [jobId]: { text, edited: true } }));
            }}
          />
          <div className="flex flex-wrap gap-2">
            {/* The job is in the button: a wrong one shows at the moment of saving. */}
            <Button onClick={saveMine} busy={busy === "save"} disabled={!job || !myText} className="h-auto flex-1 whitespace-normal py-2">
              {busy !== "save" && <Save />}
              {warned !== null && warned === myText ? `Save anyway as ${name}'s letter` : `Save as ${name}'s letter`}
            </Button>
            <Button
              variant="outline"
              onClick={() => downloadPdf(savedLetterId)}
              busy={busy === "pdf"}
              disabled={!savedLetterId}
              aria-describedby={!savedLetterId || mine?.edited ? pdfWhy : undefined}
            >
              {busy !== "pdf" && <Download />}PDF
            </Button>
          </div>
          {/* What the PDF is, in plain sight (spec 050): never a hover-only tip. */}
          {(!savedLetterId || mine?.edited) && (
            <Muted id={pdfWhy} data-testid="pdf-why">
              {savedLetterId ? "Save to update the PDF." : "Save the letter first: the PDF is the saved letter."}
            </Muted>
          )}
        </Card>
      )}

      {aiWriting !== null && engine === "claude" && !output && (
        <Card className="flex flex-col gap-2.5">
          <SectionTitle className="text-sm">Claude's answer</SectionTitle>
          <JobFor job={job} />
          <Textarea
            aria-label="Claude's answer"
            rows={7}
            placeholder="Paste what Claude wrote, then save it to get a formatted PDF."
            value={pasted}
            onChange={(e) => {
              const text = e.target.value;
              setPastes((all) => ({ ...all, [jobId]: text }));
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button onClick={saveClaudeAnswer} busy={busy === "save"} disabled={!job} className="h-auto flex-1 whitespace-normal py-2">
              {busy !== "save" && <Save />}
              {docType === "cover_letter" ? `Save as ${name}'s letter` : `Save and use as ${name}'s résumé`}
            </Button>
            {prompt && (
              <Button variant="outline" onClick={() => copy("prompt")}>
                <ClipboardCopy />
                {copied === "prompt" ? "Copied" : copied === "failed" ? "Press Ctrl+C" : "Copy prompt"}
              </Button>
            )}
            <Button variant="ghost" onClick={() => openClaude(claudeUrl)}>
              <ExternalLink />
              Open Claude
            </Button>
          </div>
        </Card>
      )}

      {output && (
        <Card className="flex flex-col gap-2.5">
          <SectionTitle className="text-sm">Your {what}</SectionTitle>
          <Textarea ref={outputRef} aria-label={`Your ${what}`} rows={10} value={output} onChange={(e) => setOutput(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => copy("output")}>
              <ClipboardCopy />
              {copied === "output" ? "Copied" : copied === "failed" ? "Selected: press Ctrl+C" : "Copy"}
            </Button>
            <Button variant="outline" onClick={() => downloadPdf(docId)} busy={busy === "pdf"} disabled={!docId}>
              {busy !== "pdf" && <Download />}PDF
            </Button>
            <Button variant="ghost" onClick={engine === "claude" ? () => { setOutput(""); setDocId(null); } : writeWithAi} busy={busy === "write"}>
              {busy !== "write" && <RotateCw />}
              {engine === "claude" ? "Draft again" : "Write again"}
            </Button>
          </div>
          {/* A tailored résumé goes with its job only: the button names it. */}
          {docType === "resume" && docId && (
            usedAs === docId ? (
              <p className="flex items-center gap-1.5 text-xs text-done">
                <CheckCircle2 className="size-3.5" aria-hidden /> Now {name}'s résumé
              </p>
            ) : (
              <Button onClick={() => useAsJobResume(docId, job, { jobId, docType })} busy={busy === "save"} disabled={!job} className="h-auto w-full whitespace-normal py-2">
                {busy !== "save" && <FileText />}
                Use as {name}'s résumé
              </Button>
            )
          )}
        </Card>
      )}

    </div>
  );
}

/** Which job a letter is saved for, said where it's written. */
function JobFor({ job }: { job: { title: string; company: string } | null }) {
  if (!job) return null;
  return (
    <Muted>
      For <b className="text-foreground">{nameOf(job)}</b>
    </Muted>
  );
}
