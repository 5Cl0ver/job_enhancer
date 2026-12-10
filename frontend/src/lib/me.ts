/**
 * Me (spec 049, US5; spec 061, US6): everything about you, grouped like a
 * phone's Settings. Each row opens one short page (`/me/<part>`, at most three
 * sections). These pure helpers hold the pages' addresses, the groups, the
 * "Find a setting" index, and where every old address now goes (FR-008,
 * FR-011), so old links, bookmarks, emails and Job Catcher's links keep
 * landing on the right page.
 */

export const ME = {
  home: "/me",
  profile: "/me/profile",
  wants: "/me/wants",
  answers: "/me/answers",
  resumes: "/me/resumes",
  resumeSkills: "/me/resumes/skills",
  letters: "/me/letters",
  boost: "/me/boost",
  email: "/me/email",
  jobCatcher: "/me/job-catcher",
  account: "/me/account",
} as const;

export type MePart = Exclude<keyof typeof ME, "home">;

/** Each page's name: its title, its row in Me and its phone top bar. */
export const ME_NAMES: Record<MePart, string> = {
  profile: "Profile",
  wants: "What I want",
  answers: "My answers",
  resumes: "Résumés",
  resumeSkills: "Pieces, types & skills",
  letters: "Cover letters",
  boost: "Smart boost",
  email: "Email",
  jobCatcher: "Job Catcher",
  account: "Account",
};

/** Me's groups (at most four, FR-010), in order. Account is its own last row. */
export const ME_GROUPS: { label: string; parts: MePart[] }[] = [
  { label: "About me", parts: ["profile", "wants", "answers"] },
  { label: "My files", parts: ["resumes", "letters"] },
  { label: "Connected", parts: ["jobCatcher", "boost", "email"] },
  { label: "Account", parts: ["account"] },
];

// --------------------------------------------------------------------------- //
// Find a setting
// --------------------------------------------------------------------------- //

export interface SettingEntry {
  /** What it's called, as the search shows it. */
  label: string;
  /** The page (and #part) it opens. */
  to: string;
  /** Other words people type for it. */
  words: string;
}

const at = (part: MePart, hash = "") => `${ME[part]}${hash ? `#${hash}` : ""}`;

/** Every setting under Me, and the words that find it. */
export const SETTINGS_INDEX: SettingEntry[] = [
  { label: "Name", to: at("profile", "contact"), words: "first last middle preferred go by" },
  { label: "Phone", to: at("profile", "contact"), words: "mobile number cell telephone" },
  { label: "Email for applications", to: at("profile", "contact"), words: "email address contact" },
  { label: "Address", to: at("profile", "contact"), words: "street city state zip postal country where I live" },
  { label: "LinkedIn, GitHub and portfolio", to: at("profile", "contact"), words: "links website url" },
  { label: "Languages", to: at("profile", "languages"), words: "spanish speak fluent" },
  { label: "Minimum pay", to: at("wants", "looking-for"), words: "salary money wage hourly rate pay" },
  { label: "Where I want to work", to: at("wants", "looking-for"), words: "place remote hybrid radius distance location city" },
  { label: "Words and companies to skip", to: at("wants", "looking-for"), words: "avoid skip block exclude senior" },
  { label: "Desired salary, notice and start date", to: at("wants", "applications"), words: "salary notice period start date relocate heard" },
  { label: "Work authorization", to: at("answers", "screening"), words: "sponsorship visa citizen authorized 18 over" },
  { label: "Screening answers", to: at("answers", "screening"), words: "background check drug test license education experience" },
  { label: "Sensitive answers", to: at("answers", "screening"), words: "gender race veteran disability hispanic sms text messages" },
  { label: "My saved answers", to: at("answers", "answers"), words: "answers questions essays why company" },
  { label: "Boxes Job Catcher learned", to: at("answers", "taught"), words: "taught learned boxes fields" },
  { label: "Main résumé", to: at("resumes", "resumes"), words: "resume cv upload file main usual sent" },
  { label: "Résumé details", to: at("resumes", "details"), words: "work history jobs school education certifications" },
  { label: "Look over Claude's résumé first", to: at("resumes", "review"), words: "review check before" },
  { label: "Résumé pieces", to: at("resumeSkills", "pieces"), words: "bullets blocks builder" },
  { label: "Résumé types", to: at("resumeSkills", "types"), words: "titles kinds of jobs roles" },
  { label: "Skills I have", to: at("resumeSkills", "skills"), words: "skills tools" },
  { label: "Upload a cover letter", to: at("letters", "letters"), words: "cover letter upload file pdf word" },
  { label: "Write a cover letter draft", to: at("letters", "letters"), words: "cover letter draft write template" },
  { label: "Hooks, stories and closes", to: at("letters", "stories"), words: "stories hook close pieces" },
  { label: "Smart boost", to: at("boost", "boost"), words: "ai suggestions nvidia on off" },
  { label: "Connect Claude or another AI", to: at("boost", "connect"), words: "claude ai connector mcp chatgpt grok" },
  { label: "Email connection", to: ME.email, words: "yahoo gmail inbox imap connect disconnect" },
  { label: "Job Catcher", to: ME.jobCatcher, words: "extension install update browser chrome version" },
  { label: "Look (light or dark)", to: at("account", "appearance"), words: "theme dark light appearance colour color" },
  { label: "Follow-up days", to: at("account", "follow-up"), words: "follow up reminder days after applying" },
  { label: "Export my data", to: at("account", "export"), words: "download export backup" },
  { label: "Report a problem", to: at("account", "report"), words: "bug problem help feedback" },
  { label: "Delete account", to: at("account", "delete"), words: "delete remove close account" },
  { label: "Sign out", to: ME.home, words: "log out logout sign out" },
];

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ");

/** The settings that match what was typed, best first (name before words). */
export function findSettings(query: string, limit = 6): SettingEntry[] {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const words = (s: string) => s.split(/\s+/).filter(Boolean);
  const scored: { entry: SettingEntry; score: number }[] = [];
  for (const entry of SETTINGS_INDEX) {
    const name = words(fold(entry.label));
    const all = [...name, ...words(fold(entry.words))];
    if (!terms.every((t) => all.some((w) => w.startsWith(t)))) continue;
    scored.push({ entry, score: terms.filter((t) => name.some((w) => w.startsWith(t))).length });
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.entry);
}

// --------------------------------------------------------------------------- //
// Old addresses
// --------------------------------------------------------------------------- //

/** Old Settings parts (`/settings#…`) and the page each now lives on. */
const SETTINGS_PARTS: Record<string, string> = {
  appearance: at("account", "appearance"),
  resumes: ME.resumes,
  "cover-letters": ME.letters,
  profile: ME.profile,
  claude: ME.boost,
  email: ME.email,
  export: at("account", "export"),
  report: at("account", "report"),
  delete: at("account", "delete"),
};

/** The old long Profile & answers page's parts, and their short pages now. */
const PROFILE_PARTS: Record<string, string> = {
  "looking-for": at("wants", "looking-for"),
  more: at("answers", "screening"),
  resume: at("resumes", "details"),
  answers: at("answers", "answers"),
  taught: at("answers", "taught"),
};

/** The old Résumés page's parts that moved to Pieces, types & skills. */
const RESUME_PARTS = new Set(["pieces", "types", "skills"]);

/**
 * Where a part of the old long Profile & answers page lives now. A search
 * (`?q=`, Job Catcher's "Edit in app") opens My answers filtered to it.
 * Null when the address is already right (the new Profile page).
 */
export function movedProfilePart(search = "", hash = ""): string | null {
  const q = new URLSearchParams(search).get("q");
  if (q) return `${ME.answers}?q=${encodeURIComponent(q)}#answers`;
  return PROFILE_PARTS[hash.replace(/^#/, "")] ?? null;
}

/** Where a part of the old Résumés page lives now, or null. */
export function movedResumePart(hash = ""): string | null {
  const part = hash.replace(/^#/, "");
  return RESUME_PARTS.has(part) ? at("resumeSkills", part) : null;
}

/**
 * The new address for an old one: `/settings` (and its `#part`), `/autofill`
 * (keeping `?q=` and `#part`), `/job-catcher`, `/me/ai`. Anything else comes
 * back as it was.
 */
export function newMePath(pathname: string, search = "", hash = ""): string {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/settings") {
    const part = hash.replace(/^#/, "");
    return SETTINGS_PARTS[part] ?? ME.account;
  }
  if (path === "/autofill") return movedProfilePart(search, hash) ?? `${ME.profile}${hash}`;
  if (path === "/job-catcher") return `${ME.jobCatcher}${search}${hash}`;
  if (path === "/me/ai") return `${ME.boost}${search}${hash}`;
  return `${pathname}${search}${hash}`;
}
