import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-[5px] border px-1.5 h-5 text-[11px] font-medium leading-none whitespace-nowrap [&_svg]:size-3",
  {
    variants: {
      tone: {
        neutral: "bg-subtle text-ink-2 border-border",
        accent: "bg-accent-soft text-accent-ink border-accent/20",
        ok: "bg-ok-soft text-ok-ink border-ok/20",
        warn: "bg-warn-soft text-warn-ink border-warn/25",
        bad: "bg-bad-soft text-bad-ink border-bad/20",
        info: "bg-info-soft text-info-ink border-info/20",
        outline: "bg-surface text-ink-2 border-border",
        dark: "bg-ink text-white border-ink",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
