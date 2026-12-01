/**
 * Me › Account (spec 049 F): getting started, follow-up days, export, report
 * a problem and delete. Moved here from the old Settings page; follow-up days
 * is new (the value always existed, it just had no control).
 */
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Bug, Check, Download, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { errorText } from "@/components/scout/errorText";
import { createClient } from "@/lib/supabase/client";
import { useProfile, useUpdateProfile } from "@/hooks/useProfile";
import { useOnboarding, useUpdateOnboarding } from "@/hooks/useOnboarding";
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

/** The follow-up days the server accepts. */
export const FOLLOW_UP_MIN = 1;
export const FOLLOW_UP_MAX = 90;

/** "7" → 7; anything outside 1–90 or not a whole number → null. */
export function parseFollowUpDays(text: string): number | null {
  if (!/^\d{1,2}$/.test(text.trim())) return null;
  const n = Number(text.trim());
  return n >= FOLLOW_UP_MIN && n <= FOLLOW_UP_MAX ? n : null;
}

/** How many days after applying (with no news) Today says "follow up". */
export function FollowUpDaysCard() {
  const { data: profile } = useProfile();
  const update = useUpdateProfile();
  const current = profile?.follow_up_days ?? DEFAULT_FOLLOW_UP_DAYS;
  const [text, setText] = useState(String(current));
  const [saved, setSaved] = useState(false);
  useEffect(() => setText(String(current)), [current]);
  const days = parseFollowUpDays(text);
  const dirty = days !== null && days !== current;

  const save = () => {
    if (days === null) return;
    update.mutate(
      { follow_up_days: days },
      {
        onSuccess: (updated) => {
          // What the server kept, not what was typed (spec 050 B).
          if (updated?.follow_up_days !== days) {
            toast.error("Follow-up days didn't save. Try again.");
            return;
          }
          toast.success(`Follow-up days saved: ${days}`);
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
        },
        onError: (e) => toast.error(errorText(e, "Couldn't save follow-up days. Try again.")),
      },
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Follow-up days</CardTitle>
        <CardDescription>
          After you apply, Today reminds you to follow up when there&apos;s been no news for this
          many days.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <Label htmlFor="follow-up-days">Days</Label>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Input
            id="follow-up-days"
            inputMode="numeric"
            className="h-11 w-24 md:h-9"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-invalid={days === null}
          />
          <Button type="submit" className="h-11 gap-1.5 md:h-9" disabled={!dirty || update.isPending}>
            {update.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : saved ? (
              <Check className="h-4 w-4" aria-hidden />
            ) : null}
            {saved ? "Saved" : "Save"}
          </Button>
        </form>
        {days === null && (
          <p role="alert" className="text-xs text-destructive">
            A number from {FOLLOW_UP_MIN} to {FOLLOW_UP_MAX}.
          </p>
        )}
        {update.isError && (
          <p role="alert" className="text-xs text-destructive">
            Couldn&apos;t save it. Try again.
          </p>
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
      const supabase = createClient();
      await supabase.auth.signOut();
      window.location.href = "/login";
    },
    onError: (e) => toast.error(errorText(e, "Couldn't delete your account. Try again.")),
  });

  const canDelete = confirmation === email && !deleteAccount.isPending;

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
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                placeholder={email}
                autoComplete="off"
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
                  onSuccess: () => toast.success(on ? "Getting started is back in Today" : "Getting started hidden"),
                  onError: (e) => toast.error(errorText(e, "Couldn't change that. Try again.")),
                },
              )
            }
          />
        </label>
        <Button
          variant="outline"
          className="self-start"
          disabled={update.isPending}
          onClick={() =>
            update.mutate(
              { welcome_done: false },
              {
                onSuccess: () => navigate("/welcome"),
                onError: (e) => toast.error(errorText(e, "Couldn't open the welcome. Try again.")),
              },
            )
          }
        >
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
