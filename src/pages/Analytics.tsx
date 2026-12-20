import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { BarChart3, CalendarRange, FolderGit2 } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/common/EmptyState";
import { SourceBadge } from "@/components/common/SourceBadge";
import { StatTile } from "@/components/common/StatTile";
import { ChartCard, ChartTooltip, DataTableToggle, Legend, SERIES, axisProps, gridProps, shortDate } from "@/components/charts/ChartKit";
import { useData } from "@/state/selectors";
import { useAppState } from "@/state/store";
import { useMetrics } from "@/features/analytics/useMetrics";
import { ROOT_CAUSES, ROOT_CAUSE_ORDER, AGENTS } from "@/lib/domain";
import { formatInr, formatNumber, formatPercent, formatUsd } from "@/lib/format";
import type { AgentId } from "@/types";

const RANGES = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "180", label: "Last 180 days" },
];

export default function Analytics() {
  const { allRepos, tests: allTests, demoMode } = useData({ scoped: false });
  const rate = useAppState((s) => s.settings.usdToInr);
  const [repo, setRepo] = useState<string>("all");
  const [range, setRange] = useState("90");
  const [showTable, setShowTable] = useState(false);
  const repoIds = repo === "all" ? allRepos.map((r) => r.id) : [repo];
  const m = useMetrics(repoIds, Number(range));
  const weeklyOrDaily = Number(range) > 30 ? m.weekly : m.daily;
  const bucket = Number(range) > 30 ? "weekly" : "daily";
  const tests = allTests.filter((t) => repoIds.includes(t.repoId));

  const totals = useMemo(() => {
    const s = (k: "runs" | "flakyFailures" | "fixesVerified" | "fixesRejected" | "costUsd") => m.daily.reduce((a, d) => a + d[k], 0);
    const mttr = m.daily.map((d) => d.mttrHours).filter((x): x is number => x != null);
    const verified = s("fixesVerified");
    const rejected = s("fixesRejected");
    return {
      runs: s("runs"),
      rate: s("runs") ? s("flakyFailures") / s("runs") : 0,
      successRate: verified + rejected ? verified / (verified + rejected) : 0,
      mttr: mttr.length ? mttr.reduce((a, b) => a + b, 0) / mttr.length : null,
      cost: s("costUsd"),
      verified,
    };
  }, [m.daily]);

  const rootCauseData = ROOT_CAUSE_ORDER.map((rc) => ({ name: ROOT_CAUSES[rc].label, count: tests.filter((t) => t.rootCause === rc).length })).filter((d) => d.count > 0).sort((a, b) => b.count - a.count);

  const repoReliability = allRepos
    .filter((r) => repoIds.includes(r.id))
    .map((r) => {
      const rows = m.rows.filter((x) => x.repoId === r.id);
      const runs = rows.reduce((a, x) => a + x.runs, 0);
      const fails = rows.reduce((a, x) => a + x.flakyFailures, 0);
      return { name: r.name, reliability: runs ? 1 - fails / runs : null, runs };
    })
    .filter((x) => x.reliability != null)
    .sort((a, b) => (a.reliability ?? 0) - (b.reliability ?? 0));

  const agentPerf = AGENTS.map((a) => {
    const runs = m.rows.reduce((s, r) => s + r.agentRuns[a.id as AgentId], 0);
    const ok = m.rows.reduce((s, r) => s + r.agentSuccess[a.id as AgentId], 0);
    return { ...a, runs, ok, rate: runs ? ok / runs : 0 };
  });

  const withSuccess = weeklyOrDaily.map((d) => ({ ...d, successRate: d.fixesVerified + d.fixesRejected ? d.fixesVerified / (d.fixesVerified + d.fixesRejected) : null }));

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Reliability trends, repair effectiveness, cost and quality across your repositories."
        eyebrow={demoMode ? <SourceBadge source="demo" /> : null}
        actions={
          <>
            <Select ariaLabel="Repository" value={repo} onValueChange={setRepo} className="w-[200px]" prefix={<FolderGit2 className="size-3.5 text-ink-3" />} options={[{ value: "all", label: "All repositories" }, ...allRepos.map((r) => ({ value: r.id, label: r.name }))]} />
            <Select ariaLabel="Date range" value={range} onValueChange={setRange} className="w-[160px]" prefix={<CalendarRange className="size-3.5 text-ink-3" />} options={RANGES} />
          </>
        }
      />

      {!m.hasData ? (
        <Card>
          <EmptyState icon={BarChart3} title="No analytics for this selection" description={demoMode ? "The selected repository has no recorded telemetry yet. Analytics fill in after the backend has run scans." : "Demo Mode is off and no live telemetry has been recorded yet."} />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <StatTile label="Test executions" value={formatNumber(totals.runs)} />
            <StatTile label="Flake rate" value={formatPercent(totals.rate, 2)} />
            <StatTile label="Fix success rate" value={formatPercent(totals.successRate, 0)} />
            <StatTile label="Mean time to resolution" value={totals.mttr ? `${totals.mttr.toFixed(1)}h` : "—"} />
            <StatTile label="Verified fixes" value={totals.verified} />
            <StatTile label="AI cost" value={formatUsd(totals.cost)} sub={formatInr(totals.cost, rate)} />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <ChartCard
              className="lg:col-span-2"
              title="Flaky test trend"
              description={`Intermittent failures as a share of executions, ${bucket}`}
              actions={<DataTableToggle show={showTable} onToggle={() => setShowTable((s) => !s)} />}
              footer="DEMO DATA"
            >
              {showTable ? (
                <div className="max-h-[260px] overflow-y-auto scroll-thin">
                  <Table>
                    <THead><TR><TH>{bucket === "weekly" ? "Week of" : "Date"}</TH><TH className="text-right">Executions</TH><TH className="text-right">Flaky failures</TH><TH className="text-right">Flake rate</TH></TR></THead>
                    <TBody>
                      {weeklyOrDaily.map((d) => (
                        <TR key={d.date}><TD>{shortDate(d.date)}</TD><TD className="text-right tabular">{formatNumber(d.runs)}</TD><TD className="text-right tabular">{d.flakyFailures}</TD><TD className="text-right tabular">{formatPercent(d.flakeRate, 2)}</TD></TR>
                      ))}
                    </TBody>
                  </Table>
                </div>
              ) : (
                <div className="h-[260px]">
                  <ResponsiveContainer>
                    <LineChart data={weeklyOrDaily} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                      <CartesianGrid {...gridProps} />
                      <XAxis dataKey="date" {...axisProps} tickFormatter={shortDate} minTickGap={28} />
                      <YAxis {...axisProps} tickFormatter={(v) => `${(v * 100).toFixed(1)}%`} width={52} />
                      <RTooltip content={<ChartTooltip formatter={(v) => formatPercent(v, 2)} />} cursor={{ stroke: "#d4d4d8" }} />
                      <Line type="monotone" dataKey="flakeRate" name="Flake rate" stroke={SERIES.s1} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "#fff" }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ChartCard>

            <ChartCard title="Fix success rate" description={`Verified ÷ all completed repairs, ${bucket}`}>
              <div className="h-[200px]">
                <ResponsiveContainer>
                  <LineChart data={withSuccess} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid {...gridProps} />
                    <XAxis dataKey="date" {...axisProps} tickFormatter={shortDate} minTickGap={28} />
                    <YAxis {...axisProps} domain={[0, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} />
                    <RTooltip content={<ChartTooltip formatter={(v) => formatPercent(v, 0)} />} />
                    <Line type="monotone" dataKey="successRate" name="Success rate" stroke={SERIES.s3} strokeWidth={2} dot={{ r: 2.5 }} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>

            <ChartCard title="Mean time to resolution" description={`Hours from detection to verified fix, ${bucket}`}>
              <div className="h-[200px]">
                <ResponsiveContainer>
                  <LineChart data={weeklyOrDaily} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid {...gridProps} />
                    <XAxis dataKey="date" {...axisProps} tickFormatter={shortDate} minTickGap={28} />
                    <YAxis {...axisProps} tickFormatter={(v) => `${v}h`} />
                    <RTooltip content={<ChartTooltip formatter={(v) => `${v.toFixed(1)} h`} />} />
                    <Line type="monotone" dataKey="mttrHours" name="MTTR" stroke={SERIES.s7} strokeWidth={2} dot={{ r: 2.5 }} connectNulls />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>

            <ChartCard title="Root cause distribution" description={`${tests.length} flaky tests by diagnosed cause`}>
              <div className="space-y-2.5 pt-1">
                {rootCauseData.map((d) => (
                  <div key={d.name} className="grid grid-cols-[150px_1fr_28px] items-center gap-3 text-xs">
                    <span className="truncate text-ink-2">{d.name}</span>
                    <div className="h-2.5 overflow-hidden rounded-r bg-subtle">
                      <div className="h-full rounded-r" style={{ width: `${(d.count / Math.max(...rootCauseData.map((x) => x.count))) * 100}%`, background: SERIES.s1 }} />
                    </div>
                    <span className="text-right font-medium text-ink tabular">{d.count}</span>
                  </div>
                ))}
                {!rootCauseData.length && <p className="text-xs text-ink-3">No tests.</p>}
              </div>
            </ChartCard>

            <ChartCard title="Repository reliability" description="Share of executions without an intermittent failure">
              <div className="space-y-2.5 pt-1">
                {repoReliability.map((r) => (
                  <div key={r.name} className="grid grid-cols-[150px_1fr_56px] items-center gap-3 text-xs">
                    <span className="truncate font-mono text-ink-2">{r.name}</span>
                    <div className="h-2.5 overflow-hidden rounded-r bg-subtle">
                      <div className="h-full rounded-r" style={{ width: `${Math.max(2, Math.min(100, ((r.reliability! - 0.9) / 0.1) * 100))}%`, background: SERIES.s3 }} />
                    </div>
                    <span className="text-right font-medium text-ink tabular">{formatPercent(r.reliability!, 2)}</span>
                  </div>
                ))}
                <p className="text-[11px] text-ink-4">Bar scale starts at 90% to show differences.</p>
              </div>
            </ChartCard>

            <ChartCard title="AI execution cost" description={`Model spend, ${bucket}`}>
              <div className="h-[200px]">
                <ResponsiveContainer>
                  <BarChart data={weeklyOrDaily} margin={{ top: 8, right: 4, left: -12, bottom: 0 }}>
                    <CartesianGrid {...gridProps} />
                    <XAxis dataKey="date" {...axisProps} tickFormatter={shortDate} minTickGap={24} />
                    <YAxis {...axisProps} tickFormatter={(v) => `$${v.toFixed(2)}`} width={48} />
                    <RTooltip content={<ChartTooltip formatter={(v) => `${formatUsd(v, 3)} · ${formatInr(v, rate)}`} />} cursor={{ fill: "#f4f4f5" }} />
                    <Bar dataKey="costUsd" name="Cost" fill={SERIES.s7} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>

            <ChartCard title="SonarQube quality trend" description={`Quality Gate outcomes on fix branches, ${bucket}`} legend={<Legend items={[{ label: "Passed", color: SERIES.s3 }, { label: "Failed → fed back to Fixer", color: SERIES.s2 }]} />}>
              <div className="h-[200px]">
                <ResponsiveContainer>
                  <BarChart data={weeklyOrDaily} margin={{ top: 8, right: 4, left: -24, bottom: 0 }}>
                    <CartesianGrid {...gridProps} />
                    <XAxis dataKey="date" {...axisProps} tickFormatter={shortDate} minTickGap={24} />
                    <YAxis {...axisProps} allowDecimals={false} />
                    <RTooltip content={<ChartTooltip />} cursor={{ fill: "#f4f4f5" }} />
                    <Bar dataKey="qualityGatePassed" name="Passed" stackId="q" fill={SERIES.s3} stroke="#fff" strokeWidth={1} />
                    <Bar dataKey="qualityGateFailed" name="Failed" stackId="q" fill={SERIES.s2} radius={[4, 4, 0, 0]} stroke="#fff" strokeWidth={1} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>

            <Card className="lg:col-span-2">
              <div className="border-b border-border px-4 py-3">
                <div className="text-[13px] font-semibold">Agent performance</div>
                <div className="text-xs text-ink-3">Executions and success rate per agent in the selected range</div>
              </div>
              <Table>
                <THead><TR><TH>Agent</TH><TH>Role</TH><TH className="text-right">Executions</TH><TH className="text-right">Successful</TH><TH>Success rate</TH></TR></THead>
                <TBody>
                  {agentPerf.map((a) => (
                    <TR key={a.id}>
                      <TD className="font-medium text-ink">{a.name}</TD>
                      <TD className="text-xs">{a.role}</TD>
                      <TD className="text-right tabular">{formatNumber(a.runs)}</TD>
                      <TD className="text-right tabular">{formatNumber(a.ok)}</TD>
                      <TD>
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-32 overflow-hidden rounded-full bg-subtle"><div className="h-full rounded-full bg-ok" style={{ width: `${a.rate * 100}%` }} /></div>
                          <span className="text-xs tabular">{formatPercent(a.rate, 0)}</span>
                        </div>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
