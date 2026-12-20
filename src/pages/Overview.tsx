import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { ArrowRight, BadgeCheck, CircleDollarSign, FlaskConical, FolderGit2, GitPullRequest, Gauge, Play, ReceiptText, Activity as ActivityIcon } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { StatTile } from "@/components/common/StatTile";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { ChartCard, ChartTooltip, Legend, SERIES, axisProps, gridProps, shortDate } from "@/components/charts/ChartKit";
import { Pipeline } from "@/components/common/Pipeline";
import { SourceBadge } from "@/components/common/SourceBadge";
import { EmptyState } from "@/components/common/EmptyState";
import { useData } from "@/state/selectors";
import { useAppState } from "@/state/store";
import { useMetrics } from "@/features/analytics/useMetrics";
import { ActivityFeed } from "@/features/activity/ActivityFeed";
import { useNewAnalysis } from "@/features/analysis/NewAnalysisDialog";
import { fixVerdict } from "@/lib/verification";
import { formatInr, formatNumber, formatPercent, formatUsd } from "@/lib/format";
import { DEMO_TEST_ID } from "@/data/demo";
import { SegmentedList, SegmentedTrigger, Tabs } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

function DemoHero() {
  const { fixes, prs, testById } = useData({ scoped: false });
  const open = useNewAnalysis();
  const demoFix = fixes.find((f) => f.testId === DEMO_TEST_ID && f.source === "demo");
  const pr = demoFix?.prId ? prs.find((p) => p.id === demoFix.prId) : undefined;
  const test = testById[DEMO_TEST_ID];
  if (!demoFix || !test) return null;
  return (
    <Card className="mb-6 overflow-hidden">
      <div className="grid lg:grid-cols-[1fr_340px]">
        <div className="p-5">
          <div className="mb-3 flex items-center gap-2">
            <SourceBadge source="demo" />
            <span className="text-xs text-ink-3">Flagship scenario · flaky-demo-app</span>
          </div>
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">From 7% flaky to verified fix, with proof.</h2>
          <p className="mt-1 max-w-2xl text-[13px] text-ink-3">
            <span className="font-mono text-ink-2">{test.suite}</span> failed 7 of 100 runs. Diagnosis traced it to shared-state contamination in a module-level price cache.
            The first patch passed tests but failed the SonarQube Quality Gate; the finding went back to the Fixer, and attempt 2 passed 100/100 runs with the gate green.
          </p>
          <Pipeline
            className="mt-4"
            compact
            states={{ scout: "done", diagnosis: "done", fixer: "done", gatekeeper: "done", sonarqube: "done", pull_request: "done", receipt: "done" }}
          />
          <div className="mt-1 flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => open(DEMO_TEST_ID)}>
              <Play className="fill-current" /> Replay scenario live
            </Button>
            <Button asChild>
              <Link to={`/receipts/${demoFix.id}`}><ReceiptText /> View proof receipt</Link>
            </Button>
            <Button asChild variant="ghost">
              <Link to={`/fixes/${demoFix.id}`}>Inspect fix <ArrowRight /></Link>
            </Button>
          </div>
        </div>
        <div className="border-t border-border bg-canvas p-5 lg:border-l lg:border-t-0">
          <div className="text-[11px] font-medium uppercase tracking-wide text-ink-4">Evidence</div>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-border bg-surface p-3">
              <div className="text-[11px] text-ink-3">Before</div>
              <div className="mt-1 text-[22px] font-semibold text-bad-ink tabular">{formatPercent(demoFix.before.failures / demoFix.before.executions)}</div>
              <div className="text-[11px] text-ink-4 tabular">{demoFix.before.failures}/{demoFix.before.executions} failed</div>
            </div>
            <div className="rounded-lg border border-border bg-surface p-3">
              <div className="text-[11px] text-ink-3">After</div>
              <div className="mt-1 text-[22px] font-semibold text-ok-ink tabular">{formatPercent(demoFix.after!.failures / demoFix.after!.executions)}</div>
              <div className="text-[11px] text-ink-4 tabular">{demoFix.after!.failures}/{demoFix.after!.executions} failed</div>
            </div>
          </div>
          <dl className="mt-3 space-y-1.5 text-xs">
            {[
              ["Root cause", "Shared state"],
              ["Repair attempts", `${demoFix.attempts.length} (Quality Gate feedback)`],
              ["Quality Gate", "Passed"],
              ["Pull request", pr ? `#${pr.number} · demo record` : "—"],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-2">
                <dt className="text-ink-3">{k}</dt>
                <dd className="font-medium text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </Card>
  );
}

export default function Overview() {
  const navigate = useNavigate();
  const open = useNewAnalysis();
  const { repos, tests, fixes, prs, executions, activity, repoById, demoMode } = useData();
  const rate = useAppState((s) => s.settings.usdToInr);
  const qgRequired = useAppState((s) => s.settings.qualityGateRequired);
  const [days, setDays] = useState("30");
  const metrics = useMetrics(repos.map((r) => r.id), Number(days));

  const kpi = useMemo(() => {
    const verified = fixes.filter((f) => fixVerdict(f, { qualityGateRequired: qgRequired }) === "verified").length;
    const open = tests.filter((t) => t.status !== "verified");
    const avgRate = open.length ? open.reduce((s, t) => s + t.failures / t.executions, 0) / open.length : 0;
    const cost = executions.reduce((sum, e) => sum + e.costUsd, 0);
    return { verified, open: open.length, avgRate, cost };
  }, [fixes, tests, executions, qgRequired]);

  const healthRows = repos
    .filter((r) => r.healthScore != null)
    .map((r) => ({ name: r.name, health: r.healthScore ?? 0, flaky: r.flakyCount }))
    .sort((a, b) => a.health - b.health);

  return (
    <>
      <PageHeader
        title="Overview"
        description="Flaky test detection, autonomous repair and verification across your repositories."
        eyebrow={demoMode ? <SourceBadge source="demo" /> : null}
        actions={
          <>
            <Button onClick={() => navigate("/repositories")}><FolderGit2 /> Repositories</Button>
            <Button variant="accent" size="lg" onClick={() => open()}>
              <Play className="fill-current" /> Start New Analysis
            </Button>
          </>
        }
      />

      {demoMode && <DemoHero />}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatTile label="Connected repositories" value={repos.length} icon={FolderGit2} sub={`${repos.filter((r) => r.source === "github-public").length} live · ${repos.filter((r) => r.source === "demo").length} demo`} onClick={() => navigate("/repositories")} />
        <StatTile label="Flaky tests detected" value={tests.length} icon={FlaskConical} sub={`${kpi.open} unresolved`} onClick={() => navigate("/tests")} />
        <StatTile label="Fixes verified" value={kpi.verified} icon={BadgeCheck} sub={`of ${fixes.length} repair runs`} onClick={() => navigate("/fixes")} />
        <StatTile label="Pull requests created" value={prs.length} icon={GitPullRequest} sub={`${prs.filter((p) => p.status === "merged").length} merged`} onClick={() => navigate("/pull-requests")} />
        <StatTile label="Avg. flake rate" value={formatPercent(kpi.avgRate)} icon={Gauge} sub="unresolved tests" onClick={() => navigate("/analytics")} />
        <StatTile label="AI execution cost" value={formatUsd(kpi.cost)} icon={CircleDollarSign} sub={formatInr(kpi.cost, rate)} onClick={() => navigate("/analytics")} />
      </div>

      <div className="mt-6 flex items-center justify-between">
        <h2 className="text-[13px] font-semibold text-ink">Trends</h2>
        <Tabs value={days} onValueChange={setDays}>
          <SegmentedList>
            <SegmentedTrigger value="14">14d</SegmentedTrigger>
            <SegmentedTrigger value="30">30d</SegmentedTrigger>
            <SegmentedTrigger value="90">90d</SegmentedTrigger>
          </SegmentedList>
        </Tabs>
      </div>

      {!metrics.hasData ? (
        <Card className="mt-3">
          <EmptyState icon={ActivityIcon} title="No telemetry yet" description="Trends appear once the backend has recorded scans for a connected repository. Turn on Demo Mode to see sample telemetry." />
        </Card>
      ) : (
        <div className="mt-3 grid gap-4 lg:grid-cols-3">
          <ChartCard className="lg:col-span-2" title="Flaky test rate over time" description="Share of CI test executions that failed intermittently" footer={<span>DEMO DATA · daily, {repos.length === 1 ? repos[0].name : "all repositories"}</span>}>
            <div className="h-[220px]">
              <ResponsiveContainer>
                <LineChart data={metrics.daily} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="date" {...axisProps} tickFormatter={shortDate} minTickGap={32} />
                  <YAxis {...axisProps} tickFormatter={(v) => `${(v * 100).toFixed(1)}%`} width={52} />
                  <RTooltip content={<ChartTooltip formatter={(v) => formatPercent(v, 2)} />} cursor={{ stroke: "#d4d4d8" }} />
                  <Line type="monotone" dataKey="flakeRate" name="Flake rate" stroke={SERIES.s1} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "#fff" }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>

          <ChartCard title="Repository health" description="Health score (0–100), lowest first" footer="Score falls with unresolved flaky tests and their failure rates">
            <div className="space-y-3 pt-1">
              {healthRows.map((r) => (
                <button key={r.name} onClick={() => navigate(`/repositories/${repos.find((x) => x.name === r.name)?.id}`)} className="block w-full text-left">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="font-mono text-ink-2">{r.name}</span>
                    <span className="font-medium text-ink tabular">{r.health}</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-subtle">
                    <div className={cn("h-full rounded-full", r.health >= 80 ? "bg-ok" : r.health >= 60 ? "bg-warn" : "bg-bad")} style={{ width: `${r.health}%` }} />
                  </div>
                  <div className="mt-0.5 text-[11px] text-ink-4">{r.flaky} open flaky test{r.flaky === 1 ? "" : "s"}</div>
                </button>
              ))}
              {!healthRows.length && <p className="text-xs text-ink-3">No scanned repositories.</p>}
            </div>
          </ChartCard>

          <ChartCard title="Fix outcomes" description="Verified fixes vs. rejected repair attempts, weekly" legend={<Legend items={[{ label: "Verified", color: SERIES.s3 }, { label: "Rejected attempts", color: SERIES.s2 }]} />}>
            <div className="h-[190px]">
              <ResponsiveContainer>
                <BarChart data={metrics.weekly} margin={{ top: 8, right: 4, left: -24, bottom: 0 }} barGap={2}>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="date" {...axisProps} tickFormatter={shortDate} minTickGap={20} />
                  <YAxis {...axisProps} allowDecimals={false} />
                  <RTooltip content={<ChartTooltip labelFormatter={(l) => `Week of ${shortDate(l)}`} />} cursor={{ fill: "#f4f4f5" }} />
                  <Bar dataKey="fixesVerified" name="Verified" stackId="a" fill={SERIES.s3} stroke="#fff" strokeWidth={1} />
                  <Bar dataKey="fixesRejected" name="Rejected attempts" stackId="a" fill={SERIES.s2} radius={[4, 4, 0, 0]} stroke="#fff" strokeWidth={1} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>

          <ChartCard title="Agent activity" description="Agent executions per week" legend={<Legend items={[{ label: "Scout", color: SERIES.s1 }, { label: "Diagnosis", color: SERIES.s2 }, { label: "Fixer", color: SERIES.s3 }, { label: "Gatekeeper", color: SERIES.s4 }, { label: "SonarQube", color: SERIES.s5 }]} />}>
            <div className="h-[190px]">
              <ResponsiveContainer>
                <BarChart data={metrics.weekly} margin={{ top: 8, right: 4, left: -24, bottom: 0 }}>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="date" {...axisProps} tickFormatter={shortDate} minTickGap={20} />
                  <YAxis {...axisProps} allowDecimals={false} />
                  <RTooltip content={<ChartTooltip labelFormatter={(l) => `Week of ${shortDate(l)}`} />} cursor={{ fill: "#f4f4f5" }} />
                  {(["scout", "diagnosis", "fixer", "gatekeeper", "sonarqube"] as const).map((k, i, arr) => (
                    <Bar key={k} dataKey={k} name={k === "sonarqube" ? "SonarQube" : k[0].toUpperCase() + k.slice(1)} stackId="a" fill={SERIES[`s${i + 1}` as "s1"]} stroke="#fff" strokeWidth={1} radius={i === arr.length - 1 ? [4, 4, 0, 0] : 0} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>

          <ChartCard title="AI cost over time" description={`Model spend per day · total ${formatUsd(metrics.daily.reduce((s, d) => s + d.costUsd, 0))} (${formatInr(metrics.daily.reduce((s, d) => s + d.costUsd, 0), rate)})`}>
            <div className="h-[190px]">
              <ResponsiveContainer>
                <AreaChart data={metrics.daily} margin={{ top: 8, right: 4, left: -16, bottom: 0 }}>
                  <defs>
                    <linearGradient id="costFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#6a4ce2" stopOpacity={0.18} />
                      <stop offset="100%" stopColor="#6a4ce2" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="date" {...axisProps} tickFormatter={shortDate} minTickGap={32} />
                  <YAxis {...axisProps} tickFormatter={(v) => `$${v.toFixed(2)}`} width={48} />
                  <RTooltip content={<ChartTooltip formatter={(v) => `${formatUsd(v, 3)} · ${formatInr(v, rate)}`} />} cursor={{ stroke: "#d4d4d8" }} />
                  <Area type="monotone" dataKey="costUsd" name="Cost" stroke={SERIES.s7} strokeWidth={2} fill="url(#costFill)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        </div>
      )}

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Recent activity</CardTitle>
              <CardDescription>What the agents did, newest first</CardDescription>
            </div>
            <Button size="sm" variant="ghost" onClick={() => navigate("/executions")}>All executions <ArrowRight /></Button>
          </CardHeader>
          <CardContent>
            {activity.length ? (
              <ActivityFeed events={activity} repoName={(id) => (id ? repoById[id]?.name : undefined)} limit={9} />
            ) : (
              <EmptyState icon={ActivityIcon} title="No activity yet" description="Start an analysis to see agents at work." action={<Button onClick={() => open()}><Play /> Start New Analysis</Button>} />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Most unstable tests</CardTitle>
              <CardDescription>Unresolved, by flake rate</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-1">
            {tests
              .filter((t) => t.status !== "verified" && t.status !== "quarantined")
              .sort((a, b) => b.failures / b.executions - a.failures / a.executions)
              .slice(0, 6)
              .map((t) => (
                <Link key={t.id} to={`/tests/${t.id}`} className="flex items-center justify-between gap-3 rounded-md px-2 py-2 hover:bg-canvas">
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-[12px] text-ink">{t.suite}</span>
                    <span className="block text-[11px] text-ink-4">{repoById[t.repoId]?.name}</span>
                  </span>
                  <span className="shrink-0 text-[13px] font-medium text-bad-ink tabular">{formatPercent(t.failures / t.executions)}</span>
                </Link>
              ))}
            {tests.length === 0 && <p className="px-2 py-6 text-center text-xs text-ink-3">No flaky tests detected.</p>}
            <div className="pt-2">
              <Button size="sm" className="w-full" onClick={() => navigate("/tests")}>Open Test Intelligence <ArrowRight /></Button>
            </div>
            <p className="px-2 pt-1 text-[11px] text-ink-4">{formatNumber(tests.reduce((s, t) => s + t.executions, 0))} executions analyzed</p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
