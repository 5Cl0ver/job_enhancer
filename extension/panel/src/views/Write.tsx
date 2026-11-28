// "Write": a cover letter or a tailored résumé for one saved job, by the app's
// free AI (only while it's on), by the user's own Claude (we build the prompt;
// they paste the answer back), or a cover letter by the user themself (spec
// 041, no AI). A cover letter saved here is the job's letter, so its
// application gets it; a tailored résumé is uploaded by the next Autofill.
import * as React from "react";
import { Bot, ClipboardCopy, Download, ExternalLink, FileText, Mail, Paperclip, PenLine, RotateCw, Save, Sparkles, User, X } from "lucide-react";
import { Alert, Button, Card, Field, InfoBubble, Muted, SectionTitle, Segmented, Select, Textarea } from "@/ui";
import { HELP } from "@/lib/help";
import { copyText, hasClaudeTab, openClaude, openClaudeProject, pdfBlobUrl, send } from "@/lib/chrome";
import { downloadFilename } from "@/lib/context";
import { usePanel } from "@/lib/store";
import { defaultEngine, enginesFor, letterProblems, type DocType, type Engine } from "@/lib/write";

type Note = { tone: "info" | "success" | "warning" | "error"; text: string };

const LETTER_SAVED = "Saved as this job's cover letter. It goes in the next time you fill this job's application.";

/** A cover-letter box in Needs you asked for the user's own letter for THIS job (`n` counts the asks). */
export type OwnLetter = { job: string; n: number } | null;

/**
 * `preferJob`: the job the tab beside the panel is about (or "Write for this
 * job"); `ownLetter`: a cover-letter box asked for the user's own letter for
 * its job, which Write then writes for, whatever was chosen before;
 * `shown`: the Write view is open (a job's letter is only loaded then).
 */
export function Write({ preferJob, ownLetter = null, shown = true }: { preferJob: string | null; ownLetter?: OwnLetter; shown?: boolean }) {
  const { saved, signedOut, claudeUrl, staged, setStaged, reloadSaved } = usePanel();
  const jobs = saved.jobs.filter((j) => j.job_listing_id);
  const [jobId, setJobId] = React.useState(preferJob || "");
  const [docType, setDocType] = React.useState<DocType>("cover_letter");
  // Null until the background says: the free AI is never offered unknown.
  const [aiWriting, setAiWriting] = React.useState<boolean | null>(null);
  // The way the user picked (null: the default for what can work now).
  const [picked, setEngine] = React.useState<Engine | null>(null);
  // "Myself": the letter being written, for one job; `edited` once typed in.
  const [mine, setMine] = React.useState<{ job: string; text: string; edited: boolean } | null>(null);
  // The text the user was warned about (a [placeholder]…): saved as it is on the next press.
  const [warned, setWarned] = React.useState<string | null>(null);
  // Unsaved letters by job: switching jobs (or "Write one" for another) never loses one.
  const drafts = React.useRef(new Map<string, string>());
  // "Write one" asked for a job: it stays the job until the user changes it (or
  // the kind of document) here, whatever tab is beside the panel.
  const [held, setHeld] = React.useState(false);
  const [busy, setBusy] = React.useState<"write" | "save" | "pdf" | null>(null);
  const [note, setNote] = React.useState<Note | null>(null);
  const [output, setOutput] = React.useState("");
  const [docId, setDocId] = React.useState<string | null>(null);
  const [prompt, setPrompt] = React.useState("");
  const [pasted, setPasted] = React.useState("");
  const [bridgeResumeId, setBridgeResumeId] = React.useState<string | null>(null);
  const [resumeFilename, setResumeFilename] = React.useState("");
  const [copied, setCopied] = React.useState<"prompt" | "output" | "failed" | null>(null);
  const outputRef = React.useRef<HTMLTextAreaElement>(null);

  // Asked again each time Write opens: the switch can change meanwhile.
  React.useEffect(() => {
    if (!shown) return;
    let live = true;
    send({ type: "getWriteOptions" }).then((r) => live && setAiWriting(r?.aiWriting === true));
    return () => {
      live = false;
    };
  }, [shown]);

  // Only a way that can work: the free AI while it's on, "Myself" for letters.
  const engines = enginesFor(docType, aiWriting === true);
  const engine: Engine = picked && engines.includes(picked) ? picked : defaultEngine(engines);

  // From a cover-letter box in Needs you: the user's own letter for THAT job.
  React.useEffect(() => {
    if (!ownLetter) return;
    setJobId(ownLetter.job);
    setHeld(true);
    setDocType("cover_letter");
    setEngine("self");
    reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownLetter?.n]);

  const job = jobs.find((j) => j.job_listing_id === jobId) || null;
  const letterId = job?.cover_letter_id || null;
  // "Myself": the job's letter, to change, or a new one.
  React.useEffect(() => {
    // A letter is for one job: another job's never shows (or saves) here.
    if (!shown || aiWriting === null || engine !== "self" || docType !== "cover_letter" || !jobId || mine?.job === jobId) return;
    setDocId(letterId);
    const draft = drafts.current.get(jobId);
    if (draft !== undefined) {
      setMine({ job: jobId, text: draft, edited: true });
      return;
    }
    setDocId(null);
    if (!letterId) {
      setMine({ job: jobId, text: "", edited: false });
      return;
    }
    setMine(null);
    let live = true;
    send({ type: "getJobLetter", letterId }).then((r) => {
      if (!live) return;
      setMine({ job: jobId, text: r?.ok && typeof r.text === "string" ? r.text : "", edited: false });
      if (r?.ok) setDocId(letterId);
      else setNote({ tone: "warning", text: "Couldn't load this job's letter. Write a new one, or try again later." });
    });
    return () => {
      live = false;
    };
  }, [shown, aiWriting, engine, docType, jobId, letterId, mine?.job]);

  // Default to the first saved job; keep the chosen one while it exists.
  React.useEffect(() => {
    if (!jobs.length) return;
    if (!jobId || !jobs.some((j) => j.job_listing_id === jobId)) setJobId(jobs[0].job_listing_id);
  }, [jobs, jobId]);

  // What's typed for a job is kept for it.
  React.useEffect(() => {
    if (mine?.edited) drafts.current.set(mine.job, mine.text);
  }, [mine]);

  // The job the tab beside the panel is about (or "Write for this job"):
  // follow it while nothing is being written for the job shown, and never
  // away from the job "Write one" asked for.
  React.useEffect(() => {
    if (preferJob && !held && !busy && !output && !prompt && !pasted.trim() && !mine?.edited && jobs.some((j) => j.job_listing_id === preferJob)) {
      setJobId(preferJob);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferJob]);

  // Output belongs to one kind of document and one engine.
  function reset() {
    setOutput("");
    setDocId(null);
    setPrompt("");
    setPasted("");
    setNote(null);
    setMine(null);
    setWarned(null);
  }

  async function stageAndPreview(id: string | null, filename: string) {
    if (!id) return;
    await setStaged(id, filename);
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
    setBusy("write");
    setNote({ tone: "info", text: "Writing with AI, about 15 seconds…" });
    const res = await send({ type: "generateDocument", job_listing_id: jobId, docType });
    setBusy(null);
    if (!res?.ok || !res.content) return failed(res, "Couldn't write it. Try again.");
    setOutput(res.content);
    setDocId(res.docId || null);
    const file = res.resumeFilename || resumeFilename;
    if (res.resumeFilename) setResumeFilename(res.resumeFilename);
    if (docType === "resume") {
      await stageAndPreview(res.docId || null, downloadFilename(file, docType));
      setNote({ tone: "success", text: "Done. It opened for a look, and your next Autofill uploads it." });
    } else {
      setNote({ tone: "success", text: "Done. Copy it into the application." });
    }
  }

  async function draftWithClaude() {
    setBusy("write");
    setNote({ tone: "info", text: "Building your prompt…" });
    const res = await send({ type: "buildPrompt", job_listing_id: jobId, docType });
    setBusy(null);
    if (!res?.ok || !res.prompt) return failed(res, "Couldn't build the prompt. Try again.");
    setPrompt(res.prompt);
    setBridgeResumeId(res.resumeId || null);
    if (res.resumeFilename) setResumeFilename(res.resumeFilename);
    await copyText(res.prompt);
    // Résumé: always your Claude Project. Cover letter: stay in the chat you're in.
    const how = docType === "resume" ? await openClaudeProject(claudeUrl) : (await hasClaudeTab()) ? "copied" : await openClaude(claudeUrl);
    setNote({
      tone: "success",
      text:
        how === "copied"
          ? "Prompt copied. Paste it in your Claude chat, then paste Claude's answer below."
          : "Prompt copied and Claude is open. Paste it there, then paste Claude's answer below.",
    });
  }

  /** A cover letter becomes the job's (spec 041): its application gets it. */
  async function saveLetter(text: string): Promise<string | null> {
    if (!job) return null;
    const res = await send({ type: "writeOwnLetter", savedJobId: job.id, text });
    if (!res?.ok) {
      failed(res, "Couldn't save it. Try again.");
      return null;
    }
    drafts.current.delete(job.job_listing_id);
    // This page and the jobs list know the job has its letter now.
    reloadSaved();
    return res.docId || null;
  }

  /** The letter goes onto real applications: a [placeholder] or an AI's note is said first. */
  async function saveText(text: string) {
    const problems = letterProblems(text);
    if (problems.length && warned !== text) {
      setWarned(text);
      return setNote({ tone: "warning", text: `${problems.join(" ")} Fix it, or press Save anyway.` });
    }
    setBusy("save");
    const id = await saveLetter(text);
    setBusy(null);
    if (!id) return;
    setWarned(null);
    setDocId(id);
    setNote({ tone: "success", text: LETTER_SAVED });
  }

  const myText = mine && mine.job === jobId ? mine.text.trim() : "";

  async function saveMine() {
    if (!myText) return setNote({ tone: "warning", text: "Write your letter first." });
    await saveText(myText);
  }

  async function saveClaudeAnswer() {
    const content = pasted.trim();
    if (!content) return setNote({ tone: "warning", text: "Paste Claude's answer first." });
    if (docType === "cover_letter") {
      // Into the letter editor, where it can be changed and saved again.
      setEngine("self");
      setMine({ job: jobId, text: content, edited: true });
      setPasted("");
      setPrompt("");
      return saveText(content);
    }
    setBusy("save");
    const res = await send({ type: "saveManualDocument", job_listing_id: jobId, docType, content, resume_id: bridgeResumeId });
    setBusy(null);
    if (!res?.ok) return failed(res, "Couldn't save it. Try again.");
    setDocId(res.docId || null);
    setOutput(content);
    setPasted("");
    setPrompt("");
    if (docType === "resume") {
      await stageAndPreview(res.docId || null, downloadFilename(resumeFilename, docType));
      setNote({ tone: "success", text: "Saved. It opened for a look, and your next Autofill uploads it." });
    } else {
      setNote({ tone: "success", text: "Saved. Copy it into the application." });
    }
  }

  async function downloadPdf() {
    if (!docId) return;
    setBusy("pdf");
    const res = await send({ type: "getDocumentPdf", docId });
    setBusy(null);
    if (!res?.ok || !res.b64) return setNote({ tone: "error", text: "Couldn't make the PDF. Try again." });
    const url = pdfBlobUrl(res.b64);
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadFilename(resumeFilename, docType);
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
        <Muted>Open My jobs and press Retry, then come back here.</Muted>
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
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1">
        <SectionTitle>Write for a job</SectionTitle>
        <InfoBubble help={HELP.writeForJob} />
      </div>
      <Card className="flex flex-col gap-3">
        <Field label="Job">
          {(id) => (
            <Select id={id} value={jobId} disabled={!!busy} onChange={(e) => { setJobId(e.target.value); setHeld(false); reset(); }}>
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
          onChange={(v) => { setDocType(v); setHeld(false); reset(); }}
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
              onChange={(v) => { setEngine(v); reset(); }}
              options={engines.map((e) =>
                e === "nvidia" ? { value: e, label: "Free AI", icon: <Bot /> } : e === "claude" ? { value: e, label: "My Claude", icon: <Sparkles /> } : { value: e, label: "Myself", icon: <User /> },
              )}
            />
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
      </Card>

      {note && <Alert tone={note.tone}>{note.text}</Alert>}

      {aiWriting !== null && engine === "self" && docType === "cover_letter" && (
        <Card className="flex flex-col gap-2.5">
          <SectionTitle className="text-sm">Your cover letter</SectionTitle>
          <JobFor job={job} />
          <Textarea
            aria-label="Your cover letter"
            rows={10}
            placeholder={mine?.job !== jobId ? "Loading…" : "Type or paste your cover letter."}
            disabled={mine?.job !== jobId}
            value={mine?.job === jobId ? mine.text : ""}
            onChange={(e) => setMine({ job: jobId, text: e.target.value, edited: true })}
          />
          <div className="flex flex-wrap gap-2">
            <Button onClick={saveMine} busy={busy === "save"} disabled={!job || !myText} className="flex-1">
              {busy !== "save" && <Save />}
              {warned !== null && warned === myText ? "Save anyway" : "Save for this job"}
            </Button>
            <Button variant="outline" onClick={downloadPdf} busy={busy === "pdf"} disabled={!docId}>
              {busy !== "pdf" && <Download />}PDF
            </Button>
          </div>
        </Card>
      )}

      {aiWriting !== null && engine === "claude" && !output && (
        <Card className="flex flex-col gap-2.5">
          <SectionTitle className="text-sm">Claude's answer</SectionTitle>
          <JobFor job={job} />
          <Textarea aria-label="Claude's answer" rows={7} placeholder="Paste what Claude wrote, then save it to get a formatted PDF." value={pasted} onChange={(e) => setPasted(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={saveClaudeAnswer} busy={busy === "save"} className="flex-1">
              {busy !== "save" && <Save />}Save and make PDF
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
            <Button variant="outline" onClick={downloadPdf} busy={busy === "pdf"} disabled={!docId}>
              {busy !== "pdf" && <Download />}PDF
            </Button>
            <Button variant="ghost" onClick={engine === "claude" ? () => { setOutput(""); setDocId(null); } : writeWithAi} busy={busy === "write"}>
              {busy !== "write" && <RotateCw />}
              {engine === "claude" ? "Draft again" : "Write again"}
            </Button>
          </div>
        </Card>
      )}

      {staged && (
        <div className="flex items-center gap-2 rounded-lg bg-primary/10 px-3 py-2 text-xs">
          <Paperclip className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1">
            <b className="break-all">{staged}</b> is uploaded by your next Autofill.
          </span>
          <Button variant="ghost" size="icon-sm" onClick={() => setStaged(null)} aria-label="Use my usual résumé instead" title="Use my usual résumé instead">
            <X />
          </Button>
        </div>
      )}
    </div>
  );
}

/** Which job a letter is saved for, said where it's written. */
function JobFor({ job }: { job: { title: string; company: string } | null }) {
  if (!job) return null;
  return (
    <Muted>
      For <b className="text-foreground">{[job.title, job.company].filter(Boolean).join(" at ")}</b>
    </Muted>
  );
}
