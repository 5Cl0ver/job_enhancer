// The panel's UI kit: the web app's components (frontend/src/components/ui),
// rebuilt without their headless-UI dependencies so the extension stays small.
// Same classes, same tokens — the panel looks like the app.
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { AlertCircle, CheckCircle2, Info, Loader2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { choiceMode, filterChoices, tapChoices, typeItOffered } from "@/lib/choices";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow hover:bg-primary/90",
        destructive: "bg-destructive text-white shadow-sm hover:bg-destructive/90",
        outline:
          "border border-input bg-background shadow-sm hover:bg-accent hover:text-accent-foreground",
        secondary: "bg-secondary text-secondary-foreground shadow-sm hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline h-auto! px-0!",
      },
      size: {
        // Every tap target is at least 44 px tall (phone-first, spec 050).
        default: "h-11 px-4 py-2",
        sm: "h-11 rounded-md px-3 text-xs",
        lg: "h-11 rounded-md px-6",
        icon: "size-11",
        "icon-sm": "size-11",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  busy?: boolean;
}

export function Button({ className, variant, size, busy, children, disabled, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...props}
    >
      {busy && <Loader2 className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "rounded-card bg-card p-4 text-sm text-card-foreground ring-1 ring-foreground/10",
        className,
      )}
      {...props}
    />
  );
}

export function SectionTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return (
    <h2
      className={cn("text-[0.95rem] font-semibold leading-tight tracking-tight", className)}
      {...props}
    />
  );
}

export function Muted({ className, ...props }: React.ComponentProps<"p">) {
  return <p className={cn("text-xs text-muted-foreground", className)} {...props} />;
}

const field =
  "w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30";

export const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  function Input({ className, ...props }, ref) {
    return <input ref={ref} className={cn(field, "h-11", className)} {...props} />;
  },
);

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(
  function Textarea({ className, ...props }, ref) {
    return <textarea ref={ref} className={cn(field, "min-h-16 py-1.5 leading-relaxed", className)} {...props} />;
  },
);

export function Select({ className, ...props }: React.ComponentProps<"select">) {
  return <select className={cn(field, "h-11 pr-6 dark:[&>option]:bg-popover", className)} {...props} />;
}

export function Label({ className, ...props }: React.ComponentProps<"label">) {
  return <label className={cn("text-xs font-medium text-muted-foreground", className)} {...props} />;
}

/** A labelled field: the label is wired to the control for screen readers. */
export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: (id: string) => React.ReactNode;
  className?: string;
}) {
  const id = React.useId();
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
    </div>
  );
}

export function Switch({
  checked,
  onCheckedChange,
  label,
  id,
}: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  label: string;
  id?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onCheckedChange(!checked)}
      // A 44 px tap area around the small track (spec 050).
      className="inline-flex h-11 w-12 shrink-0 cursor-pointer items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span
        aria-hidden
        className={cn("relative inline-flex h-5 w-9 items-center rounded-full transition-colors", checked ? "bg-primary" : "bg-input dark:bg-input/80")}
      >
        <span
          className={cn(
            "inline-block h-4 w-4 rounded-full bg-background shadow transition-transform",
            checked ? "translate-x-[18px]" : "translate-x-0.5",
          )}
        />
      </span>
    </button>
  );
}

/** Two or three choices side by side (a radio group). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  disabled,
}: {
  value: T;
  onChange: (v: T) => void;
  /** `disabled` on one choice: shown, never picked (the free AI while Smart boost is off, 069 C). */
  options: { value: T; label: string; icon?: React.ReactNode; disabled?: boolean }[];
  label: string;
  disabled?: boolean;
}) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  // The radiogroup pattern: one tab stop, arrow keys move the choice.
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step || disabled) return;
    e.preventDefault();
    const i = options.findIndex((o) => o.value === value);
    let next = (i + step + options.length) % options.length;
    // A choice turned off is stepped over.
    for (let n = 0; options[next]?.disabled && n < options.length; n++) next = (next + step + options.length) % options.length;
    if (options[next]?.disabled) return;
    onChange(options[next].value);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} onKeyDown={onKeyDown} className="grid grid-flow-col auto-cols-fr gap-1 rounded-lg bg-muted p-1">
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          disabled={disabled || o.disabled}
          tabIndex={value === o.value ? 0 : -1}
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "inline-flex h-11 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60 [&_svg]:size-3.5",
            value === o.value
              ? "bg-background text-foreground shadow-sm dark:bg-card"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

const badgeVariants = cva(
  "inline-flex h-5 w-fit shrink-0 items-center gap-1 rounded-full border border-transparent px-2 text-[11px] font-medium whitespace-nowrap [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground",
        secondary: "bg-secondary text-secondary-foreground",
        success: "bg-done-soft text-done",
        warning: "bg-needs-soft text-needs",
        outline: "border-border text-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export function Badge({
  className,
  variant,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

const ALERT_ICONS = {
  info: Info,
  success: CheckCircle2,
  warning: TriangleAlert,
  error: AlertCircle,
};
const ALERT_TONES = {
  info: "bg-muted text-foreground [&>svg]:text-muted-foreground",
  success: "bg-done-soft text-foreground [&>svg]:text-done",
  warning: "bg-needs-soft text-foreground [&>svg]:text-needs",
  error: "bg-destructive/10 text-foreground [&>svg]:text-destructive",
};

/** One short status line with an icon. Errors are announced to screen readers. */
export function Alert({
  tone = "info",
  className,
  children,
}: {
  tone?: keyof typeof ALERT_ICONS;
  className?: string;
  children: React.ReactNode;
}) {
  const Icon = ALERT_ICONS[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2 rounded-lg px-3 py-2 text-xs leading-relaxed [&>svg]:mt-0.5 [&>svg]:size-3.5 [&>svg]:shrink-0",
        ALERT_TONES[tone],
        className,
      )}
    >
      <Icon aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <div role="status" className="flex items-center gap-2 py-6 text-xs text-muted-foreground justify-center">
      <Loader2 className="size-4 animate-spin" aria-hidden />
      {label}
    </div>
  );
}

/**
 * The little ⓘ (spec 019): a short note on what something is, why it helps
 * and what it needs. Press to open (it opens right below, never over what it
 * explains: put it in a flex-wrap row); press again, Esc or anywhere else to
 * close.
 */
export function InfoBubble({ help }: { help: { title: string; what: string; why: string; needs?: string } }) {
  const [open, setOpen] = React.useState(false);
  const box = React.useRef<HTMLSpanElement>(null);
  const id = React.useId();
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);
  return (
    <span ref={box} className="contents">
      <button
        type="button"
        aria-label={`About ${help.title}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full align-middle text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Info className="size-3.5" aria-hidden />
      </button>
      {open && (
        <span
          id={id}
          role="note"
          className="block w-full basis-full rounded-lg border bg-popover p-2.5 text-[11px] font-normal leading-relaxed text-popover-foreground shadow-sm"
        >
          <b className="block font-semibold">{help.title}</b>
          <span className="block"><b className="font-medium">What it is: </b>{help.what}</span>
          <span className="block"><b className="font-medium">Why it helps: </b>{help.why}</span>
          {help.needs && <span className="block"><b className="font-medium">Needs: </b>{help.needs}</span>}
        </span>
      )}
    </span>
  );
}

/**
 * Text that may be long (a question, a value, a job title): two lines, and a
 * tap shows all of it (spec 050) — never cut off with no way to read it.
 * Short text is plain text.
 */
export function ClampText({ text, className, long = 60, clamp = "line-clamp-2" }: { text: string; className?: string; long?: number; clamp?: "line-clamp-2" | "line-clamp-6" }) {
  const [open, setOpen] = React.useState(false);
  if (text.length <= long) return <p className={cn("break-words", className)}>{text}</p>;
  return (
    <p className={className}>
      <button
        type="button"
        aria-expanded={open}
        title={open ? "Show less" : "Show all"}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "w-full cursor-pointer break-words rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          !open && clamp,
        )}
      >
        {text}
      </button>
    </p>
  );
}

/**
 * A question's choices as taps (spec 050): up to TAP_MAX, one 44 px button
 * each; more, a search box over them. `onPick` says whether the page took it.
 */
export function ChoicePicker({
  options,
  label,
  onPick,
  current,
}: {
  options: readonly string[];
  label: string;
  /** `exact`: typed by the user ("Type it"): only a choice saying exactly that.
   *  A string back: why it didn't go in, said instead of "didn't take" (071 P). */
  onPick: (v: string, o?: { exact?: boolean }) => Promise<boolean | string>;
  current?: string;
}) {
  const choices = React.useMemo(() => tapChoices(options), [options]);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [why, setWhy] = React.useState("");
  const [q, setQ] = React.useState("");
  const mode = choiceMode(choices);
  if (mode === "none") return null;
  const shown = mode === "search" ? filterChoices(choices, q) : choices;
  // Short choices sit two to a row; long ones get the whole width.
  const two = shown.every((c) => c.length <= 18);
  async function pick(v: string, o?: { exact?: boolean }) {
    setBusy(v);
    setFailed(null);
    setWhy("");
    const ok = await onPick(v, o).catch(() => false);
    setBusy(null);
    if (typeof ok === "string") {
      setFailed(v);
      setWhy(ok);
    } else if (!ok) setFailed(v);
  }
  return (
    <div className="flex flex-col gap-1.5 pt-2" data-testid="choice-picker">
      {mode === "search" && (
        <Input
          aria-label={`Search the choices for ${label}`}
          placeholder={`Search ${choices.length} choices`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      )}
      <div
        role="group"
        aria-label={`Choices for ${label}`}
        className={cn("grid gap-1.5", two ? "grid-cols-2" : "grid-cols-1", mode === "search" && "max-h-64 overflow-y-auto p-0.5")}
      >
        {shown.map((c) => (
          <Button
            key={c}
            variant={c === current ? "secondary" : "outline"}
            aria-pressed={c === current}
            busy={busy === c}
            disabled={busy !== null}
            onClick={() => pick(c)}
            className="h-auto min-h-11 justify-start whitespace-normal break-words py-2 text-left"
          >
            {c}
          </Button>
        ))}
      </div>
      {mode === "search" && !shown.length && <p className="text-xs text-muted-foreground">No choice has “{q}”.</p>}
      {/* Not in the list (or the list was cut): what's typed, as the answer. */}
      {typeItOffered(choices, q, shown) && (
        <Button variant="secondary" busy={busy === q.trim()} disabled={busy !== null} onClick={() => pick(q.trim(), { exact: true })} className="h-auto min-h-11 justify-start whitespace-normal break-words py-2 text-left">
          Type it: “{q.trim()}”
        </Button>
      )}
      {failed && <p className="text-xs text-destructive">{why || <>The page didn't take “{failed}”. Pick another or choose it on the page.</>}</p>}
    </div>
  );
}
