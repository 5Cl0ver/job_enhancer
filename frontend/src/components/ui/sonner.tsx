import { Toaster as Sonner } from "sonner";
import { useTheme } from "@/components/theme-provider";

/** The app's toasts: what just happened, with Undo and Show me (068), or
 * Retry when it failed. Bottom-right on a computer; on a phone sonner spans
 * the width, kept above the bottom tab bar. */
export function Toaster() {
  const { resolvedTheme } = useTheme();
  return (
    <Sonner
      theme={resolvedTheme}
      position="bottom-right"
      richColors
      closeButton
      // Clear the phone's bottom tab bar.
      mobileOffset={{ bottom: 76 }}
      toastOptions={{
        // Undo and Show me are easy to see and to tap: 44px on a phone.
        classNames: {
          actionButton: "h-11! px-3! text-sm! font-semibold! md:h-8!",
          cancelButton: "h-11! px-3! text-sm! font-semibold! underline underline-offset-2 md:h-8!",
        },
      }}
    />
  );
}
