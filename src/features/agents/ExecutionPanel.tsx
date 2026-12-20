import { Link } from "react-router-dom";
import { ArrowRight, CircleCheck, CircleX, Gauge, History, Pause, Play, RotateCcw, ScrollText, Square, Zap, ReceiptText } from "lucide-react";
import { toast } from "sonner";
import type { Execution, FlakyTest, Repository } from "@/types";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tooltip } from "@/components/ui/tooltip";
import { Pipeline } from "@/components/common/Pipeline";
import { RunStrip } from "@/components/common/RunStrip";
import { ExecutionStatusBadge } from "@/components/common/StatusBadges";
import { SourceBadge } from "@/components/common/SourceBadge";
import { AgentIcon } from "@/components/common/AgentIcon";
import { LogStream } from "./LogViewer";
import { pipelineStates } from "./pipelineState";
import { actions, useAppState } from "@/state/store";
import { canResumeFromCheckpoint, currentStep, progressOf, REGRESSION_SUITE_SIZE, stepProgress } from "@/state/engine";
import { AGENT_BY_ID, STAGE_LABEL } from "@/lib/domain";
import { formatDuration, formatInr, formatUsd, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

const OUTCOME_LABEL = {
  pending: { label: "In progress", tone: "accent" as const },
  passed: { label: "Passed all gates", tone: "ok" as const },
  tests_failed: { label: "Validation failed", tone: "bad" as const },
  regression_failed: { label: "Regression failed", tone: "bad" as const },
  quality_gate_failed: { label: "Quality Gate failed", tone: "bad" as const },
};

export function ExecutionPanel({ exec, test, repo, onShowLogs }: { exec: Execution; test: FlakyTest; repo: Repository; onShowLogs: () => void }) {
  const speed = useAppState((s) => s.settings.simulationSpeed);
  const rate = useAppState((s) => s.settings.usdToInr);
  const step = currentStep(exec);
  const live = exec.status === "running" || exec.status === "paused";
  const baseline = exec.runs.filter((r) => r.phase === "baseline").map((r) => r.outcome);
  const validation = exec.runs.filter((r) => r.phase === "validation" && r.attempt === Math.max(1, exec.attempt)).map((r) => r.outcome);
  const lastCp = exec.checkpoints[exec.checkpoints.length - 1];

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[12px] text-ink-3">{exec.id}</span>
            <ExecutionStatusBadge status={exec.status} />
            <SourceBadge source={exec.source} />
          </div>
          <Link to={`/tests/${test.id}`} className="mt-1 block truncate font-mono text-[14px] font-medium text-ink hover:underline">{test.suite}</Link>
          <div className="text-xs text-ink-3">{repo.fullName} · <span className="font-mono">{repo.selectedBranch}</span> · started {timeAgo(exec.startedAt)}</div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {exec.status === "running" && (
            <>
              <Tooltip content="Simulation speed">
                <div className="inline-flex rounded-md border border-border bg-subtle p-0.5">
                  {([1, 2, 4] as const).map((s) => (
                    <button key={s} onClick={() => actions.updateSettings({ simulationSpeed: s })} className={cn("h-6 rounded-[5px] px-2 text-[11px] font-medium", speed === s ? "bg-surface text-ink shadow-sm" : "text-ink-3")}>
                      {s}×
                    </button>
                  ))}
                </div>
              </Tooltip>
              <Button size="sm" onClick={() => actions.pause(exec.id)}><Pause /> Pause</Button>
            </>
          )}
          {exec.status === "paused" && <Button size="sm" variant="primary" onClick={() => actions.resume(exec.id)}><Play /> Resume</Button>}
          {live && <Button size="sm" variant="danger" onClick={() => { actions.stop(exec.id); toast("Execution stopped", { description: "The last checkpoint is kept, so you can resume from it." }); }}><Square /> Stop</Button>}
          {exec.status === "running" && (
            <Tooltip content="Mark the run as interrupted, as if the browser tab had closed mid-step. Partial progress since the last checkpoint is discarded on resume.">
              <Button size="sm" variant="ghost" onClick={() => { actions.simulateCrash(exec.id); toast.warning("Interruption simulated", { description: "Resume from the last checkpoint to continue." }); }}><Zap /> Simulate interruption</Button>
            </Tooltip>
          )}
          {canResumeFromCheckpoint(exec) && (
            <Button size="sm" variant="accent" onClick={() => { actions.resumeFromCheckpoint(exec.id); toast.success("Resumed from checkpoint", { description: lastCp?.label }); }}>
              <RotateCcw /> Resume from checkpoint
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onShowLogs}><ScrollText /> Logs</Button>
        </div>
      </div>

      <div className="space-y-4 px-4 py-4">
        <Pipeline states={pipelineStates(exec)} attempt={exec.attempt || undefined} maxAttempts={exec.maxAttempts} />

        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-ink-2">
              {step && live ? (
                <>
                  <AgentIcon agent={step.stage} />
                  <span className="font-medium">{step.agent === "orchestrator" ? STAGE_LABEL[step.stage] : AGENT_BY_ID[step.agent].name}</span>
                  <span className="text-ink-3">— {step.label}</span>
                  <span className="text-ink-4 tabular">({Math.round(stepProgress(exec) * 100)}%)</span>
                </>
              ) : exec.status === "completed" ? (
                <span className="font-medium text-ok-ink">Pipeline complete — fix verified</span>
              ) : exec.status === "needs_review" ? (
                <span className="font-medium text-warn-ink">Stopped after {exec.attempts.length} attempts — needs human review</span>
              ) : step ? (
                <span className="text-ink-3">Halted at: {step.label}</span>
              ) : null}
            </span>
            <span className="text-ink-3 tabular">{Math.round(progressOf(exec) * 100)}%</span>
          </div>
          <Progress value={progressOf(exec) * 100} tone={exec.status === "completed" ? "ok" : exec.status === "needs_review" || exec.status === "interrupted" ? "warn" : "accent"} />
        </div>

        {exec.status === "interrupted" && lastCp && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warn/30 bg-warn-soft px-3.5 py-2.5 text-[13px] text-warn-ink">
            <History className="size-4" />
            <span className="flex-1">Interrupted. Last checkpoint: <b>{lastCp.label}</b>, saved {timeAgo(lastCp.savedAt)}. Resuming restores that state and re-runs the current step.</span>
            <Button size="sm" variant="accent" onClick={() => actions.resumeFromCheckpoint(exec.id)}><RotateCcw /> Resume</Button>
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-border p-3">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-medium text-ink">Baseline · Scout</span>
              <span className="text-ink-3 tabular">
                {exec.counters.baselineRuns} runs · <span className="text-bad-ink">{exec.counters.baselineFailures} failed</span>
              </span>
            </div>
            <RunStrip outcomes={baseline} total={100} columns={25} />
          </div>
          <div className="rounded-lg border border-border p-3">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-medium text-ink">Validation · Gatekeeper {exec.attempt ? `(attempt ${exec.attempt})` : ""}</span>
              <span className="text-ink-3 tabular">
                {validation.length} runs · <span className={validation.includes("fail") ? "text-bad-ink" : "text-ok-ink"}>{validation.filter((o) => o === "fail").length} failed</span>
                {exec.counters.regressionTotal > 0 && <> · regression {exec.counters.regressionPassed}/{REGRESSION_SUITE_SIZE}</>}
              </span>
            </div>
            <RunStrip outcomes={validation} total={100} columns={25} />
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-ink">Repair attempts</span>
              <span className="text-[11px] text-ink-4">limit {exec.maxAttempts}</span>
            </div>
            <div className="space-y-2">
              {exec.attempts.length === 0 && <div className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-ink-4">The Fixer starts after diagnosis.</div>}
              {exec.attempts.map((a) => {
                const o = OUTCOME_LABEL[a.outcome];
                return (
                  <div key={a.number} className="rounded-md border border-border px-3 py-2.5 animate-slide-up">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-ink">Attempt {a.number}</span>
                      <Badge tone={o.tone}>{a.outcome === "passed" ? <CircleCheck /> : a.outcome === "pending" ? null : <CircleX />}{o.label}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-ink-3">{a.patchSummary}</p>
                    {a.feedback && (
                      <p className="mt-1.5 flex gap-1.5 rounded bg-warn-soft px-2 py-1 text-[11px] text-warn-ink">
                        <RotateCcw className="mt-0.5 size-3 shrink-0" /> Feedback to Fixer: {a.feedback}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
              <div className="rounded-md bg-canvas px-2.5 py-2"><dt className="text-ink-4">Duration</dt><dd className="font-medium tabular">{formatDuration(exec.activeMs)}</dd></div>
              <div className="rounded-md bg-canvas px-2.5 py-2"><dt className="text-ink-4">Model cost</dt><dd className="font-medium tabular">{formatUsd(exec.costUsd, 3)}</dd><dd className="text-[10px] text-ink-4">{formatInr(exec.costUsd, rate)}</dd></div>
              <div className="rounded-md bg-canvas px-2.5 py-2"><dt className="text-ink-4">Checkpoints</dt><dd className="font-medium tabular">{exec.checkpoints.length}</dd><dd className="text-[10px] text-ink-4">{lastCp ? timeAgo(lastCp.savedAt) : ""}</dd></div>
            </dl>
          </div>
          <div className="flex min-h-[300px] flex-col overflow-hidden rounded-lg border border-border">
            <div className="flex items-center justify-between border-b border-border bg-canvas px-3 py-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-ink">
                {exec.status === "running" && <span className="size-1.5 rounded-full bg-accent animate-pulse-dot" />}
                Execution timeline
              </span>
              <span className="text-[11px] text-ink-4">{exec.logs.length} events</span>
            </div>
            <LogStream logs={exec.logs} className="h-[300px] py-1.5" />
          </div>
        </div>

        {(exec.resultFixId || exec.status === "completed") && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-ok/25 bg-ok-soft/60 px-3.5 py-2.5">
            <Gauge className="size-4 text-ok-ink" />
            <span className="flex-1 text-[13px] text-ok-ink">{exec.status === "completed" ? "Fix verified. Evidence has been recorded." : "Run finished. Evidence preserved for review."}</span>
            {exec.resultFixId && <Button size="sm" asChild><Link to={`/fixes/${exec.resultFixId}`}>Verification report <ArrowRight /></Link></Button>}
            {exec.resultPrId && <Button size="sm" variant="primary" asChild><Link to={`/receipts/${exec.resultFixId}`}><ReceiptText /> Proof receipt</Link></Button>}
          </div>
        )}
      </div>
    </Card>
  );
}
