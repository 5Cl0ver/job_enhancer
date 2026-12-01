/**
 * Me (spec 049, US5): everything about you, in one place — a short list, each
 * row its own short page (routes/MeSectionPage). The old Settings, Autofill
 * memory and Job Catcher pages all live here now. Sign out at the bottom;
 * Admin for the owner (a phone has no other way to it).
 */
import { Link } from "react-router-dom";
import { ChevronRight, LogOut } from "lucide-react";
import { CountBadge } from "@/components/layout/PhoneNav";
import { MoreSection, PageHeader } from "@/components/common/PageHeader";
import { signOut } from "@/components/layout/nav";
import { useAttention } from "@/hooks/useAttention";
import { useProfile } from "@/hooks/useProfile";
import { ME_SECTIONS } from "@/lib/me";

const ROW =
  "flex min-h-14 items-center justify-between gap-3 rounded-xl border bg-card p-4 transition-colors hover:bg-accent active:bg-accent";

function Row({ to, name, sub, extra }: { to: string; name: string; sub: string; extra?: React.ReactNode }) {
  return (
    <li>
      <Link to={to} className={ROW}>
        <span className="min-w-0">
          <span className="block font-semibold">{name}</span>
          <span className="block text-sm text-muted-foreground">{sub}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {extra}
          <ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden />
        </span>
      </Link>
    </li>
  );
}

export default function MePage() {
  const { data: profile } = useProfile();
  const { data: attention } = useAttention();
  const isAdmin = profile?.role === "admin";

  return (
    <div className="container mx-auto max-w-2xl space-y-5 md:px-4 md:py-6">
      <PageHeader title="Me" purpose="Everything about you, in one place." />
      <ul className="space-y-2" aria-label="Me">
        {ME_SECTIONS.map((s) => (
          <Row key={s.id} to={s.to} name={s.name} sub={s.sub} />
        ))}
        {isAdmin && (
          <Row
            to="/admin"
            name="Admin"
            sub="Health, people, bugs and ideas"
            extra={<CountBadge count={attention?.bugs_new ?? 0} />}
          />
        )}
      </ul>
      <MoreSection>
        <ul className="space-y-2">
          <Row to="/analytics" name="Analytics" sub="How your search is going" />
          <Row to="/ai-apply" name="Tailored résumé and letter" sub="A résumé and letter written for one job" />
        </ul>
      </MoreSection>
      <button
        type="button"
        onClick={signOut}
        className="flex min-h-12 w-full items-center gap-3 rounded-xl px-4 text-base font-medium text-muted-foreground hover:bg-accent active:bg-accent"
      >
        <LogOut className="h-5 w-5" aria-hidden /> Sign out
      </button>
    </div>
  );
}
