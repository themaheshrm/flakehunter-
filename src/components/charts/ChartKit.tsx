import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export const SERIES = {
  s1: "var(--color-series-1)",
  s2: "var(--color-series-2)",
  s3: "var(--color-series-3)",
  s4: "var(--color-series-4)",
  s5: "var(--color-series-5)",
  s6: "var(--color-series-6)",
  s7: "var(--color-series-7)",
  s8: "var(--color-series-8)",
  ok: "var(--color-ok)",
  bad: "var(--color-bad)",
  warn: "var(--color-warn)",
  accent: "var(--color-accent)",
  ink: "var(--color-ink-2)",
  muted: "var(--color-ink-4)",
};

export const axisProps = {
  tick: { fill: "#71717a", fontSize: 11 },
  tickLine: false,
  axisLine: false,
} as const;

export const gridProps = { stroke: "#ececef", strokeDasharray: "0", vertical: false } as const;

export function shortDate(d: string) {
  return new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function ChartCard({
  title,
  description,
  actions,
  legend,
  children,
  className,
  footer,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  legend?: ReactNode;
  children: ReactNode;
  className?: string;
  footer?: ReactNode;
}) {
  return (
    <Card className={cn("flex flex-col", className)}>
      <CardHeader>
        <div className="min-w-0">
          <CardTitle>{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        {actions}
      </CardHeader>
      {legend && <div className="px-4 pb-1">{legend}</div>}
      <CardContent className="flex-1 pt-1">{children}</CardContent>
      {footer && <div className="border-t border-border px-4 py-2.5 text-xs text-ink-3">{footer}</div>}
    </Card>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5 text-[11px] text-ink-3">
          <span className="h-2 w-2 rounded-[2px]" style={{ background: i.color, opacity: i.dashed ? 0.5 : 1 }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

interface TooltipPayload {
  name?: string;
  value?: number | string;
  color?: string;
  dataKey?: string | number;
  payload?: Record<string, unknown>;
}

/** Shared tooltip: label in ink, values in tabular ink, identity via color chip. */
export function ChartTooltip({
  active,
  payload,
  label,
  formatter,
  labelFormatter = shortDate,
}: {
  active?: boolean;
  payload?: TooltipPayload[];
  label?: string | number;
  formatter?: (v: number, name: string) => string;
  labelFormatter?: (l: string) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-36 rounded-md border border-border bg-surface px-2.5 py-2 text-xs shadow-pop">
      <div className="mb-1 font-medium text-ink">{labelFormatter(String(label))}</div>
      {payload.map((p) => (
        <div key={String(p.dataKey)} className="flex items-center justify-between gap-4 py-0.5">
          <span className="inline-flex items-center gap-1.5 text-ink-3">
            <span className="h-2 w-2 rounded-[2px]" style={{ background: p.color }} />
            {p.name}
          </span>
          <span className="font-medium text-ink tabular">{formatter ? formatter(Number(p.value), String(p.name)) : String(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

export function DataTableToggle({ show, onToggle }: { show: boolean; onToggle: () => void }) {
  return (
    <button onClick={onToggle} className="text-[11px] font-medium text-ink-3 hover:text-ink">
      {show ? "Show chart" : "View as table"}
    </button>
  );
}
