import { cn } from "@/lib/utils";

/** Grid of individual executions: one cell per run. Failures are red, passes neutral. */
export function RunStrip({
  outcomes,
  total,
  columns = 50,
  className,
  label,
}: {
  outcomes: ("pass" | "fail")[];
  total?: number;
  columns?: number;
  className?: string;
  label?: string;
}) {
  const n = total ?? outcomes.length;
  const fails = outcomes.filter((o) => o === "fail").length;
  return (
    <div className={className}>
      <div
        role="img"
        aria-label={label ?? `${outcomes.length} of ${n} runs complete, ${fails} failed`}
        className="grid gap-[2px]"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: n }, (_, i) => {
          const o = outcomes[i];
          return (
            <div
              key={i}
              title={o ? `Run ${i + 1}: ${o === "fail" ? "failed" : "passed"}` : `Run ${i + 1}: pending`}
              className={cn(
                "aspect-square rounded-[2px] transition-colors duration-300",
                o === "fail" ? "bg-bad" : o === "pass" ? "bg-ok/70" : "bg-subtle border border-border/60",
              )}
            />
          );
        })}
      </div>
    </div>
  );
}
