import { useEffect, useRef, useState } from "react";
import { AsYouType, isValidPhoneNumber } from "libphonenumber-js";
import { BriefcaseBusiness, Check, Loader2, Sparkles } from "lucide-react";
import { US_STATES, COUNTRIES, NOTICE_PERIODS } from "@/lib/form-options";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useApplicationProfile,
  useUpdateApplicationProfile,
  useFillProfileFromResume,
  type ApplicationProfile,
} from "@/hooks/useApplicationProfile";
import { useOnboarding, useUpdateOnboarding } from "@/hooks/useOnboarding";
import { useResumes } from "@/hooks/useAI";
import { useWarnBeforeLeave } from "@/hooks/useWarnBeforeLeave";
import { useSavePart } from "@/components/kit";

/** Fields counted toward the completeness hint (what autofill can use). */
const COMPLETENESS_KEYS: (keyof ApplicationProfile)[] = [
  "first_name",
  "last_name",
  "phone",
  "city",
  "linkedin_url",
  "github_url",
  "authorized_to_work",
  "requires_sponsorship",
  "willing_to_relocate",
  "desired_salary",
];

/** A field's name as the form shows it, for "Filled from your résumé: …". */
const FIELD_LABEL: Partial<Record<keyof ApplicationProfile, string>> = {
  first_name: "First name",
  middle_name: "Middle name",
  last_name: "Last name",
  preferred_name: "Name you go by",
  preferred_last_name: "Last name you go by",
  email: "Email for applications",
  phone: "Phone",
  address_line1: "Address line 1",
  address_line2: "Address line 2",
  city: "City",
  postal_code: "Postal / ZIP code",
  state: "State",
  country: "Country",
  linkedin_url: "LinkedIn URL",
  github_url: "GitHub URL",
  portfolio_url: "Portfolio URL",
};

/** "linkedin_url" → "LinkedIn URL"; a field with no label here reads as words. */
export function fieldLabel(key: string): string {
  const label = FIELD_LABEL[key as keyof ApplicationProfile];
  if (label) return label;
  const words = key.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Radix Select forbids empty values — tri-state yes/no/unanswered sentinels.
const UNSET = "unset";

// The phone's country (spec 044): a site's code picker gets it, never the number.
const PHONE_COUNTRIES: [string, string][] = [
  ["US", "United States (+1)"],
  ["CA", "Canada (+1)"],
  ["MX", "Mexico (+52)"],
  ["GB", "United Kingdom (+44)"],
  ["IN", "India (+91)"],
  ["DE", "Germany (+49)"],
  ["AU", "Australia (+61)"],
];
// The phone's kind (spec 056): what a "Phone Device Type" list gets. Mobile when unset.
const PHONE_TYPES: [NonNullable<ApplicationProfile["phone_type"]>, string][] = [
  ["mobile", "Mobile"],
  ["home", "Home"],
  ["work", "Work"],
];
// Common answers to "How did you hear about us?": each site's own wording is matched.
const HOW_HEARD = ["LinkedIn", "Indeed", "Company website", "Glassdoor", "A friend", "Job fair"];

/** Format a phone as the user types — "(555) 010-0199" like real forms do.
 *  Numbers starting with "+" format internationally. */
function formatPhone(raw: string): string {
  if (!raw) return "";
  return new AsYouType(raw.startsWith("+") ? undefined : "US").input(raw);
}

/** A phone is acceptable when empty or actually dialable (libphonenumber —
 *  the same validation real application forms use). */
function phoneOk(value: string | null): boolean {
  if (!value) return true;
  return value.startsWith("+")
    ? isValidPhoneNumber(value)
    : isValidPhoneNumber(value, "US");
}

/** "linkedin.com/in/me" → "https://linkedin.com/in/me" on blur. */
function normalizeUrl(value: string | null): string | null {
  if (!value) return null;
  const v = value.trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  return v.includes(".") ? `https://${v}` : v;
}

function TriState({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: boolean | null;
  onChange: (v: boolean | null) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value === null ? UNSET : value ? "yes" : "no"}
        onValueChange={(v) => onChange(v === UNSET ? null : v === "yes")}
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={UNSET}>Not answered</SelectItem>
          <SelectItem value="yes">Yes</SelectItem>
          <SelectItem value="no">No</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

/** Which part of the profile a short Me page shows (spec 061, US6); all of it
 * when none is given. Each part still saves the whole profile it loaded. */
export type ProfilePart = "contact" | "pay" | "screening";

const PART_TITLE: Record<ProfilePart, string> = {
  contact: "Contact and links",
  pay: "For applications",
  screening: "Work authorization",
};
const PART_LINE: Record<ProfilePart, string> = {
  contact: "Job Catcher fills these on every application.",
  pay: "What applications ask about pay and starting.",
  screening: "Yes or no questions applications ask every time.",
};

/** How much of the profile is filled in, 0 to 100: Me's "Profile 90% done". */
export function profileDone(profile: ApplicationProfile | null | undefined): number | null {
  if (!profile) return null;
  const filled = COMPLETENESS_KEYS.filter((k) => profile[k] !== null && profile[k] !== "").length;
  return Math.round((filled / COMPLETENESS_KEYS.length) * 100);
}

/** What this card saves: Languages and Sensitive answers have their own
 * cards (and Save), so they're never sent back from here. */
function mineOf(profile: ApplicationProfile): Partial<ApplicationProfile> {
  const mine: Partial<ApplicationProfile> = { ...profile };
  delete mine.languages;
  delete mine.sensitive_answers;
  return mine;
}

/**
 * The "profile vault": every answer job applications keep asking for, filled
 * once. This is the data source for the extension's ATS autofill.
 */
export function ApplicationProfileCard({ part }: { part?: ProfilePart } = {}) {
  const show = (p: ProfilePart) => !part || part === p;
  const { data: saved, isLoading } = useApplicationProfile();
  const update = useUpdateApplicationProfile();
  const reviewed = useUpdateOnboarding();
  const { data: onboarding } = useOnboarding();
  // Getting started's "Check your profile" ticks from here even when nothing
  // needs changing (Save only shows after a change).
  const needsReview = onboarding?.items.some((i) => i.key === "profile" && !i.done) ?? false;
  const fillFromResume = useFillProfileFromResume();
  const { data: resumes = [] } = useResumes();
  const hasResume = resumes.some((r) => r.is_active);
  const [filledMsg, setFilledMsg] = useState<string | null>(null);
  const [form, setForm] = useState<ApplicationProfile | null>(null);
  // A start date typed only in part (no year yet): the box reads as empty, so
  // Save says so rather than quietly saving nothing (spec 056 D1).
  const startRef = useRef<HTMLInputElement>(null);
  const [startProblem, setStartProblem] = useState(false);
  // Typed here but not saved (spec 056 D1): said beside Save, asked before a reload.
  const unsaved = !!form && !!saved && JSON.stringify(mineOf(form)) !== JSON.stringify(mineOf(saved));
  useWarnBeforeLeave(unsaved);
  // On a short Me page: the page's one Save bar saves it (spec 061 FR-012).
  const scoped = useSavePart({
    dirty: unsaved,
    discard: () => {
      setStartProblem(false);
      if (saved) setForm(saved);
    },
    save: async () => {
      if (!form) return;
      if (!phoneOk(form.phone)) throw new Error("That phone number doesn't look real.");
      if (startRef.current?.validity.badInput) {
        setStartProblem(true);
        throw new Error("Finish the start date or clear it.");
      }
      const sent = mineOf(form);
      const stored = await update.mutateAsync(sent);
      setForm((f) => (f && JSON.stringify(mineOf(f)) === JSON.stringify(sent) ? stored : f));
      reviewed.mutate({ profile_reviewed: true });
    },
  });

  // Load the saved profile into local form state once it arrives.
  useEffect(() => {
    if (saved && !form) setForm(saved);
  }, [saved, form]);

  const handleFillFromResume = () => {
    setFilledMsg(null);
    fillFromResume.mutate(undefined, {
      onSuccess: (result) => {
        // Merge server-filled values into the form, but only where the LOCAL
        // form is still empty — unsaved typing is never clobbered either.
        setForm((f) => {
          if (!f) return result.profile;
          const merged = { ...f };
          for (const key of result.filled as (keyof ApplicationProfile)[]) {
            if (merged[key] === null || merged[key] === "") {
              merged[key] = result.profile[key] as never;
            }
          }
          return merged;
        });
        setFilledMsg(
          result.filled.length
            ? `Filled from your résumé: ${result.filled.map(fieldLabel).join(", ")}`
            : "Nothing new found. Your résumé doesn't say more than what's already here.",
        );
      },
    });
  };

  if (isLoading || !form) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Application Profile</CardTitle>
        </CardHeader>
        <CardContent>
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  const filled = COMPLETENESS_KEYS.filter((k) => {
    const v = form[k];
    return v !== null && v !== "";
  }).length;

  const set = <K extends keyof ApplicationProfile>(key: K, value: ApplicationProfile[K]) =>
    setForm((f) => (f ? { ...f, [key]: value } : f));

  const text = (key: keyof ApplicationProfile) => ({
    value: (form[key] as string | null) ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      set(key, (e.target.value || null) as ApplicationProfile[typeof key]),
  });

  // Save is blocked while the phone is invalid — like a real form would.
  const canSave = phoneOk(form.phone) && !update.isPending;
  const handleSave = () => {
    if (!canSave) return;
    if (startRef.current?.validity.badInput) {
      setStartProblem(true);
      return;
    }
    setStartProblem(false);
    // Saving the profile is what "Check your profile" on Getting started means.
    const sent = mineOf(form);
    update.mutate(sent, {
      onSuccess: (stored) => {
        // The form shows what was stored ("us" → "US"), unless typing went on meanwhile.
        setForm((f) => (f && JSON.stringify(mineOf(f)) === JSON.stringify(sent) ? stored : f));
        reviewed.mutate({ profile_reviewed: true });
      },
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between text-base">
          {/* On a short Me page the section's label already names it. */}
          <span className={part ? "sr-only" : "flex items-center gap-1.5"}>
            <BriefcaseBusiness className="h-4 w-4" aria-hidden />
            {part ? PART_TITLE[part] : "Application Profile"}
          </span>
          {show("contact") && (
            <span className="text-xs font-normal text-muted-foreground">
              {filled}/{COMPLETENESS_KEYS.length} filled
            </span>
          )}
        </CardTitle>
        <CardDescription>
          {part
            ? PART_LINE[part]
            : "Answer these once — applications ask for them every time. This powers one-click form autofill on job applications."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {show("contact") && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="ap-first">First name</Label>
            <Input id="ap-first" autoComplete="given-name" {...text("first_name")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-middle">Middle name</Label>
            <Input id="ap-middle" autoComplete="additional-name" {...text("middle_name")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-last">Last name</Label>
            <Input id="ap-last" autoComplete="family-name" {...text("last_name")} />
          </div>
          {/* One name rule (spec 044): the name you go by, in its own box. */}
          <div className="space-y-1.5">
            <Label htmlFor="ap-preferred">Name you go by</Label>
            <Input id="ap-preferred" autoComplete="nickname" placeholder={form.first_name || "Same as first name"} {...text("preferred_name")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-preferred-last">Last name you go by</Label>
            <Input id="ap-preferred-last" placeholder={form.last_name || "Same as last name"} {...text("preferred_last_name")} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="ap-email">Email for applications</Label>
            <Input id="ap-email" type="email" autoComplete="email" placeholder="Your account email" {...text("email")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-phone">Phone</Label>
            <Input
              id="ap-phone"
              type="tel"
              autoComplete="tel"
              placeholder="(555) 010-0199"
              value={form.phone ?? ""}
              onChange={(e) => set("phone", formatPhone(e.target.value) || null)}
              aria-invalid={!phoneOk(form.phone)}
              className={!phoneOk(form.phone) ? "border-destructive" : undefined}
            />
            {!phoneOk(form.phone) && (
              <p className="text-xs text-destructive">
                That doesn't look like a real phone number.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-phone-country">Phone country</Label>
            <Select
              value={form.phone_country ?? UNSET}
              onValueChange={(v) => set("phone_country", v === UNSET ? null : v)}
            >
              <SelectTrigger id="ap-phone-country">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={UNSET}>From my country</SelectItem>
                {PHONE_COUNTRIES.map(([code, name]) => (
                  <SelectItem key={code} value={code}>
                    {name}
                  </SelectItem>
                ))}
                {form.phone_country && !PHONE_COUNTRIES.some(([c]) => c === form.phone_country) && (
                  <SelectItem value={form.phone_country}>{form.phone_country}</SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-phone-type">Phone type</Label>
            <Select
              value={form.phone_type ?? "mobile"}
              onValueChange={(v) => set("phone_type", v as ApplicationProfile["phone_type"])}
            >
              <SelectTrigger id="ap-phone-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PHONE_TYPES.map(([value, name]) => (
                  <SelectItem key={value} value={value}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="ap-addr1">Address line 1</Label>
            <Input
              id="ap-addr1"
              autoComplete="address-line1"
              placeholder="Street address, P.O. Box…"
              {...text("address_line1")}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="ap-addr2">Address line 2</Label>
            <Input
              id="ap-addr2"
              autoComplete="address-line2"
              placeholder="Apt, suite, unit (optional)"
              {...text("address_line2")}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-city">City</Label>
            <Input id="ap-city" autoComplete="address-level2" {...text("city")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-zip">Postal / ZIP code</Label>
            <Input id="ap-zip" autoComplete="postal-code" {...text("postal_code")} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-state">State</Label>
            {/* US → pick from the real state list; elsewhere → free text. */}
            {!form.country || form.country === "United States" ? (
              <Select
                value={form.state ?? UNSET}
                onValueChange={(v) => set("state", v === UNSET ? null : v)}
              >
                <SelectTrigger id="ap-state">
                  <SelectValue placeholder="Select a state…" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={UNSET}>Not set</SelectItem>
                  {/* A state typed before ("OR") stays when the country
                      becomes the United States (spec 044): never cleared. */}
                  {form.state && !(US_STATES as readonly string[]).includes(form.state) && (
                    <SelectItem value={form.state}>{form.state}</SelectItem>
                  )}
                  {US_STATES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input id="ap-state" placeholder="State / region" {...text("state")} />
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-country">Country</Label>
            <Select
              value={form.country ?? UNSET}
              onValueChange={(v) => set("country", v === UNSET ? null : v)}
            >
              <SelectTrigger id="ap-country">
                <SelectValue placeholder="Select a country…" />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                <SelectItem value={UNSET}>Not set</SelectItem>
                {COUNTRIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        )}

        {show("contact") && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="ap-linkedin">LinkedIn URL</Label>
            <Input
              id="ap-linkedin"
              placeholder="linkedin.com/in/…"
              {...text("linkedin_url")}
              onBlur={() => set("linkedin_url", normalizeUrl(form.linkedin_url))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-github">GitHub URL</Label>
            <Input
              id="ap-github"
              placeholder="github.com/…"
              {...text("github_url")}
              onBlur={() => set("github_url", normalizeUrl(form.github_url))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-portfolio">Portfolio URL</Label>
            <Input
              id="ap-portfolio"
              placeholder="yoursite.dev"
              {...text("portfolio_url")}
              onBlur={() => set("portfolio_url", normalizeUrl(form.portfolio_url))}
            />
          </div>
        </div>
        )}

        {show("screening") && (
        <div className="grid gap-3 sm:grid-cols-3">
          <TriState
            id="ap-auth"
            label="Authorized to work in the US?"
            value={form.authorized_to_work}
            onChange={(v) => set("authorized_to_work", v)}
          />
          <TriState
            id="ap-sponsor"
            label="Require sponsorship?"
            value={form.requires_sponsorship}
            onChange={(v) => set("requires_sponsorship", v)}
          />
          <TriState
            id="ap-relocate"
            label="Willing to relocate?"
            value={form.willing_to_relocate}
            onChange={(v) => set("willing_to_relocate", v)}
          />
          <TriState
            id="ap-citizen"
            label="Citizen of your country?"
            value={form.citizen ?? null}
            onChange={(v) => set("citizen", v)}
          />
          <TriState
            id="ap-based-in"
            label="Live in your country now?"
            value={form.based_in_country ?? null}
            onChange={(v) => set("based_in_country", v)}
          />
          {part === "screening" && (
            <TriState id="ap-over18" label="18 or older?" value={form.over_18 ?? null} onChange={(v) => set("over_18", v)} />
          )}
        </div>
        )}

        {show("pay") && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="ap-salary">Desired salary (yearly USD)</Label>
            <Input
              id="ap-salary"
              type="number"
              min={0}
              value={form.desired_salary ?? ""}
              onChange={(e) =>
                set("desired_salary", e.target.value === "" ? null : Number(e.target.value))
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-notice">Notice period</Label>
            <Select
              value={form.notice_period ?? UNSET}
              onValueChange={(v) => set("notice_period", v === UNSET ? null : v)}
            >
              <SelectTrigger id="ap-notice">
                <SelectValue placeholder="Select…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={UNSET}>Not set</SelectItem>
                {NOTICE_PERIODS.map((n) => (
                  <SelectItem key={n} value={n}>
                    {n}
                  </SelectItem>
                ))}
                {/* Preserve a custom value saved before this became a dropdown. */}
                {form.notice_period &&
                  !NOTICE_PERIODS.includes(
                    form.notice_period as (typeof NOTICE_PERIODS)[number],
                  ) && (
                    <SelectItem value={form.notice_period}>{form.notice_period}</SelectItem>
                  )}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-start">Earliest start date</Label>
            <Input
              id="ap-start"
              ref={startRef}
              type="date"
              aria-invalid={startProblem}
              className={startProblem ? "border-destructive" : undefined}
              value={/^\d{4}-\d{2}-\d{2}$/.test(form.start_date ?? "") ? form.start_date! : ""}
              onChange={(e) => {
                setStartProblem(false);
                set("start_date", e.target.value || null);
              }}
            />
            {startProblem && (
              <p role="alert" className="text-xs text-destructive">
                Finish the date (month, day and year) or clear it, then save.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ap-heard">How you usually hear of jobs</Label>
            <Input id="ap-heard" list="ap-heard-list" placeholder="LinkedIn" {...text("how_heard")} />
            <datalist id="ap-heard-list">
              {HOW_HEARD.map((h) => (
                <option key={h} value={h} />
              ))}
            </datalist>
          </div>
          {!part && (
            <TriState id="ap-over18" label="18 or older?" value={form.over_18 ?? null} onChange={(v) => set("over_18", v)} />
          )}
        </div>
        )}

        {(!scoped || show("contact")) && (
        <div className="flex flex-wrap items-center gap-3">
          {!scoped && (
          <Button onClick={handleSave} disabled={!canSave} className="gap-2">
            {update.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : update.isSuccess && !unsaved ? (
              <Check className="h-4 w-4" />
            ) : null}
            {update.isPending ? "Saving…" : update.isSuccess && !unsaved ? "Saved" : "Save profile"}
          </Button>
          )}
          {show("contact") && (
          <Button
            variant="outline"
            onClick={handleFillFromResume}
            disabled={!hasResume || fillFromResume.isPending}
            title={hasResume ? undefined : "Upload a résumé in Me › Résumés first"}
            className="gap-2"
          >
            {fillFromResume.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {fillFromResume.isPending ? "Reading résumé…" : "Fill from résumé"}
          </Button>
          )}
          {show("contact") && needsReview && !unsaved && (
            <Button
              variant="outline"
              onClick={() => reviewed.mutate({ profile_reviewed: true })}
              disabled={reviewed.isPending}
              className="gap-2"
            >
              {reviewed.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              Looks right
            </Button>
          )}
          {!scoped && unsaved && !update.isPending && (
            <span role="status" className="text-xs font-medium text-needs">
              Not saved yet
            </span>
          )}
          {!scoped && update.isError && (
            <span className="text-xs text-destructive">
              Couldn't save. Check the email, and that links start with https://
            </span>
          )}
          {reviewed.isError && (
            <span role="alert" className="text-xs text-destructive">
              Couldn't save. Try again.
            </span>
          )}
          {fillFromResume.isError && (
            <span className="text-xs text-destructive">
              Couldn't read your résumé. Try again in a minute.
            </span>
          )}
        </div>
        )}
        {filledMsg && <p className="text-xs text-muted-foreground">{filledMsg}</p>}
        {!hasResume && show("contact") && (
          <p className="text-xs text-muted-foreground">
            Tip: upload a résumé in Me › Résumés and this can fill itself.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
