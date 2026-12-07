import { useEffect } from "react";

/**
 * Changes typed but not saved (spec 056 D1): the browser asks before a reload
 * or a closed tab throws them away. Nothing is asked when there's nothing to lose.
 */
export function useWarnBeforeLeave(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Older browsers need a value set to ask.
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unsaved]);
}
