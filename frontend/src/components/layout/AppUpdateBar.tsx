/**
 * "The app was updated — Refresh" (spec 058 E2). A tab opened before a
 * deploy keeps running the old app. Every build writes /version.json with its
 * id; this asks for it every 5 minutes and when the tab comes back into view.
 * When it differs from the running build, a small bar offers Refresh, and the
 * next page change reloads by itself — unless the user is typing.
 * Local dev has no version.json, so nothing shows there.
 */
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

const RUNNING = typeof __BUILD_ID__ === "string" ? __BUILD_ID__ : "";
const EVERY_MS = 5 * 60_000;

/** The deployed build id, or null when it can't be told. */
export async function deployedBuild(fetcher: typeof fetch = fetch): Promise<string | null> {
  try {
    const r = await fetcher(`/version.json?t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) return null;
    const body = (await r.json()) as { id?: unknown };
    return typeof body.id === "string" ? body.id : null;
  } catch {
    return null; // offline, or the dev server's page instead of JSON
  }
}

/** Something is being typed: don't reload under it. */
function typing(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

export function useAppUpdated(running: string = RUNNING): boolean {
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    if (!running) return;
    let stopped = false;
    const check = async () => {
      const id = await deployedBuild();
      if (!stopped && id && id !== running) setUpdated(true);
    };
    const onVisible = () => document.visibilityState === "visible" && check();
    const timer = window.setInterval(check, EVERY_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    check();
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [running]);
  return updated;
}

export function AppUpdateBar() {
  const updated = useAppUpdated();
  const { pathname } = useLocation();
  const seenAt = useRef(pathname);

  // Moving to another page once the app is updated: load the new app there.
  useEffect(() => {
    if (!updated) {
      seenAt.current = pathname;
      return;
    }
    if (pathname !== seenAt.current && !typing()) window.location.reload();
  }, [updated, pathname]);

  if (!updated) return null;
  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 border-b bg-primary/10 px-4 py-1.5 text-sm"
    >
      <span>The app was updated.</span>
      <Button size="sm" className="gap-1.5 max-sm:h-11" onClick={() => window.location.reload()}>
        <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
      </Button>
    </div>
  );
}
