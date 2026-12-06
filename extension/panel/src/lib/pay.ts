// A saved job's pay in one line, written the way My Jobs writes it (spec
// 054; MIRRORS frontend/src/lib/utils.ts formatSalary): the panel's "just
// saved" card and the app never disagree.

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** "$60,000 – $90,000", "$60,000+", "Up to $90,000", "$22 – $25 /hr"; "" with no pay. */
export function payLine(min: number | null | undefined, max: number | null | undefined, period: string | null | undefined): string {
  // Non-positive sentinels (Indeed's -1 "no max") are no pay.
  const lo = typeof min === "number" && min > 0 ? min : null;
  const hi = typeof max === "number" && max > 0 ? max : null;
  let range = "";
  if (lo && hi) range = `${money(lo)} – ${money(hi)}`;
  else if (lo) range = `${money(lo)}+`;
  else if (hi) range = `Up to ${money(hi)}`;
  if (!range) return "";
  return period === "hourly" ? `${range} /hr` : range;
}
