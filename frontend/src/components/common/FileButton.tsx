import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A button that picks a file (spec 054). It's the file box's own label, so a
 * click or tap opens the browser's file chooser itself (no script in
 * between), and the box is a real one inside it: Tab reaches it, Enter or
 * Space opens the chooser, and tools that attach a file to the page find it.
 * The box is cleared after each pick, so the same file can be picked again.
 */
export function FileButton({
  label,
  accept,
  disabled = false,
  onFile,
  variant = "outline",
  size = "sm",
  className,
  title,
  testId,
  children,
}: {
  /** What it's for, for screen readers ("Upload a résumé for this job"). */
  label: string;
  accept: string;
  disabled?: boolean;
  onFile: (file: File) => void;
  variant?: "outline" | "ghost";
  size?: "sm" | "default";
  className?: string;
  title?: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <label
      title={title}
      aria-disabled={disabled || undefined}
      className={cn(
        buttonVariants({ variant, size }),
        "cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2",
        disabled && "pointer-events-none opacity-50",
        className,
      )}
    >
      <input
        type="file"
        accept={accept}
        className="sr-only"
        aria-label={label}
        data-testid={testId}
        disabled={disabled}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
      {children}
    </label>
  );
}
