import {
  BarChart3,
  Bot,
  Briefcase,
  FileText,
  Mail,
  MapPin,
  MailCheck,
  MessageSquare,
  PenLine,
  Puzzle,
  Search,
  Settings,
  Shield,
  Sparkles,
  Sun,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { signOutOnPurpose } from "@/lib/session";
import type { HelpKey } from "@/lib/help";
import { FIND } from "@/lib/find";
import { ME, ME_NAMES } from "@/lib/me";

export type NavItem = {
  to: string;
  label: string;
  /** A shorter name for the phone's tab bar and top bar. */
  short?: string;
  icon: LucideIcon;
  adminOnly?: boolean;
  /** Its ⓘ (spec 019): shown beside the title in the phone's top bar. */
  help?: HelpKey;
  /** Other top-level addresses that are views of this page (Find's tabs):
   * no back arrow there. */
  views?: string[];
  /** A page one level down from an area (Me's parts): its name in the
   * phone's top bar, with a way back up to this address. */
  up?: string;
};

/**
 * The app's areas (spec 049, contracts/navigation.md; spec 061 split Today
 * from My Jobs), the desktop sidebar: Today · My Jobs · Find · Inbox · Me,
 * plus Admin for the owner. Page titles are these labels.
 */
export const SIDEBAR: NavItem[] = [
  { to: "/today", label: "Today", icon: Sun },
  { to: "/jobs", label: "My Jobs", short: "Jobs", icon: Briefcase },
  {
    to: FIND.home,
    label: "Find",
    icon: Search,
    views: [FIND.results, FIND.boards, FIND.bots, FIND.history, FIND.claude],
  },
  { to: "/email-updates", label: "Inbox", icon: MailCheck, help: "emailUpdates" },
  { to: ME.home, label: "Me", icon: UserRound },
  // On a phone it opens from Me (the owner's only), with a way back there.
  { to: "/admin", label: "Admin", icon: Shield, adminOnly: true, up: ME.home },
];

/** Me's pages (spec 049 F, 061 US6), each a short page under Me. */
export const ME_PAGES: NavItem[] = [
  { to: ME.profile, label: ME_NAMES.profile, icon: UserRound, help: "autofill", up: ME.home },
  { to: ME.wants, label: ME_NAMES.wants, icon: MapPin, up: ME.home },
  { to: ME.answers, label: ME_NAMES.answers, icon: MessageSquare, help: "autofill", up: ME.home },
  { to: ME.resumes, label: ME_NAMES.resumes, icon: FileText, up: ME.home },
  { to: ME.resumeSkills, label: ME_NAMES.resumeSkills, icon: FileText, up: ME.resumes },
  { to: ME.letters, label: ME_NAMES.letters, icon: PenLine, up: ME.home },
  { to: ME.boost, label: ME_NAMES.boost, icon: Sparkles, help: "settingsClaude", up: ME.home },
  { to: ME.email, label: ME_NAMES.email, icon: Mail, help: "settingsEmail", up: ME.home },
  { to: ME.jobCatcher, label: ME_NAMES.jobCatcher, icon: Puzzle, help: "jobCatcher", up: ME.home },
  { to: ME.account, label: ME_NAMES.account, icon: Settings, up: ME.home },
  {
    to: "/ai-apply",
    label: "Tailored résumé and letter",
    icon: Bot,
    help: "aiApply",
    up: ME.resumes,
  },
  { to: "/analytics", label: "Analytics", icon: BarChart3, help: "analytics", up: ME.home },
];

/** Every page: the areas, then Me's parts. */
export const NAV: NavItem[] = [...SIDEBAR, ...ME_PAGES];

/** The phone's bottom bar (spec 061): Today · Jobs · Find · Inbox · Me. Ask
 * isn't a page (it slides up the Ask sheet): it sits in the top bar. */
export const TABS: NavItem[] = ["/today", "/jobs", FIND.home, "/email-updates", ME.home].map(
  (to) => SIDEBAR.find((item) => item.to === to)!,
);

/** The pages this user can open. */
export function allowed(items: NavItem[], isAdmin: boolean): NavItem[] {
  return items.filter((item) => !item.adminOnly || isAdmin);
}

const under = (pathname: string, to: string) =>
  pathname === to || pathname.startsWith(`${to}/`);

/** Bot pages live in Find (their addresses are older than Find). */
const FIND_PAGES = ["/bots"];
/** An application run belongs to its job, so My Jobs (spec 061 G). */
const JOB_PAGES = ["/apply"];

/** The page a path belongs to ("/jobs/123" is My Jobs, "/me/resumes" is
 * Résumés, "/bots/new" is Find): the most specific one. */
export function pageFor(pathname: string): NavItem | undefined {
  if (FIND_PAGES.some((p) => under(pathname, p))) return NAV.find((i) => i.to === FIND.home);
  if (JOB_PAGES.some((p) => under(pathname, p))) return NAV.find((i) => i.to === "/jobs");
  return NAV.filter((item) => under(pathname, item.to)).sort(
    (a, b) => b.to.length - a.to.length,
  )[0];
}

/** Which sidebar area is lit for a path: Find for bots and Find's views, Me
 * for every page about the user. */
export function areaFor(pathname: string): string | undefined {
  const page = pageFor(pathname);
  if (!page) return undefined;
  if (SIDEBAR.includes(page)) return page.to;
  return ME.home;
}

const trim = (pathname: string) => pathname.replace(/\/$/, "") || "/";

/** A top-level page or one of its views: no way back to show. */
export function isTopLevel(pathname: string): boolean {
  const page = pageFor(pathname);
  const path = trim(pathname);
  if (!page || page.up) return false;
  return path === page.to || !!page.views?.includes(path);
}

/** Pages one level down that have their own name in the phone's top bar
 * (anything else one level down is a job's page). */
const SUBPAGES: [RegExp, string][] = [
  [/^\/admin\/bugs$/, "Bugs & ideas"],
  [/^\/bots\/new$/, "New bot"],
  [/^\/bots\/[^/]+\/edit$/, "Edit bot"],
  [/^\/bots\/runs\/[^/]+$/, "Bot run"],
  [/^\/jobs\/folders$/, "Folders"],
  [/^\/apply\/[^/]+$/, "Application"],
];

export function subPageTitle(pathname: string): string | undefined {
  const path = trim(pathname);
  const named = SUBPAGES.find(([re]) => re.test(path))?.[1];
  if (named) return named;
  // A part of Me (or Admin on a phone): its own name.
  const page = pageFor(path);
  return page?.up && path === page.to ? page.label : undefined;
}

/** Where the phone's Back goes when there is no page to go back to: a part
 * of Me goes up to Me, anything inside a page goes to that page. */
export function upFor(pathname: string): string | undefined {
  const page = pageFor(pathname);
  if (!page) return undefined;
  return page.up && trim(pathname) === page.to ? page.up : page.to;
}

export async function signOut() {
  const told = await signOutOnPurpose();
  // Signed out on this device either way; the sign-in page says so when the
  // server couldn't be reached (other devices may still be signed in).
  window.location.href = told ? "/login" : "/login?signout=offline";
}
