/**
 * Installing and updating Job Catcher in pictures (spec 061 US10, FR-108):
 * one Download button, then three numbered steps, each with a small drawing.
 * Install and update share steps 1 and 2; step 3 is Load unpacked the first
 * time and Reload after that. Plain words: the folder, the address, the button.
 */
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AddressArt, LoadUnpackedArt, ReloadArt, UnzipArt } from "./InstallArt";
import { CopyButton } from "./ShareCard";

export const EXTENSIONS_ADDRESS = "chrome://extensions";

/** The three steps in words, for each case (the banner and the page say the same). */
export const STEP_TEXT = {
  install: [
    "Unzip it into a folder you'll keep, like Documents.",
    `Open ${EXTENSIONS_ADDRESS} in Chrome.`,
    "Turn on Developer mode, press Load unpacked and pick the unzipped Job Catcher folder.",
  ],
  update: [
    "Unzip it over your Job Catcher folder (replace the files).",
    `Open ${EXTENSIONS_ADDRESS} in Chrome.`,
    "Press Reload on Job Catcher. You stay signed in.",
  ],
} as const;

const ART = {
  install: [UnzipArt, AddressArt, LoadUnpackedArt],
  update: [UnzipArt, AddressArt, ReloadArt],
} as const;

/** The one error Chrome can show on step 3, in its own words, with the way out. */
export const PICK_HINT = "Chrome says “Manifest file is missing”? You picked the folder around it: pick the Job Catcher folder inside.";

export function InstallSteps({
  mode,
  href,
  downloadLabel,
  compact = false,
  showDownload = true,
  className,
}: {
  mode: "install" | "update";
  /** The zip to download. */
  href: string;
  downloadLabel: string;
  /** The banner's size: small drawings beside the words. */
  compact?: boolean;
  /** A phone can't install it: the steps are shown, the download isn't. */
  showDownload?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col", compact ? "gap-3" : "gap-5", className)}>
      {showDownload && (
        <Button asChild size={compact ? "sm" : "lg"} className={cn("gap-2 self-start", compact && "min-h-11 md:min-h-8")}>
          <a href={href}>
            <Download className="h-4 w-4" aria-hidden /> {downloadLabel}
          </a>
        </Button>
      )}
      <ol className={cn("grid gap-3", compact ? "md:grid-cols-3" : "sm:grid-cols-3 sm:gap-4")}>
        {STEP_TEXT[mode].map((text, i) => {
          const Art = ART[mode][i];
          return (
            <li
              key={i}
              className={cn(
                "flex gap-3",
                // On a phone the drawing sits beside the words; on a computer, above them.
                compact ? "items-center" : "items-center rounded-card border bg-card p-4 sm:flex-col sm:items-stretch",
              )}
            >
              <div className={cn("shrink-0", compact ? "w-16" : "w-24 sm:w-full")} aria-hidden={compact || undefined}>
                <Art />
              </div>
              <div className="flex min-w-0 flex-col gap-2">
                <p className={cn(compact ? "text-xs" : "text-sm")}>
                  <span className="mr-1.5 inline-grid h-5 w-5 place-items-center rounded-full bg-new align-[1px] text-[11px] font-semibold text-new-foreground">
                    {i + 1}
                  </span>
                  {text}
                </p>
                {i === 1 && !compact && <CopyButton text={EXTENSIONS_ADDRESS} label="Copy address" />}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
