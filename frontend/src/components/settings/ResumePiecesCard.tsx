import { useState } from "react";
import { ArrowDown, ArrowUp, Loader2, Lock, Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  type PiecePatch,
  type ResumePiece,
  type ImportCounts,
  useReimportPieces,
  useRemovePiece,
  useResumePieces,
  useUpdatePiece,
} from "@/hooks/useResumePieces";

/** What "Read it again" did, in a few words. */
export function countsText(c: ImportCounts): string {
  const parts = [
    c.added && `${c.added} new`,
    c.removed && `${c.removed} gone`,
    c.set_aside && `${c.set_aside} you changed kept aside`,
  ].filter(Boolean);
  return parts.length ? `Done: ${parts.join(", ")}.` : "Done: nothing changed.";
}

const ENTRIES = new Set(["role", "project", "education"]);
const TAGGABLE = new Set(["bullet", "opener", "project"]);
const LABEL = /^\*\*([^*]+?):\*\*\s*(.*)$/;

/** The words without Markdown marks ("**", "*", "# ", "> "). */
export function plainText(text: string): string {
  return text
    .split("\n")
    .map((l) => l.replace(/^(#{1,4}|>)\s+/, "").replace(/\*\*/g, "").replace(/\*/g, ""))
    .join("\n");
}

/** What a piece is, in plain words (for screen readers and the edit box). */
const KIND_NAME: Record<string, string> = {
  opener: "Summary",
  bullet: "Bullet",
  skills_row: "Skills row",
  cert: "Certification",
  project: "Project",
  group: "Sub-heading",
  line: "Line",
};

interface Section {
  name: string;
  pieces: ResumePiece[];
}

function sectionsOf(pieces: ResumePiece[]): { header: ResumePiece | undefined; sections: Section[] } {
  const sections: Section[] = [];
  for (const p of pieces) {
    if (p.kind === "header") continue;
    const last = sections[sections.length - 1];
    if (last && last.name === p.section) last.pieces.push(p);
    else sections.push({ name: p.section, pieces: [p] });
  }
  return { header: pieces.find((p) => p.kind === "header"), sections };
}

/** The piece's parent entry in its section (a job, project or school), or null. */
function parentOf(p: ResumePiece, entries: Set<string>): string | null {
  return p.role_ref && entries.has(p.role_ref) && !ENTRIES.has(p.kind) ? p.role_ref : null;
}

/**
 * Settings › Résumés › Pieces (spec 047 A): the master résumé split into
 * pieces. Facts (the header, jobs, dates, schools, the work-permit line) are
 * locked; bullets show the skills they prove, which the user can add or
 * remove; any other piece can be edited, moved, or turned off by default.
 */
export function ResumePiecesCard() {
  const { data, isError } = useResumePieces();
  const reimport = useReimportPieces();
  const update = useUpdatePiece();
  const removePiece = useRemovePiece();
  const [error, setError] = useState("");
  const [counts, setCounts] = useState<ImportCounts | null>(null);

  const remove = (id: string) => {
    setError("");
    removePiece.mutate(id, {
      onError: (e) => setError(e instanceof Error ? e.message : "Couldn't remove it. Try again."),
    });
  };

  const change = (id: string, patch: PiecePatch, done?: () => void) => {
    setError("");
    update.mutate(
      { id, ...patch },
      {
        onSuccess: () => done?.(),
        onError: (e) => setError(e instanceof Error ? e.message : "Couldn't save that. Try again."),
      },
    );
  };

  const { header, sections } = sectionsOf(data?.pieces ?? []);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Résumé pieces</CardTitle>
        <CardDescription>
          Your master résumé in pieces. Each bullet shows the skills it proves. Facts{" "}
          <Lock className="inline h-3 w-3" aria-label="locked" /> like jobs, dates and schools stay as written.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {data === undefined ? (
          isError ? (
            <p className="text-sm text-muted-foreground">Couldn't load your pieces. Try again later.</p>
          ) : null
        ) : !data.master ? (
          <p className="text-sm text-muted-foreground">Add your master résumé above first.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className={cn("text-sm", data.stale ? "font-medium" : "text-muted-foreground")}>
                {data.stale
                  ? "Your master résumé changed."
                  : data.pieces.length
                    ? `From ${data.master.filename}`
                    : "Nothing could be read from your master résumé."}
              </p>
              <Button
                size="sm"
                variant={data.stale ? "default" : "outline"}
                className="gap-1.5"
                disabled={reimport.isPending}
                onClick={() => {
                  setError("");
                  setCounts(null);
                  reimport.mutate(undefined, {
                    onSuccess: (d) => setCounts(d.result ?? null),
                    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't read it. Try again."),
                  });
                }}
              >
                {reimport.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                )}
                Read it again
              </Button>
            </div>
            {counts && (
              <p role="status" className="text-sm text-muted-foreground">
                {countsText(counts)}
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {header && (
              <div className="flex gap-2 rounded-lg bg-muted/50 p-3 text-sm">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="locked" />
                <p className="whitespace-pre-wrap">{plainText(header.text)}</p>
              </div>
            )}
            <div className="divide-y rounded-lg border">
              {sections.map((s) => (
                <SectionBlock
                  key={s.name || "_"}
                  section={s}
                  busy={update.isPending || removePiece.isPending}
                  onChange={change}
                  onRemove={remove}
                />
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function SectionBlock({
  section,
  busy,
  onChange,
  onRemove,
}: {
  section: Section;
  busy: boolean;
  onChange: (id: string, patch: PiecePatch, done?: () => void) => void;
  onRemove: (id: string) => void;
}) {
  const entries = new Set(section.pieces.filter((p) => ENTRIES.has(p.kind)).map((p) => p.text_hash));
  // Siblings (same parent) decide which way each piece can move.
  const groups = new Map<string | null, string[]>();
  for (const p of section.pieces) {
    const key = parentOf(p, entries);
    groups.set(key, [...(groups.get(key) ?? []), p.id]);
  }
  return (
    <details className="group/section">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-medium active:bg-accent">
        <span className="capitalize">{(section.name || "Other").toLowerCase()}</span>
        <span className="text-xs font-normal text-muted-foreground">
          {section.pieces.length} {section.pieces.length === 1 ? "piece" : "pieces"}
        </span>
      </summary>
      <ul className="space-y-1 px-3 pb-3" aria-label={section.name || "Other"}>
        {section.pieces.map((p) => {
          const siblings = groups.get(parentOf(p, entries)) ?? [];
          const i = siblings.indexOf(p.id);
          return (
            <PieceRow
              key={p.id}
              piece={p}
              child={parentOf(p, entries) !== null}
              first={i === 0}
              last={i === siblings.length - 1}
              busy={busy}
              onChange={onChange}
              onRemove={onRemove}
            />
          );
        })}
      </ul>
    </details>
  );
}

function PieceRow({
  piece,
  child,
  first,
  last,
  busy,
  onChange,
  onRemove,
}: {
  piece: ResumePiece;
  child: boolean;
  first: boolean;
  last: boolean;
  busy: boolean;
  onChange: (id: string, patch: PiecePatch, done?: () => void) => void;
  onRemove: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const label = piece.kind === "skills_row" ? LABEL.exec(piece.text) : null;
  const editable = label ? label[2] : piece.text;
  const [draft, setDraft] = useState(editable);
  const shown = plainText(piece.text);
  const name = KIND_NAME[piece.kind] ?? "Piece";

  // Its line left the master, but the user had changed it: kept until removed.
  if (!piece.in_master) {
    return (
      <li className={cn("rounded-md border border-dashed p-2", child && "ml-4")}>
        <p className="text-sm break-words">{shown}</p>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">Not in your master anymore</span>
          <Button
            size="sm"
            variant="outline"
            className="gap-1 text-destructive hover:text-destructive"
            disabled={busy}
            aria-label={`Remove: ${shown}`}
            onClick={() => onRemove(piece.id)}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden /> Remove
          </Button>
        </div>
      </li>
    );
  }

  if (piece.kind === "group") {
    return (
      <li className={cn("pt-2 text-xs font-semibold uppercase tracking-wide text-primary", child && "pl-4")}>
        {shown}
      </li>
    );
  }

  if (piece.locked) {
    return (
      <li
        className={cn(
          "flex gap-2 py-1.5 text-sm",
          ENTRIES.has(piece.kind) ? "mt-2 font-medium" : "text-muted-foreground",
          child && "pl-4",
        )}
      >
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="locked" />
        <span className="min-w-0 break-words">{shown}</span>
      </li>
    );
  }

  const save = () => {
    const text = label ? `**${label[1]}:** ${draft.trim()}` : draft.trim();
    onChange(piece.id, { text }, () => setEditing(false));
  };

  return (
    <li className={cn("rounded-md py-1.5", child && "pl-4", !piece.default_on && "opacity-60")}>
      {editing ? (
        <div className="space-y-2">
          {label && <p className="text-xs font-medium">{label[1]}</p>}
          <Textarea
            aria-label={`Edit ${name.toLowerCase()}`}
            value={draft}
            rows={3}
            maxLength={1000}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="flex gap-2">
            <Button size="sm" disabled={!draft.trim() || busy} onClick={save}>
              Save
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setDraft(editable);
                setEditing(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-sm break-words">
          {piece.prefix === "- " && <span aria-hidden>• </span>}
          {label ? (
            <>
              <b>{label[1]}:</b> {plainText(label[2])}
            </>
          ) : (
            shown
          )}
        </p>
      )}
      {TAGGABLE.has(piece.kind) && !editing && (
        <Tags tags={piece.tags} busy={busy} onSave={(tags) => onChange(piece.id, { tags })} />
      )}
      {!editing && (
        <div className="mt-1 flex items-center gap-0.5">
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Edit: ${shown}`}
            onClick={() => {
              setDraft(editable);
              setEditing(true);
            }}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Move up: ${shown}`}
            disabled={first || busy}
            onClick={() => onChange(piece.id, { move: "up" })}
          >
            <ArrowUp className="h-3.5 w-3.5" aria-hidden />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Move down: ${shown}`}
            disabled={last || busy}
            onClick={() => onChange(piece.id, { move: "down" })}
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden />
          </Button>
          <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
            Use it
            <Switch
              checked={piece.default_on}
              disabled={busy}
              aria-label={`Use it: ${shown}`}
              onCheckedChange={(on) => onChange(piece.id, { default_on: on })}
            />
          </label>
        </div>
      )}
    </li>
  );
}

/** A bullet's skills as chips: tap × to remove, + Skill to add one. */
function Tags({ tags, busy, onSave }: { tags: string[]; busy: boolean; onSave: (tags: string[]) => void }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const add = () => {
    const tag = draft.trim();
    if (tag && !tags.some((t) => t.toLowerCase() === tag.toLowerCase())) onSave([...tags, tag]);
    setDraft("");
    setAdding(false);
  };
  return (
    <ul className="mt-1 flex flex-wrap items-center gap-1" aria-label="Skills">
      {tags.map((t) => (
        <li key={t} className="flex h-7 items-center gap-0.5 rounded-full bg-primary/10 pl-2.5 text-xs text-primary">
          {t}
          <button
            type="button"
            className="grid h-7 w-7 place-items-center rounded-full hover:bg-primary/20"
            aria-label={`Remove ${t}`}
            disabled={busy}
            onClick={() => onSave(tags.filter((x) => x !== t))}
          >
            <X className="h-3 w-3" aria-hidden />
          </button>
        </li>
      ))}
      <li>
        {adding ? (
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <Input
              autoFocus
              aria-label="New skill"
              className="h-7 w-32 text-xs"
              maxLength={40}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <Button type="submit" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={!draft.trim()}>
              Add
            </Button>
          </form>
        ) : (
          <button
            type="button"
            className="flex h-7 items-center gap-1 rounded-full border border-dashed px-2.5 text-xs text-muted-foreground hover:bg-accent"
            onClick={() => setAdding(true)}
          >
            <Plus className="h-3 w-3" aria-hidden /> Skill
          </button>
        )}
      </li>
    </ul>
  );
}
