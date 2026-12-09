/**
 * Updating Job Catcher (spec 034, 052). It's loaded unpacked from a zip, so
 * Chrome can't update it by itself: the panel says when a newer one is out,
 * links that exact version's zip, and reloads itself once the user has put
 * the new files in the folder.
 */

const REPO = "5Cl0ver/job_enhancer";

/** Said wherever a press would write into the page on a Job Catcher too old to fill (spec 060). */
export const UPDATE_TO_FILL = "Update Job Catcher to fill. The steps are at the top of this panel.";

/** How often an open panel asks again (the background answers at most every 15 minutes). */
export const CHECK_EVERY_MS = 3 * 3600_000;

/**
 * That version's own zip. "releases/latest" can be another release, so it's
 * only the fallback when the version isn't a plain number.
 */
export function downloadUrl(version: string | null | undefined): string {
  return version && /^\d+(\.\d+){1,3}$/.test(version)
    ? `https://github.com/${REPO}/releases/download/job-catcher-v${version}/job-catcher.zip`
    : `https://github.com/${REPO}/releases/latest/download/job-catcher.zip`;
}
