/**
 * An old address (spec 049): /search…, /bots, /matches. Sends it on to the
 * right Find view, keeping its query and #section, so bookmarks, emails and
 * Job Catcher's links keep working.
 */
import { Navigate, useLocation } from "react-router-dom";
import { newFindPath } from "@/lib/find";

export function LegacyRedirect() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={`${newFindPath(pathname, search)}${hash}`} replace />;
}
