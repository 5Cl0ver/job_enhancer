/**
 * A list of one-line things (spec 061 kit): one card, hairlines between rows,
 * never a box inside a box. A row is an icon, a title, a detail line and
 * whatever sits on the right (a value, a chip, a button).
 */
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";

export function RowList({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <ul
      className={cn(
        "overflow-hidden rounded-card border bg-card [&>li+li]:border-t [&>li+li]:border-divider",
        className,
      )}
    >
      {children}
    </ul>
  );
}

export function Row({
  icon,
  title,
  detail,
  trailing,
  to,
  onClick,
  className,
}: {
  /** A 40px tile on the left; colour it with a meaning class if it means something. */
  icon?: React.ReactNode;
  title: React.ReactNode;
  detail?: React.ReactNode;
  trailing?: React.ReactNode;
  /** The whole row opens this page. */
  to?: string;
  onClick?: () => void;
  className?: string;
}) {
  const body = (
    <>
      {icon && (
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-foreground [&_svg]:size-5">
          {icon}
        </span>
      )}
      <span className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <span className="truncate text-base font-semibold">{title}</span>
        {detail && <span className="text-sm text-muted-foreground">{detail}</span>}
      </span>
      {trailing && <span className="flex shrink-0 flex-wrap items-center gap-2">{trailing}</span>}
    </>
  );
  const look = cn(
    "flex min-h-14 w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-left md:px-6 md:py-4",
    (to || onClick) &&
      "transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
    className,
  );
  return (
    <li>
      {to ? (
        <Link to={to} className={look}>
          {body}
        </Link>
      ) : onClick ? (
        <button type="button" onClick={onClick} className={look}>
          {body}
        </button>
      ) : (
        <div className={look}>{body}</div>
      )}
    </li>
  );
}
