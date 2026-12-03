import { useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { recoverSession, watchSession } from "@/lib/session";

/**
 * Guards the dashboard: only signed-in users get through. Checks the Supabase
 * session on mount and stays in sync via onAuthStateChange (so signing out
 * anywhere immediately bounces you to /login).
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const location = useLocation();

  useEffect(() => {
    const supabase = createClient();
    watchSession(supabase);
    let live = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!live) return;
      setSession(data.session);
      setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      if (s) {
        setSession(s);
        return;
      }
      // Signed out without pressing Sign out (spec 052): usually two
      // refreshes racing. Stay on the page if the session can be had back.
      // (Not awaited here: supabase-js runs this callback inside its own work.)
      setTimeout(() => {
        void recoverSession(supabase).then((back) => {
          if (live) setSession(back);
        });
      }, 0);
    });

    return () => {
      live = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
        Loading…
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <>{children}</>;
}
