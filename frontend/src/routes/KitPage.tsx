/**
 * The kit, all in one place (spec 061 PR A): every shared part, in light and
 * dark side by side, for reviewing the look. Not in any menu: open /kit.
 * Invented sample data only.
 */
import { useState } from "react";
import { CalendarDays, FileText, PenLine, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { ActionMenu, Page, Row, RowList, SaveBar, Section, StatusChip, Tile, type Meaning } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/common/EmptyState";
import { NAMES } from "@/lib/names";
import { cn } from "@/lib/utils";

const MEANINGS: [Meaning, string][] = [
  ["done", "Done"],
  ["needs", "Needs you"],
  ["problem", "Problem"],
  ["info", "Info"],
  ["boost", NAMES.smartBoost],
  ["new", "New today"],
  ["neutral", "Yesterday"],
];

const STAGES = ["Interested", "Referral sent", "Applied", "Phone screen", "Take-home", "Interview", "Offer", "Rejected"];

function Sample() {
  const [on, setOn] = useState(true);
  const [text, setText] = useState("Portland, OR");
  const saved = "Portland, OR";
  return (
    <div className="flex flex-col gap-10">
      <Section label="Buttons">
        <div className="flex flex-wrap gap-2.5">
          <Button>Move to Interview</Button>
          <Button variant="outline">Add a job</Button>
          <Button variant="secondary">View</Button>
          <Button variant="ghost">Not this job</Button>
          <Button variant="link">See all 12</Button>
          <Button variant="destructive">Delete</Button>
          <Button size="sm">Small</Button>
          <Button disabled>Disabled</Button>
        </div>
      </Section>

      <Section label="Chips">
        <div className="flex flex-wrap gap-2">
          {MEANINGS.map(([tone, label]) => (
            <StatusChip key={tone} tone={tone}>
              {label}
            </StatusChip>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {STAGES.map((s) => (
            <StatusChip key={s} stage={s} />
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge>Badge</Badge>
          <Badge variant="secondary">Secondary</Badge>
          <Badge variant="outline">Outline</Badge>
          <Badge variant="destructive">Destructive</Badge>
        </div>
      </Section>

      <Section label="Needs you" action={<a href="#kit">See all</a>}>
        <RowList>
          <Row
            icon={<CalendarDays aria-hidden />}
            title="Northwind Labs invited you to interview"
            detail="Frontend Developer · from their email this morning. Move it to Interview?"
            trailing={
              <>
                <Button variant="ghost">Not this job</Button>
                <Button>Move to Interview</Button>
              </>
            }
          />
          <Row
            icon={<PenLine aria-hidden />}
            title="Finish your Brightline Health application"
            detail="Job Catcher filled 31 of 33. Two questions are new to it."
            trailing={<Button variant="outline">Answer 2 questions</Button>}
          />
          <Row
            icon={<Sparkles aria-hidden />}
            title={NAMES.smartBoost}
            detail="Small AI suggestions when Job Catcher is stuck."
            trailing={<Switch checked={on} onCheckedChange={setOn} aria-label={NAMES.smartBoost} />}
          />
        </RowList>
      </Section>

      <Section label="Sending with this job">
        <div className="grid gap-3 sm:grid-cols-2">
          <Tile
            kind="Résumé"
            name="Support résumé"
            detail="91% fit · tailored Dec 8"
            tone="done"
            actions={
              <>
                <Button size="sm" variant="secondary">
                  View
                </Button>
                <Button size="sm" variant="secondary">
                  Change
                </Button>
                <Button size="sm" variant="ghost">
                  Tailor again
                </Button>
              </>
            }
          />
          <Tile
            kind="Cover letter"
            name="Not added yet"
            detail="This job asks for one."
            empty
            actions={
              <>
                <Button size="sm">Write a draft</Button>
                <Button size="sm" variant="secondary">
                  Upload one
                </Button>
              </>
            }
          />
        </div>
      </Section>

      <Section label="Tabs">
        <Tabs defaultValue="search">
          <TabsList>
            <TabsTrigger value="search">Search</TabsTrigger>
            <TabsTrigger value="bots">My bots · 2</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
          <TabsContent value="search" className="text-sm text-muted-foreground">
            Search now, or let a bot look every morning.
          </TabsContent>
        </Tabs>
      </Section>

      <Section label="Fields">
        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
            <CardDescription>Typed fields save with one Save bar.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Input aria-label="City" value={text} onChange={(e) => setText(e.target.value)} />
            <Textarea aria-label="Notes" placeholder="Anything Job Catcher should know" />
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm">Keep filling on every page</span>
              <Switch defaultChecked={false} aria-label="Keep filling" />
            </div>
            <SaveBar
              className="md:static"
              dirty={text !== saved}
              onSave={() => toast.success("Saved")}
              onDiscard={() => setText(saved)}
            />
          </CardContent>
        </Card>
      </Section>

      <Section label="Menu and empty">
        <div className="flex items-center gap-3">
          <ActionMenu
            label="Folder options"
            items={[
              { label: "Rename", onSelect: () => toast("Rename") },
              { label: "Delete", destructive: true, onSelect: () => toast("Delete") },
            ]}
          />
          <span className="text-sm text-muted-foreground">The ⋯ menu</span>
        </div>
        <EmptyState icon={FileText} title="No cover letters yet" action={<Button>Upload one</Button>}>
          Upload one you already have, or write a draft from a job.
        </EmptyState>
      </Section>

      <Section label="Text">
        <p className="text-base">Ink: the words that matter.</p>
        <p className="text-base text-muted-foreground">Secondary: the line under a title.</p>
        <p className="text-sm text-quiet">Quiet: dates and counts.</p>
      </Section>
    </div>
  );
}

export default function KitPage() {
  return (
    <Page
      title="The kit"
      subtitle="Every shared part, light and dark. Not in any menu."
      eyebrow="Spec 061"
      action={<Button onClick={() => toast("The one main button")}>Main action</Button>}
    >
      <div id="kit" className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {(["light", "dark"] as const).map((theme) => (
          <div
            key={theme}
            data-testid={`kit-${theme}`}
            className={cn(theme, "min-w-0 rounded-card border bg-background p-5 text-foreground md:p-8")}
          >
            <p className="mb-6 font-display text-3xl">{theme === "light" ? "Light" : "Dark"}</p>
            <Sample />
          </div>
        ))}
      </div>
    </Page>
  );
}
