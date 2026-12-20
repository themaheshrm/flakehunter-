import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function StatTile({
  label,
  value,
  sub,
  icon: Icon,
  delta,
  className,
  onClick,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: LucideIcon;
  delta?: { value: string; good: boolean } | null;
  className?: string;
  onClick?: () => void;
}) {
  const Comp = onClick ? "button" : "div";
  return (
    <Comp
      onClick={onClick}
      className={cn(
        "group flex flex-col items-start rounded-lg border border-border bg-surface px-4 py-3.5 text-left shadow-sm transition-colors",
        onClick && "hover:border-border-strong cursor-pointer",
        className,
      )}
    >
      <div className="flex w-full items-center justify-between gap-2">
        <span className="text-xs font-medium text-ink-3">{label}</span>
        {Icon && <Icon className="size-3.5 text-ink-4 group-hover:text-ink-3" />}
      </div>
      <div className="mt-2 text-[24px] font-semibold leading-none tracking-[-0.02em] text-ink tabular">{value}</div>
      <div className="mt-2 flex min-h-4 items-center gap-1.5 text-xs text-ink-3">
        {delta && (
          <span className={cn("font-medium tabular", delta.good ? "text-ok-ink" : "text-bad-ink")}>
            {delta.good ? "↓" : "↑"} {delta.value}
          </span>
        )}
        {sub}
      </div>
    </Comp>
  );
}
