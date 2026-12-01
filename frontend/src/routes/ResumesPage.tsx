/**
 * Me → Résumés (spec 049): résumé types are edited here now, not inside Claude
 * Scout — bots and Claude's searches both use them. A temporary home until
 * spec 049 part F builds Me out.
 */
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { ResumeTypes } from "@/components/scout/ResumeTypes";

export default function ResumesPage() {
  return (
    <div className="container mx-auto max-w-4xl space-y-4 md:px-4 md:py-6">
      <Link
        to="/me"
        className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> Me
      </Link>
      <div className="max-md:hidden">
        <h1 className="text-2xl font-bold tracking-tight">Résumés</h1>
        <p className="text-sm text-muted-foreground">
          One résumé type per kind of job you go after. Your bots and Claude use them to pick
          titles and score fit.{" "}
          <Link to="/settings#resumes" className="text-primary underline underline-offset-2">
            Your résumé files
          </Link>
        </p>
      </div>
      <ResumeTypes />
    </div>
  );
}
