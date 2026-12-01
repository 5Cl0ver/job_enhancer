/**
 * Old addresses (spec 049). /search…, /bots, /matches go on to the right Find
 * view; /settings (and its #parts), /autofill and /job-catcher go on to the
 * right part of Me. Each keeps its query and #section, so bookmarks, emails
 * and Job Catcher's links keep working.
 */
import { Navigate, useLocation } from "react-router-dom";
import { newFindPath } from "@/lib/find";
import { newMePath } from "@/lib/me";

export function LegacyRedirect() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={`${newFindPath(pathname, search)}${hash}`} replace />;
}

export function LegacyMeRedirect() {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={newMePath(pathname, search, hash)} replace />;
}
