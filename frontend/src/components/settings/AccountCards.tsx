/**
 * Me › Account (spec 049 F): getting started, follow-up days, export, report
 * a problem and delete. Moved here from the old Settings page; follow-up days
 * is new (the value always existed, it just had no control).
 */
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Bug, Download, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { errorText } from "@/components/scout/errorText";
import { signOutOnPurpose } from "@/lib/session";
import { useProfile, useUpdateProfile } from "@/hooks/useProfile";
import { useOnboarding, useUpdateOnboarding } from "@/hooks/useOnboarding";
import { gettingStartedOpen } from "@/components/onboarding/GettingStarted";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ReportProblemDialog } from "@/components/bugs/ReportProblem";
import { api, getAccessToken, API_BASE } from "@/lib/api";
import { DEFAULT_FOLLOW_UP_DAYS } from "@/lib/checkIn";
import { SavedTick } from "@/components/kit";

/** The follow-up days the server accepts. */
export const FOLLOW_UP_MIN = 1;
export const FOLLOW_UP_MAX = 90;

/** "7" → 7; anything outside 1–90 or not a whole number → null. */
export function parseFollowUpDays(text: string): number | null {
  if (!/^\d{1,2}$/.test(text.trim())) return null;
  const n = Number(text.trim());
  return n >= FOLLOW_UP_MIN && n <= FOLLOW_UP_MAX ? n : null;
}

/** The usual choices for follow-up days (any saved 1–90 is shown too). */
export const FOLLOW_UP_CHOICES = [3, 5, 7, 10, 14, 21, 30];

/**
 * How many days after applying (with no news) Today says "follow up". A
 * choice: it saves the moment it's picked, says "Saved ✓", and goes back to
 * what was saved when it can't (spec 061 FR-012).
 */
export function FollowUpDaysCard() {
  const { data: profile } = useProfile();
  const update = useUpdateProfile();
  const current = profile?.follow_up_days ?? DEFAULT_FOLLOW_UP_DAYS;
  const [shown, setShown] = useState(current);
  const [state, setState] = useState<"idle" | "saved" | "error">("idle");
  // "Other…": any whole number from 1 to 90, typed, with its own Save.
  const [other, setOther] = useState<string | null>(null);
  const typed = other === null ? null : parseFollowUpDays(other);
  useEffect(() => {
    if (!update.isPending) setShown(current);
  }, [current, update.isPending]);
  useEffect(() => {
    if (state !== "saved") return;
    const t = window.setTimeout(() => setState("idle"), 2000);
    return () => window.clearTimeout(t);
  }, [state]);
  const choices = [...new Set([...FOLLOW_UP_CHOICES, current])].sort((a, b) => a - b);

  const pick = (days: number) => {
    const before = shown;
    setShown(days);
    setState("idle");
    update.mutate(
      { follow_up_days: days },
      {
        onSuccess: (updated) => {
          // What the server kept, not what was picked (spec 050 B).
          if (updated?.follow_up_days !== days) {
            setShown(before);
            setState("error");
            return;
          }
          setState("saved");
        },
        onError: (e) => {
          setShown(before);
          setState("error");
          toast.error(errorText(e, "Couldn't save follow-up days. Try again."));
        },
      },
    );
  };

  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
        <div className="min-w-0 flex-1 basis-56 space-y-0.5">
          <Label htmlFor="follow-up-days" className="text-sm font-medium">
            Follow up after
          </Label>
          <p className="text-xs text-muted-foreground">
            After you apply, Today reminds you to follow up when there&apos;s been no news for this long.
          </p>
        </div>
        <span className="flex items-center gap-2">
          {state === "saved" && <SavedTick />}
          {state === "error" && (
            <span role="alert" className="text-sm text-problem">
              Couldn&apos;t save. Try again.
            </span>
          )}
          <select
            id="follow-up-days"
            className="h-11 rounded-lg border border-input bg-card px-3 text-base md:h-9 md:text-sm"
            value={other !== null ? "other" : shown}
            disabled={update.isPending}
            onChange={(e) => {
              if (e.target.value === "other") return setOther("");
              setOther(null);
              pick(Number(e.target.value));
            }}
          >
            {choices.map((d) => (
              <option key={d} value={d}>
                {d} {d === 1 ? "day" : "days"}
              </option>
            ))}
            <option value="other">Other…</option>
          </select>
        </span>
        {other !== null && (
          <form
            className="flex w-full flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (typed === null) return;
              pick(typed);
              setOther(null);
            }}
          >
            <Label htmlFor="follow-up-other" className="text-sm">
              Days
            </Label>
            <Input
              id="follow-up-other"
              inputMode="numeric"
              autoFocus
              className="h-11 w-24 md:h-9"
              value={other}
              onChange={(e) => setOther(e.target.value)}
              aria-invalid={other !== "" && typed === null}
            />
            <Button type="submit" className="h-11 md:h-9" disabled={typed === null || update.isPending}>
              Save
            </Button>
            {other !== "" && typed === null && (
              <p role="alert" className="w-full text-xs text-problem">
                A number from {FOLLOW_UP_MIN} to {FOLLOW_UP_MAX}.
              </p>
            )}
          </form>
        )}
      </CardContent>
    </Card>
  );
}

/** Report a problem (spec 044): anyone can tell us what went wrong. */
export function ReportProblemCard() {
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Report a problem</CardTitle>
        <CardDescription>
          Something broken or confusing? Tell us in a few words and we&apos;ll look into it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" className="gap-2" onClick={() => setOpen(true)}>
          <Bug className="h-4 w-4" aria-hidden /> Report a problem
        </Button>
        <ReportProblemDialog open={open} onOpenChange={setOpen} />
      </CardContent>
    </Card>
  );
}

export function DataExportCard() {
  const [downloading, setDownloading] = useState(false);

  const handleExport = async () => {
    setDownloading(true);
    try {
      const token = await getAccessToken();
      const res = await fetch(`${API_BASE}/v1/users/me/export`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "job_enhancer_export.json";
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Your data is downloading", { description: "job_enhancer_export.json" });
    } catch {
      toast.error("Couldn't export your data. Try again.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Export your data</CardTitle>
        <CardDescription>
          Download all your saved jobs, folders, stages and documents as one JSON file.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" onClick={handleExport} disabled={downloading} className="gap-2">
          {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          Export data
        </Button>
      </CardContent>
    </Card>
  );
}

export function DeleteAccountCard({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");

  const deleteAccount = useMutation({
    mutationFn: () => api.delete("/v1/users/me"),
    onSuccess: async () => {
      toast.success("Your account is deleted");
      await signOutOnPurpose();
      window.location.href = "/login";
    },
    onError: (e) => toast.error(errorText(e, "Couldn't delete your account. Try again.")),
  });

  // A phone capitalizes the first letter and may add a space: both are fine.
  const canDelete =
    !!email && confirmation.trim().toLowerCase() === email.toLowerCase() && !deleteAccount.isPending;

  return (
    <Card className="border-destructive/50">
      <CardHeader>
        <CardTitle className="text-base text-destructive">Delete account</CardTitle>
        <CardDescription>
          Permanently delete your account and all associated data. This action cannot be undone.
          Shared job listings will remain for other users.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button variant="destructive" className="gap-2">
              <Trash2 className="h-4 w-4" />
              Delete account
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Are you absolutely sure?</DialogTitle>
              <DialogDescription>
                This will permanently delete your account. Type your email address to confirm.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="confirm-email">Type <strong>{email}</strong> to confirm</Label>
              <Input
                id="confirm-email"
                type="email"
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                placeholder={email}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={!canDelete}
                onClick={() => deleteAccount.mutate()}
              >
                {deleteAccount.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  "Delete my account"
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}

/** Getting started and the Welcome can always come back (spec 019). */
export function GettingStartedCard() {
  const { data } = useOnboarding();
  const update = useUpdateOnboarding();
  const navigate = useNavigate();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Getting started</CardTitle>
        <CardDescription>The setup list in Today, and the welcome tour.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <label className="flex items-center justify-between gap-3 text-sm">
          Show Getting started
          <Switch
            checked={data ? !data.checklist_hidden : true}
            disabled={!data || update.isPending}
            onCheckedChange={(on) =>
              update.mutate(
                { checklist_hidden: !on },
                {
                  onSuccess: (now) =>
                    toast.success(
                      !on
                        ? "Getting started hidden"
                        : gettingStartedOpen(now)
                          ? "Getting started is back in Today"
                          : "Getting started is on. Everything on it is done already.",
                    ),
                  onError: (e) => toast.error(errorText(e, "Couldn't change that. Try again.")),
                },
              )
            }
          />
        </label>
        {/* Only opens it, like Getting started's own link: a finished Welcome
            opened again starts at step 1, and stays finished. */}
        <Button variant="outline" className="self-start" onClick={() => navigate("/welcome")}>
          Show the welcome again
        </Button>
      </CardContent>
    </Card>
  );
}

/** The account's email, for Delete's "type it to confirm". */
export function useAccountEmail(): string {
  const { data: profile } = useProfile();
  return profile?.email ?? "";
}
