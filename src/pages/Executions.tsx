import { useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Check, CircleDashed, Database, History, Loader2, RotateCcw, Save, ScrollText, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState } from "@/components/common/EmptyState";
import { ExecutionStatusBadge } from "@/components/common/StatusBadges";
import { SourceBadge } from "@/components/common/SourceBadge";
import { AgentIcon } from "@/components/common/AgentIcon";
import { LogPanel } from "@/features/agents/LogViewer";
import { useData } from "@/state/selectors";
import { actions, STORAGE_KEY } from "@/state/store";
import { buildSteps, canResumeFromCheckpoint, currentStep, progressOf } from "@/state/engine";
import { STAGE_LABEL } from "@/lib/domain";
import { formatDateTime, formatTime, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

function RecoveryExplainer() {
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>How recovery works</CardTitle>
          <CardDescription>What is implemented and tested, and what is not yet</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-[13px]">
        <div className="rounded-lg border border-ok/25 bg-ok-soft/50 p-3">
          <div className="flex items-center gap-2 font-medium text-ok-ink"><Check className="size-4" /> Browser simulation: implemented and tested</div>
          <p className="mt-1 text-xs text-ink-2">
            A checkpoint is saved at every step boundary. State is persisted to <code className="font-mono">localStorage[{STORAGE_KEY}]</code> on every change and flushed on unload.
            After a reload, runs that were in flight are marked <b>interrupted</b>. Resuming restores the last checkpoint and repeats the current step.
            Covered by <code className="font-mono">src/state/engine.test.ts</code> (serialize → reload → resume gives the same result as an uninterrupted run).
          </p>
        </div>
        <div className="rounded-lg border border-border p-3">
          <div className="flex items-center gap-2 font-medium text-ink"><Database className="size-4 text-ink-3" /> Backend durable execution: persistence layer only</div>
          <p className="mt-1 text-xs text-ink-3">
            <code className="font-mono">backend/app/checkpoints.py</code> stores checkpoints transactionally (SQLite locally, PostgreSQL in production), and its tests cover save, load and restart reads.
            Agent workers that resume from those checkpoints are not implemented yet, so server-side recovery is <b>not</b> claimed.
          </p>
        </div>
        <p className="text-xs text-ink-3">Try it: start a run, then reload the page (or press <i>Simulate interruption</i>) and resume it here.</p>
      </CardContent>
    </Card>
  );
}

export default function Executions() {
  const { executions, testById, repoById } = useData();
  const [params, setParams] = useSearchParams();
  const sorted = useMemo(() => [...executions].sort((a, b) => b.startedAt.localeCompare(a.startedAt)), [executions]);
  const selected = sorted.find((e) => e.id === params.get("run")) ?? sorted[0];

  const steps = selected ? buildSteps(selected.scenario, selected.maxAttempts) : [];

  return (
    <>
      <PageHeader title="Execution History & Checkpoints" description="Durable execution state for every agent run: stage, saved checkpoints, completed and pending tasks, and logs." />

      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <Card className="min-w-0">
          {sorted.length === 0 ? (
            <EmptyState icon={History} title="No executions" description="Agent runs and their checkpoints appear here." />
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Execution</TH>
                  <TH>Current stage</TH>
                  <TH>Status</TH>
                  <TH>Progress</TH>
                  <TH>Last checkpoint</TH>
                  <TH>Resume</TH>
                </TR>
              </THead>
              <TBody>
                {sorted.map((e) => {
                  const step = currentStep(e);
                  const cp = e.checkpoints[e.checkpoints.length - 1];
                  return (
                    <TR key={e.id} onClick={() => setParams({ run: e.id }, { replace: true })} className={cn("cursor-pointer hover:bg-canvas", selected?.id === e.id && "bg-subtle hover:bg-subtle")}>
                      <TD>
                        <div className="font-mono text-[12px] font-medium text-ink">{e.id}</div>
                        <div className="max-w-[220px] truncate font-mono text-[11px] text-ink-4">{testById[e.testId]?.suite}</div>
                      </TD>
                      <TD className="text-[12px]">{step ? <span className="inline-flex items-center gap-1.5"><AgentIcon agent={step.stage} />{STAGE_LABEL[step.stage]}</span> : <span className="text-ink-3">Finished</span>}</TD>
                      <TD><ExecutionStatusBadge status={e.status} /></TD>
                      <TD className="w-28"><Progress value={progressOf(e) * 100} tone={e.status === "completed" ? "ok" : e.status === "needs_review" || e.status === "interrupted" ? "warn" : "accent"} /></TD>
                      <TD className="whitespace-nowrap text-xs text-ink-3">{cp ? timeAgo(cp.savedAt) : "—"}</TD>
                      <TD>
                        {canResumeFromCheckpoint(e) ? (
                          <Button size="sm" variant="accent" onClick={(ev) => { ev.stopPropagation(); actions.resumeFromCheckpoint(e.id); toast.success(`Resumed ${e.id}`); }}><RotateCcw /> Resume</Button>
                        ) : (
                          <span className="text-xs text-ink-4">{e.status === "running" || e.status === "paused" ? "Live" : "Not needed"}</span>
                        )}
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
        </Card>
        <RecoveryExplainer />
      </div>

      {selected && (
        <Card className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[13px] font-semibold">{selected.id}</span>
              <ExecutionStatusBadge status={selected.status} />
              <SourceBadge source={selected.source} />
              <span className="text-xs text-ink-3">{repoById[selected.repoId]?.name} · started {formatDateTime(selected.startedAt)}</span>
            </div>
            <div className="flex gap-1.5">
              <Button size="sm" asChild><Link to={`/agents?run=${selected.id}`}>Open in Control Center</Link></Button>
              {selected.status !== "running" && selected.status !== "paused" && selected.source === "simulated" && (
                <Button size="sm" variant="danger" onClick={() => { actions.deleteExecution(selected.id); setParams({}); toast("Execution deleted"); }}><Trash2 /> Delete</Button>
              )}
            </div>
          </div>
          <Tabs defaultValue="checkpoints" className="px-4 pb-4">
            <TabsList>
              <TabsTrigger value="checkpoints"><Save /> Checkpoints <span className="text-ink-4">{selected.checkpoints.length}</span></TabsTrigger>
              <TabsTrigger value="tasks"><Check /> Tasks</TabsTrigger>
              <TabsTrigger value="logs"><ScrollText /> Logs <span className="text-ink-4">{selected.logs.length}</span></TabsTrigger>
            </TabsList>
            <TabsContent value="checkpoints">
              <ol className="relative space-y-0">
                {[...selected.checkpoints].reverse().map((cp, i) => {
                  const latest = i === 0;
                  return (
                    <li key={cp.id} className="flex gap-3">
                      <div className="flex flex-col items-center">
                        <span className={cn("mt-1 grid size-6 place-items-center rounded-full border", latest ? "border-accent/40 bg-accent-soft text-accent" : "border-border bg-surface text-ink-3")}><Save className="size-3" /></span>
                        {i < selected.checkpoints.length - 1 && <span className="w-px flex-1 bg-border" />}
                      </div>
                      <div className="flex flex-1 flex-wrap items-start justify-between gap-2 pb-4">
                        <div>
                          <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                            {cp.label}
                            {latest && <Badge tone="accent">Latest</Badge>}
                          </div>
                          <div className="mt-0.5 text-xs text-ink-3">
                            {formatTime(cp.savedAt)} · step {cp.stepIndex + 1}/{steps.length} · attempt {cp.attempt || "—"} · baseline {cp.snapshot.counters.baselineFailures}/{cp.snapshot.counters.baselineRuns} · {cp.snapshot.attempts.length} patch{cp.snapshot.attempts.length === 1 ? "" : "es"}
                          </div>
                        </div>
                        {canResumeFromCheckpoint(selected) && (
                          <Button size="sm" variant={latest ? "accent" : "secondary"} onClick={() => { actions.resumeFromCheckpoint(selected.id, cp.id); toast.success("Restored checkpoint", { description: cp.label }); }}>
                            <RotateCcw /> Restore here
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </TabsContent>
            <TabsContent value="tasks">
              <div className="grid gap-4 md:grid-cols-2">
                {(["Completed", "Pending"] as const).map((group) => {
                  const list = steps.map((s, i) => ({ s, i })).filter(({ i }) => (group === "Completed" ? i < selected.stepIndex : i >= selected.stepIndex));
                  return (
                    <div key={group}>
                      <div className="mb-2 text-xs font-medium text-ink">{group} <span className="text-ink-4">{list.length}</span></div>
                      <ul className="space-y-1">
                        {list.map(({ s, i }) => {
                          const current = i === selected.stepIndex && (selected.status === "running" || selected.status === "paused");
                          const a = selected.attempts[s.attempt - 1];
                          const failed = group === "Completed" && ((s.stage === "gatekeeper" && a && (a.outcome === "tests_failed" || a.outcome === "regression_failed")) || (s.stage === "sonarqube" && a?.outcome === "quality_gate_failed"));
                          return (
                            <li key={i} className={cn("flex items-center gap-2.5 rounded-md border px-3 py-2 text-[13px]", current ? "border-accent/40 bg-accent-soft/50" : "border-border")}>
                              {group === "Completed" ? (failed ? <X className="size-3.5 text-bad" /> : <Check className="size-3.5 text-ok" />) : current ? <Loader2 className="size-3.5 animate-spin text-accent" /> : <CircleDashed className="size-3.5 text-ink-4" />}
                              <AgentIcon agent={s.stage} className="text-ink-3" />
                              <span className="flex-1">{s.label}</span>
                              {failed && <span className="text-[11px] text-bad-ink">rejected</span>}
                            </li>
                          );
                        })}
                        {list.length === 0 && <li className="rounded-md border border-dashed border-border px-3 py-3 text-center text-xs text-ink-4">None</li>}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </TabsContent>
            <TabsContent value="logs">
              <div className="h-[420px] overflow-hidden rounded-lg border border-border">
                <LogPanel logs={selected.logs} filename={`${selected.id}-logs.txt`} />
              </div>
            </TabsContent>
          </Tabs>
        </Card>
      )}
    </>
  );
}
