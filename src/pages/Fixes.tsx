import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, CheckCircle2, Gauge, RotateCcw, Search, ShieldCheck, Wrench, XCircle, ShieldAlert } from "lucide-react";
import type { FixVerdict } from "@/types";
import { PageHeader } from "@/components/common/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState } from "@/components/common/EmptyState";
import { StatTile } from "@/components/common/StatTile";
import { SourceBadge } from "@/components/common/SourceBadge";
import { FixTable } from "@/features/fixes/FixTable";
import { useData } from "@/state/selectors";
import { useAppState } from "@/state/store";
import { fixVerdict } from "@/lib/verification";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const FILTERS: { id: FixVerdict | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "verified", label: "Verified" },
  { id: "needs_review", label: "Needs review" },
  { id: "rejected", label: "Not verified" },
];

function FeedbackLoop() {
  const steps = [
    { icon: Wrench, label: "Fixer generates patch" },
    { icon: ShieldCheck, label: "Gatekeeper executes tests" },
    { icon: Gauge, label: "SonarQube analyzes branch" },
    { icon: CheckCircle2, label: "Quality Gate evaluates" },
  ];
  return (
    <div className="rounded-lg border border-border bg-canvas p-4">
      <div className="flex flex-wrap items-center gap-2">
        {steps.map((s, i) => (
          <div key={s.label} className="flex items-center gap-2">
            <span className="flex items-center gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-ink shadow-xs">
              <s.icon className="size-3.5 text-ink-3" />
              {s.label}
            </span>
            {i < steps.length - 1 && <ArrowRight className="size-3.5 text-ink-4" />}
          </div>
        ))}
      </div>
      <div className="mt-3 grid gap-2 text-xs md:grid-cols-3">
        <div className="flex items-start gap-2 rounded-md border border-ok/25 bg-ok-soft/60 px-3 py-2 text-ok-ink"><CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />Gate passes → fix VERIFIED, PR opened with proof receipt</div>
        <div className="flex items-start gap-2 rounded-md border border-warn/30 bg-warn-soft px-3 py-2 text-warn-ink"><RotateCcw className="mt-0.5 size-3.5 shrink-0" />Gate fails → findings returned to Fixer, retry within limit</div>
        <div className="flex items-start gap-2 rounded-md border border-bad/20 bg-bad-soft/60 px-3 py-2 text-bad-ink"><ShieldAlert className="mt-0.5 size-3.5 shrink-0" />3 failed attempts → stop, NEEDS HUMAN REVIEW, evidence kept</div>
      </div>
    </div>
  );
}

export default function Fixes() {
  const { fixes, testById, repoById, prById } = useData();
  const qgRequired = useAppState((s) => s.settings.qualityGateRequired);
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "fixes";
  const [filter, setFilter] = useState<FixVerdict | "all">("all");
  const [q, setQ] = useState("");

  const withVerdict = useMemo(() => fixes.map((f) => ({ f, v: fixVerdict(f, { qualityGateRequired: qgRequired }) })), [fixes, qgRequired]);
  const shown = withVerdict
    .filter(({ f, v }) => (filter === "all" || v === filter) && (!q || `${testById[f.testId]?.name} ${f.id}`.toLowerCase().includes(q.toLowerCase())))
    .map((x) => x.f)
    .sort((a, b) => (b.completedAt ?? b.createdAt).localeCompare(a.completedAt ?? a.createdAt));

  const analyses = useMemo(
    () =>
      fixes
        .flatMap((f) => f.attempts.filter((a) => a.sonar).map((a) => ({ fix: f, attempt: a, sonar: a.sonar! })))
        .sort((a, b) => b.sonar.analyzedAt.localeCompare(a.sonar.analyzedAt)),
    [fixes],
  );
  const qgPass = analyses.filter((a) => a.sonar.qualityGate === "OK").length;
  const loops = fixes.filter((f) => f.attempts.some((a) => a.outcome === "quality_gate_failed") && fixVerdict(f) === "verified").length;

  return (
    <>
      <PageHeader title="Fix History" description="Every automated repair, its validation evidence and its quality analysis. A fix is VERIFIED only when every check passes." />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Repair runs" value={fixes.length} />
        <StatTile label="Verified" value={withVerdict.filter((x) => x.v === "verified").length} sub={<span className="text-ok-ink">all gates passed</span>} />
        <StatTile label="Needs human review" value={withVerdict.filter((x) => x.v === "needs_review").length} sub="retry limit reached" />
        <StatTile label="Saved by feedback loop" value={loops} sub="verified after a Quality Gate failure" />
      </div>

      <Tabs value={tab} onValueChange={(v) => setParams(v === "fixes" ? {} : { tab: v }, { replace: true })}>
        <TabsList className="mb-4">
          <TabsTrigger value="fixes"><ShieldCheck /> Fixes</TabsTrigger>
          <TabsTrigger value="quality"><Gauge /> SonarQube quality</TabsTrigger>
        </TabsList>
        <TabsContent value="fixes" className="pt-0">
          <Card>
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
              <div className="relative w-full max-w-xs">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-4" />
                <Input placeholder="Search by test or fix ID" value={q} onChange={(e) => setQ(e.target.value)} className="pl-8" />
              </div>
              <div className="inline-flex rounded-md border border-border bg-subtle p-0.5">
                {FILTERS.map((f) => (
                  <button key={f.id} onClick={() => setFilter(f.id)} className={cn("h-6 rounded-[5px] px-2.5 text-xs font-medium", filter === f.id ? "bg-surface text-ink shadow-sm" : "text-ink-3 hover:text-ink")}>
                    {f.label}
                  </button>
                ))}
              </div>
              <span className="ml-auto text-xs text-ink-3">{shown.length} shown</span>
            </div>
            {shown.length ? <FixTable fixes={shown} testById={testById} repoById={repoById} prById={prById} /> : <EmptyState icon={ShieldCheck} title="No fixes match" description="Repair runs appear here when an analysis completes." />}
          </Card>
        </TabsContent>
        <TabsContent value="quality" className="space-y-4 pt-0">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Quality feedback loop</CardTitle>
                <CardDescription>SonarQube is a gate, not a report: failed findings become the Fixer’s next input.</CardDescription>
              </div>
            </CardHeader>
            <CardContent><FeedbackLoop /></CardContent>
          </Card>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile label="Analyses" value={analyses.length} />
            <StatTile label="Quality Gate passed" value={qgPass} />
            <StatTile label="Quality Gate failed" value={analyses.length - qgPass} />
            <StatTile label="New issues found" value={analyses.reduce((s, a) => s + a.sonar.newIssues.length, 0)} sub="on fix branches" />
          </div>
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Analyses</CardTitle>
                <CardDescription>Most recent first</CardDescription>
              </div>
            </CardHeader>
            <ul className="divide-y divide-border border-t border-border">
              {analyses.map(({ fix, attempt, sonar }) => (
                <li key={fix.id + attempt.number}>
                  <Link to={`/fixes/${fix.id}`} className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-canvas">
                    {sonar.qualityGate === "OK" ? <CheckCircle2 className="size-4 text-ok" /> : <XCircle className="size-4 text-bad" />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-[12px] text-ink">{testById[fix.testId]?.suite}</span>
                      <span className="text-[11px] text-ink-4">{repoById[fix.repoId]?.name} · attempt {attempt.number} · {formatDateTime(sonar.analyzedAt)}</span>
                    </span>
                    {sonar.newIssues[0] && <span className="max-w-[340px] truncate text-xs text-bad-ink">{sonar.newIssues[0].rule}: {sonar.newIssues[0].message}</span>}
                    <span className="flex items-center gap-1.5">
                      <Badge tone="outline">Bugs {sonar.bugs}</Badge>
                      <Badge tone="outline">Vulns {sonar.vulnerabilities}</Badge>
                      <Badge tone="outline">Smells {sonar.codeSmells}</Badge>
                    </span>
                    <SourceBadge source={sonar.source} compact />
                  </Link>
                </li>
              ))}
              {analyses.length === 0 && <li className="px-4 py-8 text-center text-xs text-ink-3">No analyses yet.</li>}
            </ul>
          </Card>
        </TabsContent>
      </Tabs>
    </>
  );
}
