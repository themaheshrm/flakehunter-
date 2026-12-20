import type { RootCause } from "@/types";
import { ROOT_CAUSES } from "@/lib/domain";
import { Tooltip } from "@/components/ui/tooltip";
import { Activity, Boxes, Clock, Dice5, Globe, ListOrdered, Server } from "lucide-react";

export const ROOT_CAUSE_ICON = {
  race_condition: Activity,
  shared_state: Boxes,
  timing: Clock,
  network: Globe,
  test_order: ListOrdered,
  external_service: Server,
  randomness: Dice5,
} satisfies Record<RootCause, unknown>;

export function RootCauseTag({ cause, short }: { cause: RootCause; short?: boolean }) {
  const Icon = ROOT_CAUSE_ICON[cause];
  const m = ROOT_CAUSES[cause];
  return (
    <Tooltip content={m.description}>
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] text-ink-2">
        <Icon className="size-3.5 text-ink-3" />
        {short ? m.short : m.label}
      </span>
    </Tooltip>
  );
}
