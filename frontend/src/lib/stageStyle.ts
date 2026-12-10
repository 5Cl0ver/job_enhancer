/**
 * One colour per kind of stage, so a job's stage reads at a glance wherever it
 * shows (rows, chips, the stage picker). Matched on the stage's name, so custom
 * stages such as "Final interview" or "Coding challenge" get a sensible colour.
 */
export interface StageTone {
  /** A small filled chip: tinted background, readable text. */
  chip: string;
  /** A solid dot in the same colour. */
  dot: string;
}

// Each stage reads a meaning token from globals.css (spec 061): applied is
// info blue, a take-home is amber (it needs you), an offer is green (done),
// a rejection red (a problem). Stages with no meaning of their own (a phone
// screen, an interview, a referral) have their own stage tokens, so every
// kind of stage still looks different from the others.
const TONES = {
  slate: { chip: "bg-secondary text-muted-foreground", dot: "bg-quiet" },
  purple: { chip: "bg-stage-referral-soft text-stage-referral", dot: "bg-stage-referral" },
  blue: { chip: "bg-info-soft text-info", dot: "bg-info" },
  cyan: { chip: "bg-stage-screen-soft text-stage-screen", dot: "bg-stage-screen" },
  amber: { chip: "bg-needs-soft text-needs", dot: "bg-needs" },
  orange: { chip: "bg-stage-interview-soft text-stage-interview", dot: "bg-stage-interview" },
  green: { chip: "bg-done-soft text-done", dot: "bg-done" },
  red: { chip: "bg-problem-soft text-problem", dot: "bg-problem" },
} satisfies Record<string, StageTone>;

// First match wins, so the more specific names come first.
const RULES: [RegExp, StageTone][] = [
  [/reject|declin|withdraw|ghost|closed|not moving/i, TONES.red],
  [/offer|hired|accepted/i, TONES.green],
  [/take[-\s]?home|assessment|assignment|coding|challenge|test/i, TONES.amber],
  [/phone|screen/i, TONES.cyan],
  [/interview|onsite|on-?site|final|technical/i, TONES.orange],
  [/referr|contact/i, TONES.purple],
  [/appl|submitted|review/i, TONES.blue],
];

export function stageTone(name: string | null | undefined): StageTone {
  if (!name) return TONES.slate;
  return RULES.find(([pattern]) => pattern.test(name))?.[1] ?? TONES.slate;
}
