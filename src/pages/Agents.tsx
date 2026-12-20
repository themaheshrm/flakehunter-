import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bot, Cpu, Info, Play, Server } from "lucide-react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { AgentId, Execution } from "@/types";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Dialog, SheetContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/common/EmptyState";
import { AgentIcon } from "@/components/common/AgentIcon";
import { ExecutionStatusBadge } from "@/components/common/StatusBadges";
import { ExecutionPanel } from "@/features/agents/ExecutionPanel";
import { LogPanel, LogStream } from "@/features/agents/LogViewer";
import { agentStats } from "@/features/agents/pipelineState";
import { useNewAnalysis } from "@/features/analysis/NewAnalysisDialog";
import { useBackendHealth } from "@/features/system/useBackendHealth";
import { useData } from "@/state/selectors";
import { useAppState } from "@/state/store";
import { currentStep, progressOf, stepProgress } from "@/state/engine";
import { AGENTS, AGENT_BY_ID } from "@/lib/domain";
import { formatDuration, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

const AGENT_IO: Record<AgentId, { inputs: string; outputs: string; config: (s: { baselineRuns: number; minValidationRuns: number; maxAttempts: number; model: string }) => string[] }> = {
  scout: { inputs: "Repository, branch, test selection", outputs: "Per-run outcomes, failure traces, flake rate", config: (s) => [`${s.baselineRuns} baseline executions`, "Randomized order, 4 workers"] },
  diagnosis: { inputs: "Failure traces, run metadata (order, worker, timing)", outputs: "Root cause category, confidence, evidence", config: (s) => [`Model: ${s.model}`, "Order bisection, signature clustering"] },
  fixer: { inputs: "Diagnosis, source files, prior feedback", outputs: "Minimal patch (changed files, summary)", config: (s) => [`Model: ${s.model}`, `Up to ${s.maxAttempts} attempts`] },
  gatekeeper: { inputs: "Patch branch", outputs: "Post-fix run stats, regression results, accept/reject", config: (s) => [`${s.minValidationRuns} validation runs, 0 failures required`, "Full regression suite", `Retry limit ${s.maxAttempts}`] },
  sonarqube: { inputs: "Patch branch", outputs: "Quality Gate status, new issues → Fixer", config: () => ["Quality Gate: Sonar way (new code)", "Fails on any new issue"] },
};

function AgentCard({ id, exec, stats, onDetails, active }: { id: AgentId; exec?: Execution; stats: ReturnType<typeof agentStats>[AgentId]; onDetails: () => void; active: boolean }) {
  const meta = AGENT_BY_ID[id];
  const step = exec ? currentStep(exec) : undefined;
  const isCurrent = !!exec && step?.agent === id && (exec.status === "running" || exec.status === "paused");
  const status = isCurrent ? (exec!.status === "paused" ? "Paused" : "Running") : "Idle";
  return (
    <Card className={cn("flex flex-col p-3.5 transition-all", isCurrent && exec!.status === "running" && "border-accent/40 shadow-[0_0_0_3px_rgb(109_74_255/0.07)]", active && "ring-1 ring-ink/10")}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className={cn("grid size-8 place-items-center rounded-md border", isCurrent ? "border-accent/30 bg-accent-soft text-accent" : "border-border bg-canvas text-ink-2")}>
            <AgentIcon agent={id} className="size-4" />
          </span>
          <div>
            <div className="text-[13px] font-semibold text-ink">{meta.name}</div>
            <div className="text-[11px] text-ink-4">{meta.role}</div>
          </div>
        </div>
        <Badge tone={status === "Running" ? "accent" : status === "Paused" ? "info" : "neutral"}>
          {status === "Running" && <span className="size-1.5 rounded-full bg-accent animate-pulse-dot" />}
          {status}
        </Badge>
      </div>
      <div className="mt-3 min-h-[34px] text-xs text-ink-2">{isCurrent ? step!.label : <span className="text-ink-4">Waiting for work</span>}</div>
      <Progress className="mt-2" value={isCurrent ? stepProgress(exec!) * 100 : 0} tone={isCurrent ? "accent" : "ink"} />
      <dl className="mt-3 grid grid-cols-3 gap-1 text-[11px]">
        <div><dt className="text-ink-4">Success</dt><dd className="font-medium text-ok-ink tabular">{stats.success}</dd></div>
        <div><dt className="text-ink-4">Failed</dt><dd className={cn("font-medium tabular", stats.failure ? "text-bad-ink" : "text-ink-3")}>{stats.failure}</dd></div>
        <div><dt className="text-ink-4">Time</dt><dd className="font-medium tabular">{formatDuration(stats.durationMs)}</dd></div>
      </dl>
      <div className="mt-2 truncate text-[11px] text-ink-4" title={stats.lastMessage ?? ""}>Last activity: {stats.lastActivity ? timeAgo(stats.lastActivity) : "never"}</div>
      <Button size="sm" variant="ghost" className="-mx-1 mt-2 self-start" onClick={onDetails}>View details</Button>
    </Card>
  );
}

export default function Agents() {
  const [params, setParams] = useSearchParams();
  const { executions, testById, repoById } = useData();
  const settings = useAppState((s) => s.settings);
  const health = useBackendHealth();
  const open = useNewAnalysis();
  const [logsOpen, setLogsOpen] = useState(false);
  const [agentDetail, setAgentDetail] = useState<AgentId | null>(null);

  const sorted = useMemo(() => [...executions].sort((a, b) => b.startedAt.localeCompare(a.startedAt)), [executions]);
  const requested = params.get("run");
  const selected = sorted.find((e) => e.id === requested) ?? sorted.find((e) => e.status === "running") ?? sorted.find((e) => e.status === "interrupted" || e.status === "paused") ?? sorted[0];
  const stats = useMemo(() => agentStats(executions), [executions]);
  const test = selected ? testById[selected.testId] : undefined;
  const repo = selected ? repoById[selected.repoId] : undefined;

  return (
    <>
      <PageHeader
        title="AI Agent Control Center"
        description="Five specialised agents collaborate on every flaky test. The Fixer loops with the Gatekeeper and SonarQube until all gates pass, or the retry limit is reached."
        actions={<Button variant="primary" onClick={() => open()}><Play className="fill-current" /> Start execution</Button>}
      />

      <div className="mb-4 grid gap-2 md:grid-cols-2">
        <div className="flex items-start gap-2.5 rounded-lg border border-accent/20 bg-accent-soft/50 px-3.5 py-2.5 text-xs text-accent-ink">
          <Cpu className="mt-0.5 size-3.5 shrink-0" />
          <div><b>Simulated agents (active).</b> Scripted runs in this browser. They make no model calls, run no tests and create no SonarQube scans or PRs. Every output is labelled SIMULATED.</div>
        </div>
        <div className={cn("flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs", health.isSuccess ? "border-ok/25 bg-ok-soft/60 text-ok-ink" : "border-border bg-surface text-ink-3")}>
          <Server className="mt-0.5 size-3.5 shrink-0" />
          <div>
            <b>Connected agents: {health.isLoading ? "checking…" : health.isSuccess ? (health.data.runner.available ? "runner online" : "backend online, no runner registered") : "backend offline"}.</b>{" "}
            Real agent execution runs in the FastAPI backend with durable checkpoints in PostgreSQL.
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {AGENTS.map((a) => (
          <AgentCard key={a.id} id={a.id} exec={selected} stats={stats[a.id]} onDetails={() => setAgentDetail(a.id)} active={agentDetail === a.id} />
        ))}
      </div>

      <div className="mt-5 grid gap-4 xl:grid-cols-[1fr_280px]">
        <div className="min-w-0">
          {selected && test && repo ? (
            <ExecutionPanel exec={selected} test={test} repo={repo} onShowLogs={() => setLogsOpen(true)} />
          ) : (
            <Card>
              <EmptyState icon={Bot} title="No executions yet" description="Start an analysis to watch the agents work through a flaky test." action={<Button variant="primary" onClick={() => open()}><Play /> Start execution</Button>} />
            </Card>
          )}
        </div>
        <Card className="h-fit">
          <div className="border-b border-border px-3.5 py-2.5 text-[13px] font-semibold">Executions</div>
          <ul className="max-h-[640px] overflow-y-auto p-1.5 scroll-thin">
            {sorted.map((e) => (
              <li key={e.id}>
                <button
                  onClick={() => setParams({ run: e.id }, { replace: true })}
                  className={cn("w-full rounded-md px-2.5 py-2 text-left transition-colors", selected?.id === e.id ? "bg-subtle" : "hover:bg-canvas")}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-ink-3">{e.id}</span>
                    <ExecutionStatusBadge status={e.status} />
                  </div>
                  <div className="mt-1 truncate font-mono text-[12px] text-ink">{testById[e.testId]?.suite}</div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <Progress value={progressOf(e) * 100} className="h-1" tone={e.status === "completed" ? "ok" : e.status === "needs_review" ? "warn" : "accent"} />
                    <span className="shrink-0 text-[10px] text-ink-4">{timeAgo(e.startedAt)}</span>
                  </div>
                </button>
              </li>
            ))}
            {sorted.length === 0 && <li className="px-3 py-6 text-center text-xs text-ink-4">None yet</li>}
          </ul>
        </Card>
      </div>

      <Dialog open={logsOpen} onOpenChange={setLogsOpen}>
        <SheetContent className="max-w-2xl">
          <div className="border-b border-border px-4 py-3.5">
            <DialogPrimitive.Title className="text-[14px] font-semibold">Execution logs</DialogPrimitive.Title>
            <DialogPrimitive.Description className="font-mono text-xs text-ink-3">{selected?.id} · {test?.name}</DialogPrimitive.Description>
          </div>
          {selected && <LogPanel logs={selected.logs} filename={`${selected.id}-logs.txt`} />}
        </SheetContent>
      </Dialog>

      <Dialog open={!!agentDetail} onOpenChange={(o) => !o && setAgentDetail(null)}>
        <SheetContent className="max-w-lg">
          {agentDetail && (
            <>
              <div className="border-b border-border px-5 py-4">
                <div className="flex items-center gap-3">
                  <AgentIcon agent={agentDetail} boxed className="size-9" />
                  <div>
                    <DialogPrimitive.Title className="text-[15px] font-semibold">{AGENT_BY_ID[agentDetail].name} Agent</DialogPrimitive.Title>
                    <DialogPrimitive.Description className="text-xs text-ink-3">{AGENT_BY_ID[agentDetail].role}</DialogPrimitive.Description>
                  </div>
                </div>
                <p className="mt-3 text-[13px] text-ink-2">{AGENT_BY_ID[agentDetail].description}</p>
              </div>
              <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 scroll-thin">
                <dl className="space-y-2 text-[13px]">
                  <div><dt className="text-xs text-ink-4">Inputs</dt><dd className="text-ink">{AGENT_IO[agentDetail].inputs}</dd></div>
                  <div><dt className="text-xs text-ink-4">Outputs</dt><dd className="text-ink">{AGENT_IO[agentDetail].outputs}</dd></div>
                  <div>
                    <dt className="text-xs text-ink-4">Configuration</dt>
                    <dd><ul className="mt-1 list-disc space-y-0.5 pl-4 text-ink-2">{AGENT_IO[agentDetail].config(settings).map((c) => <li key={c}>{c}</li>)}</ul></dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-4">Connection</dt>
                    <dd className="mt-1 flex items-start gap-1.5 text-xs text-ink-3"><Info className="mt-0.5 size-3 shrink-0" />Simulated in browser. A live implementation is outlined in <code className="font-mono">backend/app/agents/{agentDetail}.py</code>.</dd>
                  </div>
                </dl>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="rounded-md bg-canvas p-2.5"><div className="text-ink-4">Success</div><div className="text-[16px] font-semibold text-ok-ink tabular">{stats[agentDetail].success}</div></div>
                  <div className="rounded-md bg-canvas p-2.5"><div className="text-ink-4">Failed</div><div className="text-[16px] font-semibold tabular">{stats[agentDetail].failure}</div></div>
                  <div className="rounded-md bg-canvas p-2.5"><div className="text-ink-4">Time</div><div className="text-[16px] font-semibold tabular">{formatDuration(stats[agentDetail].durationMs)}</div></div>
                </div>
                <div>
                  <div className="mb-1.5 text-xs font-medium text-ink">Recent activity</div>
                  <div className="overflow-hidden rounded-lg border border-border">
                    <LogStream
                      follow={false}
                      className="max-h-[320px] py-1"
                      logs={executions.flatMap((e) => e.logs.filter((l) => l.agent === agentDetail)).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40)}
                    />
                  </div>
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Dialog>
    </>
  );
}
