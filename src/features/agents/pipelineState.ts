import type { AgentId, Execution, StageId } from "@/types";
import { buildSteps, TICK_MS } from "@/state/engine";
import type { StageState } from "@/components/common/Pipeline";

export function pipelineStates(e: Execution): Partial<Record<StageId, StageState>> {
  const steps = buildSteps(e.scenario, e.maxAttempts);
  const out: Partial<Record<StageId, StageState>> = {};
  const current = steps[e.stepIndex];
  steps.forEach((s, i) => {
    if (i < e.stepIndex) {
      let st: StageState = "done";
      const a = e.attempts[s.attempt - 1];
      if (s.stage === "gatekeeper" && a && (a.outcome === "tests_failed" || a.outcome === "regression_failed")) st = "failed";
      if (s.stage === "sonarqube" && a && a.outcome === "quality_gate_failed") st = "failed";
      out[s.stage] = st;
    }
  });
  if (current && (e.status === "running" || e.status === "paused")) out[current.stage] = "active";
  if (e.status === "needs_review") {
    out.pull_request = "skipped";
    out.receipt = "skipped";
  }
  // A new attempt in progress resets later stages of the loop to idle.
  if (current?.stage === "fixer" && (e.status === "running" || e.status === "paused")) {
    if (out.gatekeeper === "done") delete out.gatekeeper;
    if (out.sonarqube === "done") delete out.sonarqube;
  }
  return out;
}

export interface AgentStats {
  success: number;
  failure: number;
  durationMs: number;
  lastActivity: string | null;
  lastMessage: string | null;
}

/** Aggregate per-agent outcomes across executions, derived from their recorded evidence. */
export function agentStats(execs: Execution[]): Record<AgentId, AgentStats> {
  const init = (): AgentStats => ({ success: 0, failure: 0, durationMs: 0, lastActivity: null, lastMessage: null });
  const out: Record<AgentId, AgentStats> = { scout: init(), diagnosis: init(), fixer: init(), gatekeeper: init(), sonarqube: init() };
  for (const e of execs) {
    const steps = buildSteps(e.scenario, e.maxAttempts);
    steps.forEach((s, i) => {
      if (s.agent === "orchestrator") return;
      const tickMs = e.activeMs && e.stepIndex ? e.activeMs / Math.max(1, steps.slice(0, e.stepIndex).reduce((x, y) => x + y.ticks, 0) + e.stepTick) : TICK_MS;
      if (i < e.stepIndex) out[s.agent].durationMs += s.ticks * tickMs;
      else if (i === e.stepIndex) out[s.agent].durationMs += e.stepTick * tickMs;
    });
    const doneStages = new Set(steps.slice(0, e.stepIndex).map((s) => s.stage));
    if (doneStages.has("scout")) out.scout.success++;
    if (doneStages.has("diagnosis")) out.diagnosis.success++;
    for (const a of e.attempts) {
      if (a.outcome === "pending") continue;
      if (a.outcome === "passed") out.fixer.success++;
      else out.fixer.failure++;
      if (a.validation) {
        if (a.outcome === "tests_failed" || a.outcome === "regression_failed") out.gatekeeper.failure++;
        else out.gatekeeper.success++;
      }
      if (a.sonar) {
        if (a.sonar.qualityGate === "OK") out.sonarqube.success++;
        else out.sonarqube.failure++;
      }
    }
    for (const l of e.logs) {
      if (l.agent === "orchestrator") continue;
      const st = out[l.agent];
      if (!st.lastActivity || l.at > st.lastActivity) {
        st.lastActivity = l.at;
        st.lastMessage = l.message;
      }
    }
  }
  return out;
}
