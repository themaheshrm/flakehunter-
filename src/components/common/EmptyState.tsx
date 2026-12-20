import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-14 text-center", className)}>
      <div className="mb-3 grid size-10 place-items-center rounded-lg border border-border bg-surface shadow-sm">
        <Icon className="size-4.5 text-ink-3" />
      </div>
      <h3 className="text-[14px] font-semibold text-ink">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-[13px] text-ink-3">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ title, detail, action }: { title: string; detail?: string; action?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-bad/20 bg-bad-soft px-4 py-3">
      <div className="mt-0.5 size-2 shrink-0 rounded-full bg-bad" />
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-bad-ink">{title}</div>
        {detail && <div className="mt-0.5 text-xs text-bad-ink/80">{detail}</div>}
      </div>
      {action}
    </div>
  );
}
