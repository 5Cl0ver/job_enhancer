import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bot, Loader2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Page, Section } from "@/components/kit";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import { ResumeUpload } from "@/components/ai/ResumeUpload";
import { GeneratedDocViewer } from "@/components/ai/GeneratedDocViewer";
import { DocumentControls } from "@/components/ai/DocumentControls";
import { useResumes, useGenerateDocument, useGeneratedDocument } from "@/hooks/useAI";
import { useSavedJobs } from "@/hooks/useSavedJobs";
import type { GeneratedDocument } from "@/types/api";
import { InfoBubble } from "@/components/common/InfoBubble";
import { AllowanceNote } from "@/components/common/AllowanceNote";

// Radix <SelectItem> forbids an empty-string value, so the "no job" choice uses
// a sentinel that maps back to "" (which the API treats as no target job).
const NO_JOB = "none";

export default function AIApplyPage() {
  const [searchParams] = useSearchParams();
  const { data: resumes = [] } = useResumes();
  const { data: savedJobs = [] } = useSavedJobs();
  const generateDoc = useGenerateDocument();

  const activeResume = resumes.find((r) => r.is_active);
  // Preselect a job when arriving from a job's "Generate Documents" button
  // (/ai-apply?job=<job_listing_id>).
  const [selectedJobId, setSelectedJobId] = useState<string>(
    () => searchParams.get("job") ?? "",
  );
  const [resumeDocId, setResumeDocId] = useState<string | null>(null);
  const [coverDocId, setCoverDocId] = useState<string | null>(null);

  const { data: resumeDoc } = useGeneratedDocument(resumeDocId);
  const { data: coverDoc } = useGeneratedDocument(coverDocId);

  const isGenerating = generateDoc.isPending;

  const handleGenerate = async (type: "resume" | "cover_letter") => {
    if (!activeResume) return;
    generateDoc.mutate(
      {
        resume_id: activeResume.id,
        document_type: type,
        job_listing_id: selectedJobId || undefined,
      },
      {
        onSuccess: (doc: GeneratedDocument) => {
          if (type === "resume") setResumeDocId(doc.id);
          else setCoverDocId(doc.id);
        },
      },
    );
  };

  const hasAIError = generateDoc.isError;

  return (
    <Page
      barTitle
      title={
        <span className="inline-flex items-center gap-1">
          Tailored résumé and letter <InfoBubble topic="aiApply" />
        </span>
      }
      subtitle="Pick a job and get a résumé and cover letter written for it."
    >

      {hasAIError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            {/* Smart boost off (403), paused (503) or over today's allowance (429):
                the server's own plain words. */}
            {[403, 429, 503].includes((generateDoc.error as { status?: number } | null)?.status ?? 0) &&
            generateDoc.error?.message
              ? generateDoc.error.message
              : "AI service is temporarily unavailable. All other features remain accessible."}
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        {/* Left: Setup */}
        <div className="space-y-4">
          <Section label="Your résumé">
            <div className="rounded-card border bg-card p-4 md:p-5">
              <ResumeUpload showMain />
            </div>
          </Section>

          <Section label="For which job (optional)">
            <div>
              <Select
                value={selectedJobId || NO_JOB}
                onValueChange={(v) => setSelectedJobId(v === NO_JOB ? "" : v)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select a saved job…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_JOB}>No job selected</SelectItem>
                  {savedJobs.map((sj) => (
                    <SelectItem key={sj.job_listing_id} value={sj.job_listing_id}>
                      {sj.job_listing.title} — {sj.job_listing.company}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </Section>

          <div className="flex gap-3">
            <Button
              className="flex-1 gap-2"
              disabled={!activeResume || isGenerating}
              onClick={() => handleGenerate("resume")}
            >
              {isGenerating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Bot className="h-4 w-4" />
              )}
              Tailor résumé
            </Button>
            <Button
              variant="outline"
              className="flex-1 gap-2"
              disabled={!activeResume || isGenerating}
              onClick={() => handleGenerate("cover_letter")}
            >
              {isGenerating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Bot className="h-4 w-4" />
              )}
              Cover letter
            </Button>
          </div>

          <AllowanceNote kind="ai_document" />
          {!activeResume && (
            <p className="text-xs text-muted-foreground">
              Upload a résumé above to write one for a job.
            </p>
          )}
        </div>

        {/* Right: Documents */}
        <div className="space-y-4">
          {(resumeDoc || coverDoc) ? (
            <>
              <GeneratedDocViewer resumeDoc={resumeDoc} coverLetterDoc={coverDoc} />
              <Separator />
              {resumeDoc && (
                <DocumentControls
                  doc={resumeDoc}
                  onRegenerate={() => handleGenerate("resume")}
                  isRegenerating={isGenerating}
                />
              )}
              {coverDoc && !resumeDoc && (
                <DocumentControls
                  doc={coverDoc}
                  onRegenerate={() => handleGenerate("cover_letter")}
                  isRegenerating={isGenerating}
                />
              )}
            </>
          ) : (
            <div className="flex h-full min-h-[300px] items-center justify-center rounded-card border border-dashed">
              <div className="text-center text-muted-foreground">
                <Bot className="mx-auto mb-2 h-10 w-10 opacity-40" />
                <p className="text-sm">Generated documents will appear here</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </Page>
  );
}
