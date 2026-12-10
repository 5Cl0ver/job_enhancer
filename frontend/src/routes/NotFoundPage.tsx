import { Link, useLocation } from "react-router-dom";
import { SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * An address the app doesn't have (new-user UX test 2026-12-09): says so,
 * with the address and ways back, instead of quietly landing on My Jobs.
 */
export function NotFoundPage() {
  const { pathname } = useLocation();
  return (
    <div className="flex min-h-[60dvh] items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm space-y-5 text-center">
        <SearchX className="mx-auto h-10 w-10 text-muted-foreground/60" aria-hidden />
        <div className="space-y-1.5">
          <h1 className="text-xl font-semibold">Page not found</h1>
          <p className="text-sm text-muted-foreground">
            There's no page at <code className="break-all">{pathname}</code>. It may have moved.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Button asChild className="w-full sm:w-auto">
            <Link to="/jobs">My Jobs</Link>
          </Button>
          <Button asChild variant="outline" className="w-full sm:w-auto">
            <Link to="/me">Me</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
