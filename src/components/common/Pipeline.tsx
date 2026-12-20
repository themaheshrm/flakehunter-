import { Fragment } from "react";
import { Check, ChevronRight, RotateCcw, X } from "lucide-react";
import type { StageId } from "@/types";
import { STAGES } from "@/lib/domain";
import { AgentIcon } from "./AgentIcon";
import { cn } from "@/lib/utils";

export type StageState = "idle" | "active" | "done" | "failed" | "skipped";

/**
 * The FlakeHunter pipeline with the Fixer ⇄ Gatekeeper/SonarQube feedback loop.
 * `states` lets callers light up the live stage of an execution.
 */
export function Pipeline({
  states = {},
  attempt,
  maxAttempts,
  compact,
  className,
}: {
  states?: Partial<Record<StageId, StageState>>;
  attempt?: number;
  maxAttempts?: number;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("relative", className)}>
      <div className="flex items-stretch gap-1 overflow-x-auto pb-7 scroll-thin">
        {STAGES.map((s, i) => {
          const st = states[s.id] ?? "idle";
          return (
            <Fragment key={s.id}>
              <div
                className={cn(
                  "relative flex min-w-[104px] flex-1 flex-col items-center gap-1.5 rounded-lg border px-2 py-2.5 text-center transition-all duration-300",
                  st === "active" && "border-accent/50 bg-accent-soft shadow-[0_0_0_3px_rgb(109_74_255/0.08)]",
                  st === "done" && "border-ok/30 bg-ok-soft/60",
                  st === "failed" && "border-bad/30 bg-bad-soft/60",
                  st === "idle" && "border-border bg-surface",
                  st === "skipped" && "border-dashed border-border bg-canvas opacity-60",
                )}
              >
                <span
                  className={cn(
                    "grid size-7 place-items-center rounded-md border bg-surface",
                    st === "active" ? "border-accent/40 text-accent" : st === "done" ? "border-ok/30 text-ok-ink" : st === "failed" ? "border-bad/30 text-bad-ink" : "border-border text-ink-3",
                  )}
                >
                  {st === "done" ? <Check className="size-3.5" /> : st === "failed" ? <X className="size-3.5" /> : <AgentIcon agent={s.id} />}
                </span>
                <span className={cn("text-[12px] font-medium", st === "idle" ? "text-ink-2" : "text-ink")}>{s.label}</span>
                {!compact && (
                  <span className="text-[10px] uppercase tracking-wide text-ink-4">
                    {st === "active" ? <span className="text-accent-ink">running</span> : st === "done" ? "done" : st === "failed" ? <span className="text-bad-ink">rejected</span> : i < 5 ? "agent" : "output"}
                  </span>
                )}
                {st === "active" && <span className="absolute -top-1 right-2 size-2 rounded-full bg-accent animate-pulse-dot" />}
              </div>
              {i < STAGES.length - 1 && <ChevronRight className="size-3.5 shrink-0 self-center text-ink-4" />}
            </Fragment>
          );
        })}
      </div>
      {/* Feedback loop: Gatekeeper / SonarQube → Fixer */}
      <div className="pointer-events-none absolute bottom-0 left-0 right-0 hidden h-6 md:block" aria-hidden>
        <div className="absolute bottom-2 h-3 rounded-b-md border-x border-b border-dashed border-warn/60" style={{ left: "35.7%", width: "28.6%" }} />
        <span className="absolute -bottom-0.5 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap bg-surface px-1.5 text-[10px] font-medium text-warn-ink" style={{ left: "50%" }}>
          <RotateCcw className="size-2.5" />
          feedback loop{attempt ? ` · attempt ${attempt}/${maxAttempts}` : " · max 3 attempts"}
        </span>
      </div>
    </div>
  );
}
