import { useState } from "react";
import { ArrowDown, ArrowUp, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  LETTER_KINDS,
  type LetterBlock,
  type LetterKind,
  pieceName,
  useAddLetterBlock,
  useLetterBlocks,
  useRemoveLetterBlock,
  useUpdateLetterBlock,
} from "@/hooks/useLetterBuilder";

const KIND: Record<LetterKind, { title: string; hint: string; example: string }> = {
  hook: {
    title: "Hooks",
    hint: "An opening line or two: why this kind of role.",
    example: "I like building tools people use every day, and {company} does exactly that.",
  },
  story: {
    title: "Stories",
    hint: "One thing you did, with a number if you have one. The skills it shows are found for you.",
    example: "At my last job I moved 300 accounts into new groups in a week, with no lost access.",
  },
  close: {
    title: "Closes",
    hint: "The last line before your name.",
    example: "I'd be glad to talk about the {title} role.",
  },
};

/** "Python, SQL" → ["Python", "SQL"]. */
const splitTags = (s: string) =>
  s
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

function PieceForm({
  kind,
  piece,
  onDone,
}: {
  kind: LetterKind;
  piece?: LetterBlock;
  onDone: () => void;
}) {
  const [title, setTitle] = useState(piece?.title ?? "");
  const [text, setText] = useState(piece?.text ?? "");
  const [tags, setTags] = useState(piece ? piece.tags.join(", ") : "");
  const add = useAddLetterBlock();
  const update = useUpdateLetterBlock();
  const busy = add.isPending || update.isPending;
  const failed = add.error ?? update.error;
  const save = () => {
    if (piece) {
      const patch: { title: string; text: string; tags?: string[] } = { title, text };
      // Skills are found again from new words, unless you changed them.
      if (tags !== piece.tags.join(", ")) patch.tags = splitTags(tags);
      update.mutate({ id: piece.id, patch }, { onSuccess: onDone });
    } else {
      add.mutate({ kind, title, text }, { onSuccess: onDone });
    }
  };
  return (
    <div className="space-y-2 rounded-md border bg-muted/30 p-3">
      <Input
        aria-label="Name (only you see it)"
        placeholder="Name (only you see it)"
        value={title}
        maxLength={80}
        className="pointer-coarse:h-11"
        onChange={(e) => setTitle(e.target.value)}
      />
      <Textarea
        aria-label={`${KIND[kind].title.slice(0, -1)} text`}
        placeholder={KIND[kind].example}
        className="min-h-28 text-sm"
        value={text}
        maxLength={1500}
        autoFocus
        onChange={(e) => setText(e.target.value)}
      />
      {piece && (
        <Input
          aria-label="Skills it shows"
          placeholder="Skills it shows, with commas"
          value={tags}
          className="pointer-coarse:h-11"
          onChange={(e) => setTags(e.target.value)}
        />
      )}
      <p className="text-xs text-muted-foreground">
        Write {"{company}"} or {"{title}"} and the job's company or title goes there.
      </p>
      {failed && <p className="text-sm text-destructive">{(failed as Error).message || "Couldn't save that."}</p>}
      <div className="flex gap-2">
        <Button size="sm" className="gap-1.5 pointer-coarse:h-11" disabled={busy || !text.trim()} onClick={save}>
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
          Save
        </Button>
        <Button size="sm" variant="ghost" className="pointer-coarse:h-11" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function PieceRow({ piece, first, last }: { piece: LetterBlock; first: boolean; last: boolean }) {
  const [editing, setEditing] = useState(false);
  const update = useUpdateLetterBlock();
  const remove = useRemoveLetterBlock();
  const name = pieceName(piece);
  if (editing) return <PieceForm kind={piece.kind} piece={piece} onDone={() => setEditing(false)} />;
  const icon = "h-8 w-8 pointer-coarse:h-10 pointer-coarse:w-10";
  return (
    <li className="flex items-start gap-2 rounded-md border bg-card p-2.5">
      <div className="min-w-0 flex-1 space-y-1">
        {piece.title && <p className="text-sm font-medium">{piece.title}</p>}
        <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{piece.text}</p>
        {piece.tags.length > 0 && (
          <ul className="flex flex-wrap gap-1" aria-label="Skills it shows">
            {piece.tags.map((t) => (
              <li key={t} className="rounded-full bg-muted px-2 py-0.5 text-xs">
                {t}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="grid shrink-0 grid-cols-2 gap-0.5">
        <Button variant="ghost" size="icon" className={icon} aria-label={`Edit ${name}`} onClick={() => setEditing(true)}>
          <Pencil className="h-3.5 w-3.5" aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={icon}
          aria-label={`Delete ${name}`}
          disabled={remove.isPending}
          onClick={() => remove.mutate(piece.id)}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={icon}
          aria-label={`Move up: ${name}`}
          disabled={first || update.isPending}
          onClick={() => update.mutate({ id: piece.id, patch: { move: "up" } })}
        >
          <ArrowUp className="h-3.5 w-3.5" aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={icon}
          aria-label={`Move down: ${name}`}
          disabled={last || update.isPending}
          onClick={() => update.mutate({ id: piece.id, patch: { move: "down" } })}
        >
          <ArrowDown className="h-3.5 w-3.5" aria-hidden />
        </Button>
      </div>
    </li>
  );
}

function KindSection({ kind, pieces }: { kind: LetterKind; pieces: LetterBlock[] }) {
  const [adding, setAdding] = useState(false);
  return (
    <section className="space-y-2" aria-label={KIND[kind].title}>
      <div>
        <h3 className="text-sm font-semibold">{KIND[kind].title}</h3>
        <p className="text-xs text-muted-foreground">{KIND[kind].hint}</p>
      </div>
      {pieces.length > 0 && (
        <ul className="space-y-1.5">
          {pieces.map((p, i) => (
            <PieceRow key={p.id} piece={p} first={i === 0} last={i === pieces.length - 1} />
          ))}
        </ul>
      )}
      {adding ? (
        <PieceForm kind={kind} onDone={() => setAdding(false)} />
      ) : (
        <Button variant="outline" size="sm" className="h-9 gap-1.5 pointer-coarse:h-11" onClick={() => setAdding(true)}>
          <Plus className="h-3.5 w-3.5" aria-hidden /> Add a {KIND[kind].title.slice(0, -1).toLowerCase()}
        </Button>
      )}
    </section>
  );
}

/**
 * Settings › Cover letters › My stories (spec 047 C): the pieces "Build my
 * letter" puts together on a job, all in your own words. No AI.
 */
export function LetterPiecesCard() {
  const { data, isError } = useLetterBlocks();
  return (
    <Card id="my-stories">
      <CardHeader>
        <CardTitle>My stories</CardTitle>
        <CardDescription>
          Short pieces in your own words. On a job, “Build my letter” picks the hook and story that fit it best and adds
          a greeting and your name.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {data === undefined ? (
          isError ? (
            <p className="text-sm text-muted-foreground">Couldn't load your stories. Try again later.</p>
          ) : null
        ) : (
          LETTER_KINDS.map((k) => <KindSection key={k} kind={k} pieces={data.filter((p) => p.kind === k)} />)
        )}
      </CardContent>
    </Card>
  );
}
