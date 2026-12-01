import {
  BarChart3,
  Bot,
  Brain,
  Briefcase,
  FileText,
  MailCheck,
  Puzzle,
  Search,
  Settings,
  Shield,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { HelpKey } from "@/lib/help";
import { FIND, RESUMES_PATH } from "@/lib/find";

export type NavItem = {
  to: string;
  label: string;
  /** A shorter name for the phone's tab bar. */
  short?: string;
  icon: LucideIcon;
  adminOnly?: boolean;
  /** Its ⓘ (spec 019): shown beside the title in the phone's top bar. */
  help?: HelpKey;
  /** Other top-level addresses that are views of this page (Find's tabs):
   * no back arrow there. */
  views?: string[];
};

/**
 * The app's four areas (spec 049, contracts/navigation.md), the desktop
 * sidebar: Today & My Jobs · Find · Inbox · Me, plus Admin for the owner.
 * Page titles are these labels.
 */
export const SIDEBAR: NavItem[] = [
  { to: "/jobs", label: "Today & My Jobs", short: "My Jobs", icon: Briefcase },
  {
    to: FIND.bots,
    label: "Find",
    icon: Search,
    views: [FIND.results, FIND.history, FIND.boards, FIND.claude],
  },
  { to: "/email-updates", label: "Inbox", icon: MailCheck, help: "emailUpdates" },
  { to: "/me", label: "Me", icon: UserRound },
  { to: "/admin", label: "Admin", icon: Shield, adminOnly: true },
];

/** Everything about the user, opened from Me (until Me is built out, these
 * are their own pages). */
export const ME_PAGES: NavItem[] = [
  { to: "/autofill", label: "Autofill memory", short: "Memory", icon: Brain, help: "autofill" },
  { to: RESUMES_PATH, label: "Résumés", icon: FileText },
  { to: "/job-catcher", label: "Job Catcher", icon: Puzzle, help: "jobCatcher" },
  { to: "/ai-apply", label: "AI Apply", icon: Bot, help: "aiApply" },
  { to: "/analytics", label: "Analytics", icon: BarChart3, help: "analytics" },
  { to: "/settings", label: "Settings", icon: Settings },
];

const ADMIN = SIDEBAR.filter((item) => item.adminOnly);

/** Every page: the areas, then the pages under Me, then Admin. */
export const NAV: NavItem[] = [
  ...SIDEBAR.filter((item) => !item.adminOnly),
  ...ME_PAGES,
  ...ADMIN,
];

// The phone's bottom bar holds the three things done on a phone (check your
// jobs, check your email updates, find jobs) plus More for everything else.
// Spec 049 part F brings the phone's own five areas; until then, the same
// slots with the new names.
const TAB_ORDER = ["/jobs", "/email-updates", FIND.bots];

export const TABS = TAB_ORDER.map((to) => NAV.find((item) => item.to === to)!);
export const MORE = NAV.filter((item) => !TAB_ORDER.includes(item.to));

/** The pages this user can open. */
export function allowed(items: NavItem[], isAdmin: boolean): NavItem[] {
  return items.filter((item) => !item.adminOnly || isAdmin);
}

const under = (pathname: string, to: string) =>
  pathname === to || pathname.startsWith(`${to}/`);

/** Bot pages live in Find (their addresses are older than Find). */
const FIND_PAGES = ["/bots"];

/** The page a path belongs to ("/jobs/123" is My Jobs, "/me/resumes" is
 * Résumés, "/bots/new" is Find): the most specific one. */
export function pageFor(pathname: string): NavItem | undefined {
  if (FIND_PAGES.some((p) => under(pathname, p))) return NAV.find((i) => i.to === FIND.bots);
  return NAV.filter((item) => under(pathname, item.to)).sort(
    (a, b) => b.to.length - a.to.length,
  )[0];
}

/** Which sidebar area is lit for a path: Find for bots and Find's views, Me
 * for every page about the user. */
export function areaFor(pathname: string): string | undefined {
  const page = pageFor(pathname);
  if (!page) return undefined;
  if (ME_PAGES.includes(page)) return "/me";
  return page.to;
}

/** A top-level page or one of its views: no way back to show. */
export function isTopLevel(pathname: string): boolean {
  const page = pageFor(pathname);
  const path = pathname.replace(/\/$/, "") || "/";
  return !!page && (path === page.to || !!page.views?.includes(path));
}

/** Pages one level down that have their own name in the phone's top bar
 * (anything else one level down is a job's page). */
const SUBPAGES: [RegExp, string][] = [
  [/^\/admin\/bugs$/, "Bugs & ideas"],
  [/^\/bots\/new$/, "New bot"],
  [/^\/bots\/[^/]+\/edit$/, "Edit bot"],
  [/^\/bots\/runs\/[^/]+$/, "Bot run"],
];

export function subPageTitle(pathname: string): string | undefined {
  const path = pathname.replace(/\/$/, "");
  return SUBPAGES.find(([re]) => re.test(path))?.[1];
}

export async function signOut() {
  await createClient().auth.signOut();
  window.location.href = "/login";
}
