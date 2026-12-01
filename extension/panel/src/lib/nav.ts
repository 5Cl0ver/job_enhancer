// The side panel's bottom bar (spec 049 F): This page · My Jobs · Write · Me,
// the same words as the app. "Open app" lands on the app's My Jobs (Today).

export type View = "page" | "jobs" | "write" | "me";

export const PANEL_TABS: { view: View; label: string }[] = [
  { view: "page", label: "This page" },
  { view: "jobs", label: "My Jobs" },
  { view: "write", label: "Write" },
  { view: "me", label: "Me" },
];

/** The app's My Jobs (Today on top). Nothing without the app's address. */
export function myJobsUrl(appUrl: string): string {
  if (!appUrl) return "";
  return `${appUrl.replace(/\/+$/, "")}/jobs`;
}
