/**
 * Small pieces the Bots pages share (spec 046 E): the status pill, the site
 * health dots, and the score ring.
 */
import { cn } from "@/lib/utils";
import type { HealthDot, Tone } from "@/lib/bots";

const PILL: Record<Tone, string> = {
  blue: "bg-info-soft text-info",
  red: "bg-needs-soft text-needs",
  grey: "bg-muted text-muted-foreground",
  green: "bg-done-soft text-done",
  yellow: "bg-needs-soft text-needs",
};
const DOT: Record<Tone, string> = {
  green: "bg-done",
  yellow: "bg-needs",
  red: "bg-problem",
  grey: "bg-muted-foreground/40",
  blue: "bg-info",
};

export function StatusPill({ label, tone }: { label: string; tone: Tone }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
        PILL[tone],
      )}
    >
      {tone === "blue" && (
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" aria-hidden />
      )}
      {label}
    </span>
  );
}

/** Green / yellow / red per source, each with its plain reason. */
export function HealthDots({ dots }: { dots: HealthDot[] }) {
  if (!dots.length) return null;
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1" aria-label="Site health">
      {dots.map((d) => (
        <li
          key={d.key}
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
          title={d.reason}
        >
          <span className={cn("h-2 w-2 rounded-full", DOT[d.tone])} aria-hidden />
          <span>
            {d.label}
            <span className="sr-only">: {d.reason}</span>
          </span>
          {d.tone === "red" && <span className="text-foreground">— {d.reason}</span>}
        </li>
      ))}
    </ul>
  );
}

/** The score out of 10 as a small ring. */
export function ScoreRing({ score, size = 44 }: { score: number; size?: number }) {
  const r = (size - 6) / 2;
  const c = 2 * Math.PI * r;
  const share = Math.max(0, Math.min(10, score)) / 10;
  const color =
    score >= 7 ? "stroke-done" : score >= 5 ? "stroke-needs" : "stroke-muted-foreground/50";
  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`Score ${score} out of 10`}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} className="fill-none stroke-muted" strokeWidth={4} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          className={cn("fill-none", color)}
          strokeWidth={4}
          strokeLinecap="round"
          strokeDasharray={`${share * c} ${c}`}
        />
      </svg>
      <span className="absolute text-sm font-semibold tabular-nums">{score}</span>
    </span>
  );
}
