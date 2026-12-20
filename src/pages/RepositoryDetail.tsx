import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, BadgeCheck, ExternalLink, FlaskConical, GitBranch, GitPullRequest, Play, RefreshCw, ShieldCheck, Star } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SourceBadge } from "@/components/common/SourceBadge";
import { EmptyState } from "@/components/common/EmptyState";
import { PrStatusBadge } from "@/components/common/StatusBadges";
import { HealthScore, LanguageDot, ScanStatusBadge } from "@/features/repos/RepoBits";
import { useScan } from "@/features/repos/useScan";
import { TestTable, type Sort } from "@/features/tests/TestTable";
import { FixTable } from "@/features/fixes/FixTable";
import { useData } from "@/state/selectors";
import { actions } from "@/state/store";
import { useNewAnalysis } from "@/features/analysis/NewAnalysisDialog";
import { formatDate, formatNumber, timeAgo } from "@/lib/format";
import { fixVerdict } from "@/lib/verification";
import NotFound from "./NotFound";

export default function RepositoryDetail() {
  const { repoId = "" } = useParams();
  const all = useData({ scoped: false });
  const { repoById, testById, prById, allRepos } = all;
  const repo = allRepos.find((r) => r.id === repoId);
  const [sort, setSort] = useState<Sort>({ key: "failureRate", dir: "desc" });
  const { scan, dialog } = useScan();
  const open = useNewAnalysis();
  if (!repo) return <NotFound what="Repository" />;

  const tests = all.tests.filter((t) => t.repoId === repo.id);
  const fixes = all.fixes.filter((f) => f.repoId === repo.id);
  const prs = all.prs.filter((p) => p.repoId === repo.id);
  const verified = fixes.filter((f) => fixVerdict(f) === "verified").length;

  return (
    <>
      <Link to="/repositories" className="mb-3 inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink"><ArrowLeft className="size-3" /> Repositories</Link>
      <PageHeader
        title={<span className="flex items-center gap-2.5">{repo.name}<SourceBadge source={repo.source} /></span>}
        description={repo.description || "No description"}
        eyebrow={<span className="font-mono">{repo.fullName}</span>}
        actions={
          <>
            <Select ariaLabel="Branch" value={repo.selectedBranch} onValueChange={(b) => actions.selectBranch(repo.id, b)} className="w-[160px] font-mono text-[12px]" prefix={<GitBranch className="size-3 text-ink-4" />} options={repo.branches.map((b) => ({ value: b, label: b }))} />
            <Button onClick={() => (repo.source === "demo" ? toast("Demo repository", { description: "This sample repository does not exist on GitHub." }) : window.open(repo.url, "_blank", "noopener"))}>
              <ExternalLink /> GitHub
            </Button>
            <Button onClick={() => scan(repo)} disabled={repo.lastScanStatus === "running"}><RefreshCw className={repo.lastScanStatus === "running" ? "animate-spin" : ""} /> Start scan</Button>
            {tests.length > 0 && <Button variant="primary" onClick={() => open(tests.find((t) => t.status !== "verified")?.id ?? tests[0].id)}><Play className="fill-current" /> Analyze test</Button>}
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
        <Card>
          <CardContent className="flex flex-col items-center pt-5">
            <HealthScore score={repo.healthScore} size="lg" />
            <div className="mt-2 text-xs text-ink-3">{repo.healthScore == null ? "Health score appears after the first scan" : "Health score"}</div>
          </CardContent>
          <dl className="space-y-2.5 border-t border-border px-4 py-3.5 text-[12px]">
            {[
              ["Status", <ScanStatusBadge key="s" status={repo.lastScanStatus} />],
              ["Language", <LanguageDot key="l" language={repo.language} />],
              ["Test framework", repo.testFramework],
              ["Test count", repo.totalTests ? formatNumber(repo.totalTests) : "Unknown until scanned"],
              ["Default branch", <span key="b" className="font-mono">{repo.defaultBranch}</span>],
              ["Last scanned", repo.lastScanAt ? timeAgo(repo.lastScanAt) : "Never"],
              ["Connected", formatDate(repo.addedAt)],
              ...(repo.stars != null ? [["Stars", <span key="st" className="inline-flex items-center gap-1"><Star className="size-3" />{formatNumber(repo.stars)}</span>]] : []),
            ].map(([k, v]) => (
              <div key={String(k)} className="flex items-center justify-between gap-2">
                <dt className="text-ink-3">{k}</dt>
                <dd className="text-right text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              { label: "Open flaky tests", value: tests.filter((t) => t.status !== "verified").length, icon: FlaskConical },
              { label: "Verified fixes", value: verified, icon: BadgeCheck },
              { label: "Repair runs", value: fixes.length, icon: ShieldCheck },
              { label: "Pull requests", value: prs.length, icon: GitPullRequest },
            ].map((s) => (
              <Card key={s.label} className="px-4 py-3">
                <div className="flex items-center justify-between text-xs text-ink-3">{s.label}<s.icon className="size-3.5 text-ink-4" /></div>
                <div className="mt-1.5 text-[22px] font-semibold tabular">{s.value}</div>
              </Card>
            ))}
          </div>

          <Card>
            <Tabs defaultValue="tests">
              <div className="px-4">
                <TabsList>
                  <TabsTrigger value="tests">Flaky tests <span className="text-ink-4">{tests.length}</span></TabsTrigger>
                  <TabsTrigger value="fixes">Fixes <span className="text-ink-4">{fixes.length}</span></TabsTrigger>
                  <TabsTrigger value="prs">Pull requests <span className="text-ink-4">{prs.length}</span></TabsTrigger>
                  <TabsTrigger value="integration">Integrations</TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="tests" className="pt-0">
                {tests.length ? <TestTable tests={tests} repoById={repoById} sort={sort} onSort={setSort} showRepo={false} /> : <EmptyState icon={FlaskConical} title="No flaky tests detected" description={repo.lastScanAt ? "The last scan found no intermittent failures." : "Run a scan to execute the suite repeatedly and detect flaky tests."} action={<Button onClick={() => scan(repo)}><RefreshCw /> Start scan</Button>} />}
              </TabsContent>
              <TabsContent value="fixes" className="pt-0">
                {fixes.length ? <FixTable fixes={fixes} testById={testById} repoById={repoById} prById={prById} showRepo={false} /> : <EmptyState icon={ShieldCheck} title="No repair runs yet" />}
              </TabsContent>
              <TabsContent value="prs" className="pt-0">
                {prs.length ? (
                  <ul className="divide-y divide-border">
                    {prs.map((p) => (
                      <li key={p.id}>
                        <Link to={`/pull-requests?pr=${p.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas">
                          <GitPullRequest className="size-4 text-ink-3" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] text-ink">{p.title}</span>
                            <span className="text-[11px] text-ink-4">#{p.number} · {p.branch} → {p.base}</span>
                          </span>
                          <PrStatusBadge status={p.status} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState icon={GitPullRequest} title="No pull requests" description="Verified fixes open a pull request with a proof receipt." />
                )}
              </TabsContent>
              <TabsContent value="integration" className="px-4 pb-4">
                <ul className="space-y-2 text-[13px]">
                  {[
                    ["GitHub", repo.source === "demo" ? "Demo record — not connected" : "Public metadata (read-only). Write access requires GitHub App via backend."],
                    ["SonarQube project", repo.source === "demo" ? "Simulated analysis" : "Not configured"],
                    ["Test runner", repo.source === "demo" ? "Simulated" : "Requires backend runner"],
                    ["CI provider", "Not connected"],
                  ].map(([k, v]) => (
                    <li key={k} className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                      <span className="font-medium text-ink">{k}</span>
                      <span className="text-xs text-ink-3">{v}</span>
                    </li>
                  ))}
                </ul>
              </TabsContent>
            </Tabs>
          </Card>
        </div>
      </div>
      {dialog}
    </>
  );
}
