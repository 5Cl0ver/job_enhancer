/**
 * Me (spec 049, US5): everything about you, in one place. For now a list of
 * where each part lives (spec 049 part F builds them into Me itself).
 */
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { RESUMES_PATH } from "@/lib/find";

const ME_LINKS: { to: string; name: string; sub: string }[] = [
  { to: "/autofill", name: "Profile & answers", sub: "Name, place, pay, answers you taught" },
  { to: RESUMES_PATH, name: "Résumés, types & skills", sub: "Your résumé types and the jobs each one looks for" },
  { to: "/settings#resumes", name: "Résumé files & cover letters", sub: "Upload résumés, your letters and stories" },
  { to: "/settings#claude", name: "My AI", sub: "Connect Claude or another AI" },
  { to: "/settings#email", name: "Email connection", sub: "Read employer emails" },
  { to: "/ai-apply", name: "AI Apply", sub: "Tailored résumé and letter for a job" },
  { to: "/job-catcher", name: "Job Catcher", sub: "The browser helper that saves and fills" },
  { to: "/analytics", name: "Analytics", sub: "How your search is going" },
  { to: "/settings", name: "Account", sub: "Look, export, report a problem, delete" },
];

export default function MePage() {
  return (
    <div className="container mx-auto max-w-2xl space-y-5 md:px-4 md:py-6">
      <div className="max-md:hidden">
        <h1 className="text-2xl font-bold tracking-tight">Me</h1>
        <p className="text-sm text-muted-foreground">Everything about you, in one place.</p>
      </div>
      <ul className="space-y-2">
        {ME_LINKS.map((item) => (
          <li key={item.name}>
            <Link
              to={item.to}
              className="flex min-h-14 items-center justify-between gap-3 rounded-xl border bg-card p-4 transition-colors hover:bg-accent"
            >
              <span className="min-w-0">
                <span className="block font-semibold">{item.name}</span>
                <span className="block text-sm text-muted-foreground">{item.sub}</span>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
