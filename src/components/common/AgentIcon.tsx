import { Bot, GitPullRequest, Radar, ReceiptText, ShieldCheck, Stethoscope, Wrench, Gauge, Settings2 } from "lucide-react";
import type { AgentId, StageId } from "@/types";
import { cn } from "@/lib/utils";

export const STAGE_ICON: Record<StageId | "orchestrator" | "github" | "system", typeof Bot> = {
  scout: Radar,
  diagnosis: Stethoscope,
  fixer: Wrench,
  gatekeeper: ShieldCheck,
  sonarqube: Gauge,
  pull_request: GitPullRequest,
  receipt: ReceiptText,
  orchestrator: Bot,
  github: GitPullRequest,
  system: Settings2,
};

export function AgentIcon({ agent, className, boxed }: { agent: AgentId | StageId | "orchestrator" | "github" | "system"; className?: string; boxed?: boolean }) {
  const Icon = STAGE_ICON[agent] ?? Bot;
  if (!boxed) return <Icon className={cn("size-3.5", className)} />;
  return (
    <span className={cn("grid size-7 shrink-0 place-items-center rounded-md border border-border bg-surface text-ink-2 shadow-xs", className)}>
      <Icon className="size-3.5" />
    </span>
  );
}
