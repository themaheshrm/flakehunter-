import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, CheckCircle2, CircleX, GitPullRequest, History, ReceiptText, RotateCcw, ShieldAlert, Clock } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SourceBadge } from "@/components/common/SourceBadge";
import { QualityGateBadge, VerdictBadge } from "@/components/common/StatusBadges";
import { RootCauseTag } from "@/components/common/RootCauseTag";
import { RunStrip } from "@/components/common/RunStrip";
import { CodeDiff } from "@/components/common/CodeDiff";
import { SonarPanel } from "@/features/fixes/SonarPanel";
import { VerificationChecklist, outcomesFromCounts } from "@/features/fixes/VerificationSummary";
import { useData } from "@/state/selectors";
import { useAppState } from "@/state/store";
import { fixVerdict, latestAttempt } from "@/lib/verification";
import { ROOT_CAUSES } from "@/lib/domain";
import { formatDateTime, formatDuration, formatInr, formatPercent, formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";
import NotFound from "./NotFound";

function StatsCard({ title, tone, executions, failures, outcomes, note }: { title: string; tone: "bad" | "ok" | "warn"; executions: number; failures: number; outcomes: ("pass" | "fail")[]; note: string }) {
  const rate = executions ? failures / executions : 0;
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wide text-ink-3">{title}</span>
        <span className="text-[11px] text-ink-4">{note}</span>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-3">
        <div><div className="text-[11px] text-ink-4">Executions</div><div className="text-[20px] font-semibold tabular">{executions}</div></div>
        <div><div className="text-[11px] text-ink-4">Failures</div><div className={cn("text-[20px] font-semibold tabular", failures ? "text-bad-ink" : "text-ink")}>{failures}</div></div>
        <div><div className="text-[11px] text-ink-4">Flake rate</div><div className={cn("text-[20px] font-semibold tabular", tone === "ok" ? "text-ok-ink" : tone === "bad" ? "text-bad-ink" : "text-warn-ink")}>{formatPercent(rate)}</div></div>
      </div>
      <RunStrip className="mt-3" outcomes={outcomes} total={Math.max(executions, outcomes.length)} columns={50} />
    </Card>
  );
}

export default function FixDetail() {
  const { fixId = "" } = useParams();
  const navigate = useNavigate();
  const { fixes, testById, repoById, prById, executions } = useData({ scoped: false });
  const settings = useAppState((s) => s.settings);
  const fix = fixes.find((f) => f.id === fixId);
  const [attemptNo, setAttemptNo] = useState<number | null>(null);
  if (!fix) return <NotFound what="Fix" />;

  const test = testById[fix.testId];
  const repo = repoById[fix.repoId];
  const pr = fix.prId ? prById[fix.prId] : null;
  const exec = executions.find((e) => e.id === fix.executionId);
  const verdict = fixVerdict(fix, { qualityGateRequired: settings.qualityGateRequired });
  const last = latestAttempt(fix);
  const selected = fix.attempts.find((a) => a.number === attemptNo) ?? last;
  const baselineOutcomes = exec ? exec.runs.filter((r) => r.phase === "baseline").map((r) => r.outcome) : outcomesFromCounts(fix.before.executions, fix.before.failures);
  const afterOutcomes = exec ? exec.runs.filter((r) => r.phase === "validation" && r.attempt === last?.number).map((r) => r.outcome) : fix.after ? outcomesFromCounts(fix.after.executions, fix.after.failures) : [];
  const cost = fix.attempts.reduce((s, a) => s + a.costUsd, 0);

  return (
    <>
      <Link to="/fixes" className="mb-3 inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink"><ArrowLeft className="size-3" /> Fix History</Link>
      <PageHeader
        eyebrow={<><span className="font-mono">{fix.id}</span><span>·</span><Link to={`/repositories/${repo?.id}`} className="font-mono hover:text-ink">{repo?.fullName}</Link><SourceBadge source={fix.source} /></>}
        title={<span className="flex flex-wrap items-center gap-3"><span className="font-mono text-[19px]">{test?.suite}</span><VerdictBadge verdict={verdict} large /></span>}
        description={<span className="flex flex-wrap items-center gap-3"><RootCauseTag cause={fix.rootCause} /><span className="text-ink-4">·</span><span>{fix.attempts.length} of {fix.maxAttempts} attempts</span><span className="text-ink-4">·</span><span>{fix.completedAt ? formatDateTime(fix.completedAt) : "in progress"}</span></span>}
        actions={
          <>
            {exec && <Button onClick={() => navigate(`/executions?run=${exec.id}`)}><History /> Checkpoints</Button>}
            {pr && <Button onClick={() => navigate(`/pull-requests?pr=${pr.id}`)}><GitPullRequest /> PR #{pr.number}</Button>}
            {verdict === "verified" && pr && <Button variant="primary" onClick={() => navigate(`/receipts/${fix.id}`)}><ReceiptText /> Proof receipt</Button>}
          </>
        }
      />

      {verdict === "needs_review" && (
        <div className="mb-4 flex items-start gap-3 rounded-lg border border-warn/30 bg-warn-soft px-4 py-3">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" />
          <div className="text-[13px] text-warn-ink">
            <b>Automated repair stopped after {fix.attempts.length} unsuccessful attempts.</b> No pull request was opened. All patches, validation runs and logs are preserved below for an engineer to review.
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_1fr_320px]">
        <StatsCard title="Before" tone="bad" executions={fix.before.executions} failures={fix.before.failures} outcomes={baselineOutcomes} note="baseline · Scout" />
        {fix.after ? (
          <StatsCard title="After" tone={fix.after.failures === 0 ? "ok" : "warn"} executions={fix.after.executions} failures={fix.after.failures} outcomes={afterOutcomes} note={`attempt ${last?.number} · Gatekeeper`} />
        ) : (
          <Card className="grid place-items-center p-4 text-[13px] text-ink-3">Post-fix validation not run</Card>
        )}
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Verification summary</CardTitle>
              <CardDescription>Every check must pass for VERIFIED</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <VerificationChecklist fix={fix} qualityGateRequired={settings.qualityGateRequired} />
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader>
          <div>
            <CardTitle>Root cause</CardTitle>
            <CardDescription>{ROOT_CAUSES[fix.rootCause].label}</CardDescription>
          </div>
          {test && <Button size="sm" variant="ghost" asChild><Link to={`/tests/${test.id}`}>Investigation <ArrowRight /></Link></Button>}
        </CardHeader>
        <CardContent>
          <p className="text-[13px] text-ink-2">{fix.diagnosisSummary}</p>
          {test?.evidence[0]?.code && <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-canvas px-3 py-2 font-mono text-[11.5px] leading-5 text-ink-2 scroll-thin">{test.evidence[0].code}</pre>}
        </CardContent>
      </Card>

      <Card className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div>
            <div className="text-[13px] font-semibold">Repair attempts</div>
            <div className="text-xs text-ink-3">Fixer → Gatekeeper → SonarQube, with findings fed back on rejection</div>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-ink-3">
            <Clock className="size-3.5" /> {formatDuration(fix.totalDurationMs)} · {formatUsd(cost, 3)} ({formatInr(cost, settings.usdToInr)}) · {fix.model}
          </div>
        </div>
        <div className="flex gap-2 overflow-x-auto px-4 py-3 scroll-thin">
          {fix.attempts.map((a, i) => (
            <div key={a.number} className="flex items-center gap-2">
              <button
                onClick={() => setAttemptNo(a.number)}
                className={cn("min-w-[220px] rounded-lg border px-3 py-2.5 text-left transition-colors", selected?.number === a.number ? "border-ink/30 bg-canvas ring-1 ring-ink/10" : "border-border hover:bg-canvas")}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold">Attempt {a.number}</span>
                  {a.outcome === "passed" ? <Badge tone="ok"><CheckCircle2 />Passed</Badge> : <Badge tone="bad"><CircleX />{a.outcome === "quality_gate_failed" ? "Quality Gate" : a.outcome === "regression_failed" ? "Regression" : a.outcome === "tests_failed" ? "Still flaky" : "Pending"}</Badge>}
                </div>
                <div className="mt-1.5 grid grid-cols-3 gap-1 text-[11px] text-ink-3">
                  <span>Runs <b className="text-ink tabular">{a.validation ? `${a.validation.failures}/${a.validation.executions}` : "—"}</b></span>
                  <span>Reg. <b className="text-ink tabular">{a.regression ? `${a.regression.passed}/${a.regression.total}` : "—"}</b></span>
                  <span>QG <b className="text-ink">{a.sonar?.qualityGate ?? "—"}</b></span>
                </div>
              </button>
              {i < fix.attempts.length - 1 && <RotateCcw className="size-3.5 shrink-0 text-warn" aria-label="feedback loop" />}
            </div>
          ))}
        </div>
        {selected?.feedback && (
          <div className="mx-4 mb-3 flex gap-2 rounded-md bg-warn-soft px-3 py-2 text-xs text-warn-ink">
            <RotateCcw className="mt-0.5 size-3.5 shrink-0" /> Feedback returned to Fixer after attempt {selected.number}: {selected.feedback}
          </div>
        )}

        {selected && (
          <Tabs defaultValue="patch" className="px-4 pb-4">
            <TabsList>
              <TabsTrigger value="patch">Patch</TabsTrigger>
              <TabsTrigger value="original">Original code</TabsTrigger>
              <TabsTrigger value="regression">Regression tests</TabsTrigger>
              <TabsTrigger value="sonar">SonarQube <QualityGateBadge status={selected.sonar?.qualityGate} /></TabsTrigger>
            </TabsList>
            <TabsContent value="patch">
              <p className="mb-3 text-[13px] text-ink-2"><b className="font-medium text-ink">Attempt {selected.number}:</b> {selected.patchSummary}</p>
              <CodeDiff files={selected.files} />
            </TabsContent>
            <TabsContent value="original">
              <div className="space-y-3">
                {selected.files.map((f) => (
                  <div key={f.path} className="overflow-hidden rounded-lg border border-border">
                    <div className="border-b border-border bg-canvas px-3 py-2 font-mono text-[12px]">{f.path}</div>
                    <pre className="overflow-x-auto px-3 py-2 font-mono text-[12px] leading-5 text-ink-2 scroll-thin">{f.before}</pre>
                  </div>
                ))}
              </div>
            </TabsContent>
            <TabsContent value="regression">
              {selected.regression ? (
                <div className="grid gap-3 md:grid-cols-4">
                  {[
                    ["Total", selected.regression.total, "text-ink"],
                    ["Passed", selected.regression.passed, "text-ok-ink"],
                    ["Failed", selected.regression.failed, selected.regression.failed ? "text-bad-ink" : "text-ink"],
                    ["Duration", formatDuration(selected.regression.durationMs), "text-ink"],
                  ].map(([k, v, cls]) => (
                    <div key={String(k)} className="rounded-md border border-border px-3 py-2.5">
                      <div className="text-xs text-ink-3">{k}</div>
                      <div className={cn("mt-1 text-[20px] font-semibold tabular", String(cls))}>{v}</div>
                    </div>
                  ))}
                  <p className="text-xs text-ink-3 md:col-span-4">
                    {selected.regression.failed ? `The patch broke ${selected.regression.failed} existing tests, so it was rejected regardless of the target test's stability.` : `The full suite passed on the patch branch. Values are ${fix.source === "demo" ? "demo data" : "simulated"}.`}
                  </p>
                </div>
              ) : (
                <p className="text-[13px] text-ink-3">Regression suite not executed for this attempt.</p>
              )}
            </TabsContent>
            <TabsContent value="sonar">
              <SonarPanel analysis={selected.sonar} attempt={selected.number} />
            </TabsContent>
          </Tabs>
        )}
      </Card>
    </>
  );
}
