/**
 * Me (spec 049, US5): everything about you, in one place. Each part is a
 * short page of its own (`/me/<part>`). These pure helpers hold the parts'
 * addresses and where every old address now goes (FR-008), so old links,
 * bookmarks, emails and Job Catcher's links keep landing on the right part.
 */

export const ME = {
  home: "/me",
  profile: "/me/profile",
  resumes: "/me/resumes",
  letters: "/me/letters",
  ai: "/me/ai",
  email: "/me/email",
  jobCatcher: "/me/job-catcher",
  account: "/me/account",
} as const;

export type MeSection = Exclude<keyof typeof ME, "home">;

/** Me's list, in order: each part's name (its page title) and one line. */
export const ME_SECTIONS: { id: MeSection; to: string; name: string; sub: string }[] = [
  { id: "profile", to: ME.profile, name: "Profile & answers", sub: "Name, place, pay, what you're looking for, answers you taught" },
  { id: "resumes", to: ME.resumes, name: "Résumés, types & skills", sub: "Your résumés, pieces, résumé types, skills you have" },
  { id: "letters", to: ME.letters, name: "Cover letters & stories", sub: "Your letters, hooks, stories and closes" },
  { id: "ai", to: ME.ai, name: "My AI", sub: "Connect Claude or another AI" },
  { id: "email", to: ME.email, name: "Email connection", sub: "Read employer emails" },
  { id: "jobCatcher", to: ME.jobCatcher, name: "Job Catcher", sub: "The browser helper that saves and fills" },
  { id: "account", to: ME.account, name: "Account", sub: "Look, follow-up days, export, report a problem, delete" },
];

/** Old Settings parts (`/settings#…`) and the Me part each now lives in. */
const SETTINGS_PARTS: Record<string, string> = {
  appearance: ME.account,
  resumes: ME.resumes,
  "cover-letters": ME.letters,
  profile: ME.profile,
  claude: ME.ai,
  email: ME.email,
  export: `${ME.account}#export`,
  report: `${ME.account}#report`,
  delete: `${ME.account}#delete`,
};

/**
 * The new address for an old one: `/settings` (and its `#part`), `/autofill`
 * (keeping `?q=` and `#part`), `/job-catcher`. Anything else comes back as it
 * was.
 */
export function newMePath(pathname: string, search = "", hash = ""): string {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/settings") {
    const part = hash.replace(/^#/, "");
    return SETTINGS_PARTS[part] ?? ME.account;
  }
  if (path === "/autofill") return `${ME.profile}${search}${hash}`;
  if (path === "/job-catcher") return `${ME.jobCatcher}${search}${hash}`;
  return `${pathname}${search}${hash}`;
}
