import { CheckCircle, AlertTriangle, XCircle, MinusCircle, RefreshCw } from "lucide-react";
import { Row, RowList, Section, StatusChip, type Meaning } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { useServiceHealth } from "@/hooks/useAdmin";
import { cn } from "@/lib/utils";

// Meaning colours (spec 061): the same in light and dark.
const STATUS_CONFIG = {
  healthy: { icon: CheckCircle, color: "text-done", tone: "done" },
  degraded: { icon: AlertTriangle, color: "text-needs", tone: "needs" },
  down: { icon: XCircle, color: "text-problem", tone: "problem" },
  // No key set: not set up, not broken.
  off: { icon: MinusCircle, color: "text-muted-foreground", tone: "neutral" },
} as const satisfies Record<string, { icon: unknown; color: string; tone: Meaning }>;

export function HealthPanel() {
  const { data: statuses = [], isLoading, refetch, isFetching } = useServiceHealth();

  return (
    <Section
      label="Service health"
      action={
        <Button variant="ghost" size="sm" onClick={() => refetch()} disabled={isFetching} className="gap-1">
          <RefreshCw className={cn("h-3.5 w-3.5", isFetching && "animate-spin")} />
          Refresh
        </Button>
      }
    >
      {isLoading ? (
        <div className="text-sm text-muted-foreground">Checking services…</div>
      ) : (
        <RowList>
          {statuses.map((s) => {
            const cfg = STATUS_CONFIG[s.status] ?? STATUS_CONFIG.down;
            const Icon = cfg.icon;
            return (
              <Row
                key={s.name}
                icon={<Icon className={cfg.color} />}
                title={s.name}
                detail={s.detail ?? undefined}
                trailing={
                  <>
                    {s.latency_ms != null && <span className="text-sm text-muted-foreground">{s.latency_ms}ms</span>}
                    <StatusChip tone={cfg.tone} className="capitalize">
                      {s.status}
                    </StatusChip>
                  </>
                }
              />
            );
          })}
        </RowList>
      )}
    </Section>
  );
}
