import { cn } from "@/lib/utils";

/** Compact flake-rate readout with a proportional bar. */
export function FlakeRate({ executions, failures, className }: { executions: number; failures: number; className?: string }) {
  const rate = executions ? failures / executions : 0;
  const color = rate === 0 ? "bg-ok" : rate >= 0.06 ? "bg-bad" : rate >= 0.03 ? "bg-warn" : "bg-ink-3";
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <span className="w-11 text-right text-[13px] font-medium text-ink tabular">{(rate * 100).toFixed(1)}%</span>
      <div className="h-1 w-14 overflow-hidden rounded-full bg-subtle">
        <div className={cn("h-full rounded-full", color)} style={{ width: `${Math.min(100, rate * 100 * 8)}%` }} />
      </div>
    </div>
  );
}
