/**
 * Me (spec 049; spec 061, US6): like a phone's Settings. Who you are on top
 * (your initial, your name, how much of your profile is done), "Find a
 * setting", then the grouped rows: About me, My files, Connected, Account.
 * Each row says what it's set to now and opens one short page; Smart boost
 * switches right here. Sign out once, at the bottom. Admin for the owner (a
 * phone has no other way to it). Same on a computer, at reading width.
 */
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  BarChart3,
  Bot,
  ChevronRight,
  FileText,
  LogOut,
  Mail,
  MapPin,
  MessageSquare,
  PenLine,
  Puzzle,
  Search,
  Settings,
  Shield,
  Sparkles,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { CountBadge } from "@/components/layout/PhoneNav";
import { signOut } from "@/components/layout/nav";
import { InstantSwitch, RowList } from "@/components/kit";
import { Input } from "@/components/ui/input";
import { profileDone } from "@/components/settings/ApplicationProfileCard";
import { useAttention } from "@/hooks/useAttention";
import { useProfile } from "@/hooks/useProfile";
import { useApplicationProfile } from "@/hooks/useApplicationProfile";
import { useLookingFor } from "@/hooks/useLookingFor";
import { useCustomAnswers } from "@/hooks/useCustomAnswers";
import { useResumes } from "@/hooks/useAI";
import { useCoverLetters } from "@/hooks/useCoverLetters";
import { useJobCatcherInstalls } from "@/hooks/useJobCatcher";
import { useSetSmartBoost, useSmartBoost } from "@/hooks/useSmartBoost";
import { useEmailAccount, useEmailForward } from "@/hooks/useEmailAccount";
import { ME, ME_GROUPS, ME_NAMES, findSettings, type MePart } from "@/lib/me";
import {
  answersValue,
  emailValue,
  forwardValue,
  initialOf,
  jobCatcherValue,
  lettersValue,
  profileValue,
  resumesValue,
  wantsValue,
} from "@/lib/meValues";
import { cn } from "@/lib/utils";

/** Each row's icon and its tile's colour (meaning tokens only). */
const ICONS: Record<MePart, { icon: LucideIcon; tile: string }> = {
  profile: { icon: UserRound, tile: "bg-info-soft text-info" },
  wants: { icon: MapPin, tile: "bg-done-soft text-done" },
  answers: { icon: MessageSquare, tile: "bg-needs-soft text-needs" },
  resumes: { icon: FileText, tile: "bg-secondary text-foreground" },
  resumeSkills: { icon: FileText, tile: "bg-secondary text-foreground" },
  letters: { icon: PenLine, tile: "bg-secondary text-foreground" },
  jobCatcher: { icon: Puzzle, tile: "bg-primary text-new dark:text-primary-foreground" },
  boost: { icon: Sparkles, tile: "bg-boost-soft text-boost" },
  email: { icon: Mail, tile: "bg-stage-interview-soft text-stage-interview" },
  account: { icon: Settings, tile: "bg-secondary text-muted-foreground" },
};

const ROW =
  "flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:px-5";

function IconTile({ icon: Icon, tile }: { icon: LucideIcon; tile: string }) {
  return (
    <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", tile)} aria-hidden>
      <Icon className="h-4 w-4" />
    </span>
  );
}

/** One row: icon, name, what it's set to now, and a chevron. */
function MeRow({
  to,
  icon,
  name,
  value,
  valueTone,
  extra,
}: {
  to: string;
  icon: { icon: LucideIcon; tile: string };
  name: string;
  value?: string;
  valueTone?: string;
  extra?: React.ReactNode;
}) {
  return (
    <li>
      <Link to={to} className={ROW}>
        <IconTile {...icon} />
        <span className="min-w-0 flex-1 truncate text-base">{name}</span>
        {extra}
        {value && (
          <span className={cn("max-w-[55%] truncate text-sm text-quiet", valueTone)}>
            <span className="sr-only">: </span>
            {value}
          </span>
        )}
        <ChevronRight className="h-4 w-4 shrink-0 text-quiet" aria-hidden />
      </Link>
    </li>
  );
}

/**
 * Smart boost's row. Turning it ON happens only on its page, where what is
 * sent (and to whom) is said first; so off, the row says "Off" and opens
 * that page. On, the switch here turns it off in one tap.
 */
function BoostRow() {
  const { data } = useSmartBoost();
  const set = useSetSmartBoost();
  if (!data?.on)
    return (
      <MeRow
        to={ME.boost}
        icon={ICONS.boost}
        name={ME_NAMES.boost}
        value={data ? (data.available ? "Off" : "Not set up") : undefined}
      />
    );
  return (
    <li className="flex min-h-14 items-center gap-3 pr-4 md:pr-5">
      <Link to={ME.boost} className={cn(ROW, "flex-1 pr-0 md:pr-0")}>
        <IconTile {...ICONS.boost} />
        <span className="min-w-0 flex-1 truncate text-base">{ME_NAMES.boost}</span>
      </Link>
      <InstantSwitch label="Turn off Smart boost" checked onSave={() => set.mutateAsync(false)} />

    </li>
  );
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="px-4 pb-2 text-[13px] font-semibold uppercase tracking-[0.04em] text-quiet md:px-5">{children}</h2>
  );
}

/** The page a setting lives on, by name. */
function pageOf(to: string): string {
  const path = to.split("#")[0];
  const part = (Object.keys(ME) as (keyof typeof ME)[]).find((k) => ME[k] === path);
  return part && part !== "home" ? ME_NAMES[part] : "Me";
}

/** "Find a setting": what matches, each opening its page at the right row. */
function FindSetting() {
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  const found = useMemo(() => findSettings(q), [q]);
  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-quiet"
          aria-hidden
        />
        <Input
          type="search"
          inputMode="search"
          enterKeyHint="go"
          aria-label="Find a setting"
          placeholder="Find a setting"
          className="h-11 rounded-xl border-transparent bg-secondary pl-10 text-base"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && found[0]) navigate(found[0].to);
          }}
        />
      </div>
      {q.trim() &&
        (found.length ? (
          <nav aria-label="Settings found">
            <RowList>
              {found.map((s) => (
                <li key={`${s.label}${s.to}`}>
                  <Link to={s.to} className={ROW}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base">{s.label}</span>
                      <span className="block text-sm text-quiet">{pageOf(s.to)}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-quiet" aria-hidden />
                  </Link>
                </li>
              ))}
            </RowList>
          </nav>
        ) : (
          <p className="px-1 text-sm text-muted-foreground">No setting called that. Try another word.</p>
        ))}
    </div>
  );
}

export default function MePage() {
  const { data: profile } = useProfile();
  const { data: attention } = useAttention();
  const { data: appProfile } = useApplicationProfile();
  const { data: lookingFor } = useLookingFor();
  const { data: answers } = useCustomAnswers();
  const { data: resumes } = useResumes();
  const { data: letters } = useCoverLetters();
  const { data: installs } = useJobCatcherInstalls();
  const { data: email } = useEmailAccount();
  const { data: forward } = useEmailForward();
  // Tailored résumé and letter is written by Smart boost: shown only with it on.
  const { data: boost } = useSmartBoost();
  const isAdmin = profile?.role === "admin";

  const fullName =
    profile?.name ||
    [appProfile?.preferred_name || appProfile?.first_name, appProfile?.preferred_last_name || appProfile?.last_name]
      .filter(Boolean)
      .join(" ");
  const done = profileDone(appProfile);

  const values: Partial<Record<MePart, string | undefined>> = {
    profile: profileValue(appProfile),
    wants: wantsValue(lookingFor),
    answers: answersValue(answers?.length),
    resumes: resumesValue(resumes),
    letters: lettersValue(letters?.length),
    jobCatcher: jobCatcherValue(installs),
    email: email === null && forward?.address ? forwardValue(forward) : emailValue(email),
    account: "Look, follow-ups, export",
  };
  const tones: Partial<Record<MePart, string>> = {
    jobCatcher: installs?.length ? "text-done" : undefined,
    email: email?.status === "error" ? "text-problem" : undefined,
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 md:gap-8">
      <header className="flex items-center gap-4 px-1">
        <span
          aria-hidden
          className="flex h-13 w-13 shrink-0 items-center justify-center rounded-full bg-primary font-display text-[26px] text-new dark:text-primary-foreground"
        >
          {initialOf(fullName, profile?.email)}
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="truncate">{fullName || "Me"}</h1>
          {done !== null && <p className="text-sm text-quiet">Profile {done}% done</p>}
        </div>
      </header>

      <FindSetting />

      {ME_GROUPS.map((group) => (
        <section key={group.label} aria-label={group.label}>
          {group.label !== "Account" && <GroupLabel>{group.label}</GroupLabel>}
          <RowList>
            {group.parts.map((part) =>
              part === "boost" ? (
                <BoostRow key={part} />
              ) : (
                <MeRow
                  key={part}
                  to={ME[part]}
                  icon={ICONS[part]}
                  name={ME_NAMES[part]}
                  value={values[part]}
                  valueTone={tones[part]}
                />
              ),
            )}
            {group.label === "My files" && boost?.on && (
              <MeRow
                to="/ai-apply"
                icon={{ icon: Bot, tile: "bg-secondary text-foreground" }}
                name="Tailored résumé and letter"
                value="For one job"
              />
            )}
            {group.label === "Account" && (
              <>
                <MeRow
                  to="/analytics"
                  icon={{ icon: BarChart3, tile: "bg-secondary text-muted-foreground" }}
                  name="Analytics"
                  value="How it's going"
                />
                {isAdmin && (
                  <MeRow
                    to="/admin"
                    icon={{ icon: Shield, tile: "bg-secondary text-muted-foreground" }}
                    name="Admin"
                    extra={<CountBadge count={attention?.bugs_new ?? 0} />}
                  />
                )}
              </>
            )}
          </RowList>
        </section>
      ))}

      <button
        type="button"
        onClick={signOut}
        // On a computer the sidebar has Sign out: once on each screen.
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-card border bg-card px-4 text-base font-medium text-problem hover:bg-accent/60 md:hidden"
      >
        <LogOut className="h-5 w-5" aria-hidden /> Sign out
      </button>
    </div>
  );
}
