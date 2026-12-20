import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { ArrowLeft, ArrowRight, Boxes, CircleDashed, FileCode2, GitCommitVertical, Globe, Link2, ListOrdered, Play, Puzzle, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import type { TestDependency, TestRun } from "@/types";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SourceBadge } from "@/components/common/SourceBadge";
import { RootCauseTag } from "@/components/common/RootCauseTag";
import { SeverityBadge, TestStatusBadge, VerdictBadge } from "@/components/common/StatusBadges";
import { CopyButton } from "@/components/common/CopyButton";
import { ChartCard, ChartTooltip, Legend, SERIES, axisProps, gridProps, shortDate } from "@/components/charts/ChartKit";
import { useData } from "@/state/selectors";
import { actions } from "@/state/store";
import { useNewAnalysis } from "@/features/analysis/NewAnalysisDialog";
import { ROOT_CAUSES } from "@/lib/domain";
import { fixVerdict } from "@/lib/verification";
import { formatDate, formatDateTime, formatDuration, formatNumber, formatPercent, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import NotFound from "./NotFound";

const REL_META: Record<TestDependency["relation"], { label: string; icon: typeof Boxes }> = {
  shares_state: { label: "Shares state", icon: Boxes },
  runs_before: { label: "Runs before", icon: ListOrdered },
  imports: { label: "Imports", icon: Link2 },
  network: { label: "Network", icon: Globe },
  fixture: { label: "Fixture", icon: Puzzle },
};

function ExecutionTimeline({ runs }: { runs: TestRun[] }) {
  const [hover, setHover] = useState<TestRun | null>(null);
  const max = Math.max(...runs.map((r) => r.durationMs));
  const shown = hover ?? runs.findLast((r) => r.outcome === "fail") ?? runs[runs.length - 1];
  return (
    <div>
      <div className="flex h-[96px] items-end gap-[3px]" onMouseLeave={() => setHover(null)} role="img" aria-label={`Last ${runs.length} executions, ${runs.filter((r) => r.outcome === "fail").length} failed`}>
        {runs.map((r) => (
          <button
            key={r.index}
            onMouseEnter={() => setHover(r)}
            onFocus={() => setHover(r)}
            aria-label={`Run ${r.index}: ${r.outcome}`}
            className={cn("min-w-0 flex-1 rounded-t-[3px] transition-opacity", r.outcome === "fail" ? "bg-bad" : "bg-ok/55", shown?.index === r.index ? "opacity-100 ring-2 ring-ink/15" : hover ? "opacity-50" : "opacity-100")}
            style={{ height: `${Math.max(8, (r.durationMs / max) * 100)}%` }}
          />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-ink-4"><span>{timeAgo(runs[0].at)}</span><span>bar height = duration</span><span>latest</span></div>
      {shown && (
        <div className={cn("mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-md border px-3 py-2.5 text-xs sm:grid-cols-5", shown.outcome === "fail" ? "border-bad/20 bg-bad-soft/50" : "border-border bg-canvas")}>
          <div><span className="text-ink-4">Run</span><div className="font-medium tabular">#{shown.index} · <span className={shown.outcome === "fail" ? "text-bad-ink" : "text-ok-ink"}>{shown.outcome === "fail" ? "Failed" : "Passed"}</span></div></div>
          <div><span className="text-ink-4">When</span><div className="font-medium">{formatDateTime(shown.at)}</div></div>
          <div><span className="text-ink-4">Duration</span><div className="font-medium tabular">{formatDuration(shown.durationMs)}</div></div>
          <div><span className="text-ink-4">Worker · order</span><div className="font-mono font-medium">{shown.worker} · #{shown.orderPosition}</div></div>
          <div className="min-w-0"><span className="text-ink-4">Preceded by</span><div className="truncate font-mono font-medium" title={shown.precededBy}>{shown.precededBy ?? "—"}</div></div>
          {shown.error && <div className="col-span-full truncate font-mono text-bad-ink">{shown.error}</div>}
        </div>
      )}
    </div>
  );
}

export default function TestDetail() {
  const { testId = "" } = useParams();
  const navigate = useNavigate();
  const { tests, repoById, fixes, executions } = useData({ scoped: false });
  const open = useNewAnalysis();
  const test = tests.find((t) => t.id === testId);

  const correlation = useMemo(() => {
    if (!test) return [];
    const map = new Map<string, { fail: number; pass: number }>();
    test.recentRuns.forEach((r) => {
      const k = r.precededBy ?? "—";
      const v = map.get(k) ?? { fail: 0, pass: 0 };
      if (r.outcome === "fail") v.fail++;
      else v.pass++;
      map.set(k, v);
    });
    return [...map.entries()].map(([name, v]) => ({ name, ...v, rate: v.fail / (v.fail + v.pass) })).sort((a, b) => b.rate - a.rate || b.fail - a.fail).slice(0, 5);
  }, [test]);

  if (!test) return <NotFound what="Test" />;
  const repo = repoById[test.repoId];
  const testFixes = fixes.filter((f) => f.testId === test.id);
  const activeRun = executions.find((e) => e.testId === test.id && (e.status === "running" || e.status === "paused"));
  const rate = test.failures / test.executions;
  const recentFails = test.recentRuns.filter((r) => r.outcome === "fail").length;

  return (
    <>
      <Link to="/tests" className="mb-3 inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink"><ArrowLeft className="size-3" /> Test Intelligence</Link>
      <PageHeader
        eyebrow={
          <>
            <Link to={`/repositories/${repo?.id}`} className="font-mono hover:text-ink">{repo?.fullName}</Link>
            <span>·</span>
            <span className="font-mono">{test.file}</span>
            <SourceBadge source={test.source} />
          </>
        }
        title={<span className="font-mono text-[19px]">{test.suite}</span>}
        description={<span className="flex flex-wrap items-center gap-3"><TestStatusBadge status={test.status} /><SeverityBadge severity={test.severity} /><RootCauseTag cause={test.rootCause} /></span>}
        actions={
          <>
            <CopyButton value={test.name} label="Copy test ID" variant="secondary" />
            <Button
              onClick={() => {
                const q = test.status === "quarantined";
                actions.setTestQuarantined(test.id, !q);
                toast.success(q ? "Test restored to the active suite" : "Test quarantined", { description: q ? undefined : "It will be excluded from blocking CI checks until resolved." });
              }}
              disabled={test.status === "verified" || !!activeRun}
            >
              <CircleDashed /> {test.status === "quarantined" ? "Unquarantine" : "Quarantine"}
            </Button>
            {activeRun ? (
              <Button variant="accent" onClick={() => navigate(`/agents?run=${activeRun.id}`)}>View live run <ArrowRight /></Button>
            ) : (
              <Button variant="primary" onClick={() => open(test.id)}><Play className="fill-current" /> {test.status === "verified" ? "Re-run analysis" : "Diagnose & fix"}</Button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          ["Failure rate", <span key="r" className="text-bad-ink">{formatPercent(rate)}</span>],
          ["Executions", formatNumber(test.executions)],
          ["Failures", formatNumber(test.failures)],
          ["Diagnosis confidence", formatPercent(test.confidence, 0)],
          ["First detected", formatDate(test.firstDetectedAt, { month: "short", day: "numeric" })],
        ].map(([k, v]) => (
          <Card key={String(k)} className="px-4 py-3">
            <div className="text-xs text-ink-3">{k}</div>
            <div className="mt-1 text-[20px] font-semibold tabular">{v}</div>
          </Card>
        ))}
      </div>

      <Card className="mt-4">
        <CardHeader>
          <div>
            <CardTitle>Failure signature</CardTitle>
            <CardDescription>Clustered from all failing executions</CardDescription>
          </div>
          <CopyButton value={test.errorSignature} aria-label="Copy error signature" />
        </CardHeader>
        <CardContent>
          <pre className="overflow-x-auto rounded-md bg-ink px-3.5 py-3 font-mono text-[12px] text-red-200 scroll-thin">{test.errorSignature}</pre>
        </CardContent>
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <ChartCard title="Failure history" description="Daily CI executions and intermittent failures, last 30 days" legend={<Legend items={[{ label: "Passed", color: "#a7d7b5" }, { label: "Failed", color: SERIES.bad }]} />}>
          <div className="h-[200px]">
            <ResponsiveContainer>
              <BarChart data={test.history.map((h) => ({ ...h, passed: h.runs - h.failures }))} margin={{ top: 8, right: 4, left: -24, bottom: 0 }}>
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="date" {...axisProps} tickFormatter={shortDate} minTickGap={28} />
                <YAxis {...axisProps} allowDecimals={false} />
                <RTooltip content={<ChartTooltip />} cursor={{ fill: "#f4f4f5" }} />
                <Bar dataKey="passed" name="Passed" stackId="a" fill="#a7d7b5" stroke="#fff" strokeWidth={1} />
                <Bar dataKey="failures" name="Failed" stackId="a" radius={[3, 3, 0, 0]} stroke="#fff" strokeWidth={1}>
                  {test.history.map((h) => <Cell key={h.date} fill={SERIES.bad} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>
        <ChartCard title="Execution timeline" description={`Last ${test.recentRuns.length} executions · ${recentFails} failed · hover a run for details`}>
          <ExecutionTimeline runs={test.recentRuns} />
        </ChartCard>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Root cause evidence</CardTitle>
              <CardDescription>
                Diagnosis: <b className="font-medium text-ink">{ROOT_CAUSES[test.rootCause].label}</b> — {ROOT_CAUSES[test.rootCause].description}
              </CardDescription>
            </div>
            <Badge tone="accent">{formatPercent(test.confidence, 0)} confidence</Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            {test.evidence.map((ev, i) => (
              <div key={i} className="rounded-lg border border-border p-3">
                <div className="flex items-center gap-2">
                  <Badge tone="outline" className="uppercase tracking-wide text-[10px]">{ev.kind}</Badge>
                  <span className="text-[13px] font-medium text-ink">{ev.title}</span>
                </div>
                <p className="mt-1.5 text-[13px] text-ink-2">{ev.detail}</p>
                {ev.code && <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-canvas px-3 py-2 font-mono text-[11.5px] leading-5 text-ink-2 scroll-thin">{ev.code}</pre>}
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Related dependencies</CardTitle>
                <CardDescription>State, code and services this test touches</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-1.5">
              {test.dependencies.map((d) => {
                const m = REL_META[d.relation];
                return (
                  <div key={d.name} className="flex items-start gap-2.5 rounded-md border border-border px-3 py-2">
                    <m.icon className="mt-0.5 size-3.5 shrink-0 text-ink-3" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-[12px] text-ink" title={d.name}>{d.name}</div>
                      <div className="text-[11px] text-ink-3">{d.detail}</div>
                    </div>
                    <Badge tone="neutral">{m.label}</Badge>
                  </div>
                );
              })}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Order correlation</CardTitle>
                <CardDescription>Failure rate by preceding test (recent runs)</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-2">
              {correlation.map((c) => (
                <div key={c.name}>
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="truncate font-mono text-ink-2" title={c.name}>{c.name}</span>
                    <span className="shrink-0 tabular text-ink-3">{c.fail}/{c.fail + c.pass} failed</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-subtle">
                    <div className={cn("h-full rounded-full", c.rate > 0.5 ? "bg-bad" : c.rate > 0 ? "bg-warn" : "bg-ok/60")} style={{ width: `${Math.max(3, c.rate * 100)}%` }} />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>

      <Card className="mt-4">
        <CardHeader>
          <div>
            <CardTitle>Repair history</CardTitle>
            <CardDescription>Automated fix attempts for this test</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          {testFixes.length === 0 ? (
            <div className="flex items-center justify-between gap-3 rounded-md border border-dashed border-border px-4 py-4 text-[13px] text-ink-3">
              No repair has been attempted yet.
              <Button size="sm" variant="primary" onClick={() => open(test.id)}><Play className="fill-current" /> Diagnose & fix</Button>
            </div>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {testFixes.map((f) => (
                <li key={f.id}>
                  <Link to={`/fixes/${f.id}`} className="flex items-center gap-3 px-3.5 py-2.5 hover:bg-canvas">
                    <ShieldCheck className="size-4 text-ink-3" />
                    <span className="flex-1 text-[13px]">
                      <span className="font-mono text-ink">{f.id}</span>
                      <span className="ml-2 text-xs text-ink-3">{f.attempts.length} attempt{f.attempts.length === 1 ? "" : "s"} · {f.completedAt ? timeAgo(f.completedAt) : "in progress"}</span>
                    </span>
                    <VerdictBadge verdict={fixVerdict(f)} />
                    <SourceBadge source={f.source} compact />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex items-center gap-4 text-[11px] text-ink-4">
            <span className="inline-flex items-center gap-1"><FileCode2 className="size-3" />{test.file}</span>
            <span className="inline-flex items-center gap-1"><GitCommitVertical className="size-3" />Last detected {timeAgo(test.lastDetectedAt)}</span>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
