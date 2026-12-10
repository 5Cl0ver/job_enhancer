/**
 * What I'm looking for (spec 049 D): the ONE place minimum pay, where you
 * want to work, words to avoid and companies to skip are set. Every bot,
 * Claude Scout, scoring and Claude's profile text use these; a résumé type or
 * a bot can change one for itself only.
 */
import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  type LookingFor,
  type LookingForInput,
  type RemoteRule,
  useLookingFor,
  useSaveLookingFor,
} from "@/hooks/useLookingFor";
import type { BotPay } from "@/lib/bots";
import { useSavePart } from "@/components/kit";

const PERIODS: BotPay["period"][] = ["hour", "day", "week", "month", "year"];
const REMOTE: [RemoteRule, string][] = [
  ["no", "Near the place"],
  ["any", "Near or remote"],
  ["only", "Remote only"],
];

interface Form {
  amount: string;
  currency: string;
  period: BotPay["period"];
  place: string;
  country: string;
  radius: string;
  unit: "mi" | "km";
  remote: RemoteRule;
  avoid: string;
  companies: string;
}

function toForm(p: LookingFor): Form {
  return {
    amount: p.min_pay?.amount ? String(p.min_pay.amount) : "",
    currency: p.min_pay?.currency ?? "USD",
    period: p.min_pay?.period ?? "year",
    place: p.search_place?.text ?? "",
    country: p.search_place?.country ?? "",
    radius: p.search_radius ? String(p.search_radius) : "",
    unit: p.search_radius_unit,
    remote: p.remote_rule,
    avoid: (p.avoid_words ?? []).join(", "),
    companies: (p.skip_companies ?? []).join("\n"),
  };
}

function toInput(f: Form): LookingForInput {
  const amount = Number(f.amount) || 0;
  const list = (s: string, sep: RegExp) =>
    s
      .split(sep)
      .map((w) => w.trim())
      .filter(Boolean);
  return {
    min_pay: amount
      ? { amount, currency: f.currency.trim().toUpperCase() || "USD", period: f.period }
      : null,
    search_place:
      f.place.trim() || f.country.trim()
        ? { text: f.place.trim() || null, country: f.country.trim().toUpperCase() || null }
        : null,
    search_radius: Number(f.radius) || null,
    search_radius_unit: f.unit,
    remote_rule: f.remote,
    avoid_words: list(f.avoid, /,|\n/),
    skip_companies: list(f.companies, /\n/),
  };
}

export function LookingForCard() {
  const { data, isLoading } = useLookingFor();
  const save = useSaveLookingFor();
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (data && !form) setForm(toForm(data));
  }, [data, form]);

  // On Me › What I want: the page's one Save bar saves it (spec 061 FR-012).
  const dirty =
    !!form && !!data && JSON.stringify(toInput(form)) !== JSON.stringify(toInput(toForm(data)));
  const scoped = useSavePart({
    dirty,
    discard: () => data && setForm(toForm(data)),
    save: async () => {
      if (!form) return;
      setForm(toForm(await save.mutateAsync(toInput(form))));
    },
  });

  if (isLoading || !form || !data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">What I'm looking for</CardTitle>
        </CardHeader>
        <CardContent>
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden />
        </CardContent>
      </Card>
    );
  }

  const set = (change: Partial<Form>) => {
    setSaved(false);
    setForm((f) => (f ? { ...f, ...change } : f));
  };
  const address = data.address_place?.text;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">What I'm looking for</CardTitle>
        <CardDescription>
          Set once. Every bot, Claude Scout and your profile for Claude use these. A bot or
          résumé type can change one for itself only.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">Minimum pay</legend>
          <div className="grid grid-cols-[1fr_auto_auto] items-end gap-2">
            <Input
              aria-label="Minimum pay"
              type="number"
              min={0}
              inputMode="decimal"
              placeholder="Any pay"
              value={form.amount}
              onChange={(e) => set({ amount: e.target.value })}
            />
            <Input
              aria-label="Currency"
              className="w-20 uppercase"
              maxLength={3}
              value={form.currency}
              onChange={(e) => set({ currency: e.target.value.toUpperCase() })}
            />
            <select
              aria-label="Per"
              className="h-9 rounded-md border bg-background px-2"
              value={form.period}
              onChange={(e) => set({ period: e.target.value as BotPay["period"] })}
            >
              {PERIODS.map((p) => (
                <option key={p} value={p}>
                  a {p}
                </option>
              ))}
            </select>
          </div>
        </fieldset>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Where I want to work</legend>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Remote">
            {REMOTE.map(([v, label]) => (
              <Button
                key={v}
                size="sm"
                type="button"
                variant={form.remote === v ? "default" : "outline"}
                aria-pressed={form.remote === v}
                onClick={() => set({ remote: v })}
              >
                {label}
              </Button>
            ))}
          </div>
          {form.remote !== "only" && (
            <div className="grid grid-cols-[1fr_auto_auto] items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="lf-place">Place</Label>
                <Input
                  id="lf-place"
                  value={form.place}
                  placeholder={address || "Town, region"}
                  onChange={(e) => set({ place: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="lf-radius">Within</Label>
                <Input
                  id="lf-radius"
                  type="number"
                  min={1}
                  className="w-20"
                  value={form.radius}
                  onChange={(e) => set({ radius: e.target.value })}
                />
              </div>
              <select
                aria-label="Unit"
                className="h-9 rounded-md border bg-background px-2"
                value={form.unit}
                onChange={(e) => set({ unit: e.target.value as "mi" | "km" })}
              >
                <option value="mi">mi</option>
                <option value="km">km</option>
              </select>
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="lf-country">Country (2 letters)</Label>
            <Input
              id="lf-country"
              className="w-20 uppercase"
              maxLength={2}
              placeholder={data.address_place?.country ?? ""}
              value={form.country}
              onChange={(e) => set({ country: e.target.value.toUpperCase() })}
            />
          </div>
          {!form.place && address && (
            <p className="text-xs text-muted-foreground">Empty: your address ({address}).</p>
          )}
        </fieldset>

        <div className="space-y-1.5">
          <Label htmlFor="lf-avoid">Skip jobs with these words</Label>
          <Input
            id="lf-avoid"
            placeholder="Senior, Commission only"
            value={form.avoid}
            onChange={(e) => set({ avoid: e.target.value })}
          />
          <p className="text-xs text-muted-foreground">Separate with commas.</p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="lf-companies">Companies to skip (one per line)</Label>
          <textarea
            id="lf-companies"
            className="min-h-16 w-full rounded-md border bg-background p-2 text-sm"
            value={form.companies}
            onChange={(e) => set({ companies: e.target.value })}
          />
        </div>

        {!!data.skills?.length && (
          <p className="text-xs text-muted-foreground">
            Skills I have: {data.skills.join(", ")} (change them in Me › Résumés › Skills I have).
          </p>
        )}

        {!scoped && (
        <div className="flex items-center gap-3">
          <Button
            type="button"
            disabled={save.isPending}
            onClick={() =>
              save.mutate(toInput(form), {
                onSuccess: (out) => {
                  setForm(toForm(out));
                  setSaved(true);
                },
              })
            }
          >
            {save.isPending && <Loader2 className="animate-spin" aria-hidden />}
            Save
          </Button>
          {saved && (
            <span className="inline-flex items-center gap-1 text-sm text-muted-foreground" role="status">
              <Check className="h-4 w-4" aria-hidden /> Saved
            </span>
          )}
          {save.isError && (
            <span className="text-sm text-destructive" role="alert">
              Couldn't save. Try again.
            </span>
          )}
        </div>
        )}
      </CardContent>
    </Card>
  );
}
