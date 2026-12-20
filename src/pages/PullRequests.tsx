import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ExternalLink, FileDiff, GitBranch, GitPullRequest, Info, MoreHorizontal, ReceiptText, ShieldCheck } from "lucide-react";
import type { PullRequest } from "@/types";
import { PageHeader } from "@/components/common/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, SheetContent } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/common/EmptyState";
import { PrStatusBadge, QualityGateBadge, VerdictBadge } from "@/components/common/StatusBadges";
import { SourceBadge } from "@/components/common/SourceBadge";
import { CodeDiff } from "@/components/common/CodeDiff";
import { CopyButton } from "@/components/common/CopyButton";
import { useData } from "@/state/selectors";
import { fixVerdict, latestAttempt } from "@/lib/verification";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const GH_FLOW = [
  ["POST", "/repos/{owner}/{repo}/git/refs", "Create fix branch from base"],
  ["PUT", "/repos/{owner}/{repo}/contents/{path}", "Commit patched files"],
  ["POST", "/repos/{owner}/{repo}/pulls", "Open pull request with evidence summary"],
  ["POST", "/repos/{owner}/{repo}/issues/{n}/comments", "Attach proof receipt (Markdown)"],
  ["POST", "/repos/{owner}/{repo}/statuses/{sha}", "Publish verification status check"],
];

export default function PullRequests() {
  const { prs, fixById, testById, repoById } = useData();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [ghPr, setGhPr] = useState<PullRequest | null>(null);
  const [status, setStatus] = useState<"all" | PullRequest["status"]>("all");
  const diffPr = prs.find((p) => p.id === params.get("pr"));
  const sorted = useMemo(() => [...prs].filter((p) => status === "all" || p.status === status).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [prs, status]);

  const openGithub = (p: PullRequest) => (p.url ? window.open(p.url, "_blank", "noopener") : setGhPr(p));

  return (
    <>
      <PageHeader title="Pull Requests" description="Pull requests opened for verified fixes. Each carries its validation report and proof receipt." />
      <Card>
        <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
          <div className="inline-flex rounded-md border border-border bg-subtle p-0.5">
            {(["all", "open", "merged", "draft", "closed"] as const).map((s) => (
              <button key={s} onClick={() => setStatus(s)} className={cn("h-6 rounded-[5px] px-2.5 text-xs font-medium capitalize", status === s ? "bg-surface text-ink shadow-sm" : "text-ink-3 hover:text-ink")}>{s}</button>
            ))}
          </div>
          <span className="ml-auto text-xs text-ink-3">{sorted.length} pull requests</span>
        </div>
        {sorted.length === 0 ? (
          <EmptyState icon={GitPullRequest} title="No pull requests" description="Verified fixes open a pull request automatically, unless that is disabled in Settings." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Pull request</TH>
                <TH>Repository</TH>
                <TH>Status</TH>
                <TH>Verification</TH>
                <TH>Quality Gate</TH>
                <TH>Created</TH>
                <TH>Proof receipt</TH>
                <TH className="w-12" />
              </TR>
            </THead>
            <TBody>
              {sorted.map((p) => {
                const fix = fixById[p.fixId];
                return (
                  <TR key={p.id} className={cn("hover:bg-canvas", diffPr?.id === p.id && "bg-accent-soft/40")}>
                    <TD className="max-w-[380px]">
                      <div className="flex items-start gap-2">
                        <GitPullRequest className={cn("mt-0.5 size-4 shrink-0", p.status === "merged" ? "text-accent" : "text-ok")} />
                        <div className="min-w-0">
                          <button onClick={() => setParams({ pr: p.id })} className="block truncate text-left text-[13px] font-medium text-ink hover:underline">{p.title}</button>
                          <div className="flex items-center gap-2 text-[11px] text-ink-4">
                            <span className="font-mono">#{p.number}</span>
                            <span className="inline-flex items-center gap-1 font-mono"><GitBranch className="size-3" />{p.branch}</span>
                            <SourceBadge source={p.source} compact />
                          </div>
                        </div>
                      </div>
                    </TD>
                    <TD className="text-[12px]">{repoById[p.repoId]?.name}</TD>
                    <TD><PrStatusBadge status={p.status} /></TD>
                    <TD>{fix && <VerdictBadge verdict={fixVerdict(fix)} />}</TD>
                    <TD>{fix && <QualityGateBadge status={latestAttempt(fix)?.sonar?.qualityGate} />}</TD>
                    <TD className="whitespace-nowrap text-xs text-ink-3">{formatDate(p.createdAt)}</TD>
                    <TD>
                      {fix && fixVerdict(fix) === "verified" ? (
                        <Link to={`/receipts/${fix.id}`} className="inline-flex items-center gap-1 text-xs font-medium text-accent-ink hover:underline"><ReceiptText className="size-3.5" />FHR-{fix.id.replace(/^fix_/, "").toUpperCase()}</Link>
                      ) : (
                        <span className="text-xs text-ink-4">—</span>
                      )}
                    </TD>
                    <TD>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button size="icon-sm" variant="ghost" aria-label="Pull request actions"><MoreHorizontal /></Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => openGithub(p)}><ExternalLink />Open GitHub PR</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setParams({ pr: p.id })}><FileDiff />View diff</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => navigate(`/fixes/${p.fixId}`)}><ShieldCheck />View validation report</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => navigate(`/receipts/${p.fixId}`)}><ReceiptText />View proof receipt</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <div>
            <CardTitle>GitHub integration</CardTitle>
            <CardDescription>How the backend opens a pull request once a GitHub App is installed. Not connected in this workspace.</CardDescription>
          </div>
          <span className="rounded border border-border bg-subtle px-1.5 py-0.5 text-[11px] text-ink-3">Not configured</span>
        </CardHeader>
        <CardContent>
          <ol className="divide-y divide-border rounded-lg border border-border">
            {GH_FLOW.map(([m, path, d], i) => (
              <li key={path} className="flex flex-wrap items-center gap-3 px-3 py-2 text-[12px]">
                <span className="w-4 text-ink-4 tabular">{i + 1}</span>
                <span className="w-11 rounded bg-subtle px-1.5 py-0.5 text-center font-mono text-[10px] font-semibold text-ink-2">{m}</span>
                <span className="font-mono text-ink">{path}</span>
                <span className="ml-auto text-ink-3">{d}</span>
              </li>
            ))}
          </ol>
          <p className="mt-2 text-xs text-ink-3">Implemented in <code className="font-mono">backend/app/integrations/github.py</code>. Tokens are short-lived installation tokens held server-side and never sent to the browser.</p>
        </CardContent>
      </Card>

      {/* Diff / detail sheet */}
      <Dialog open={!!diffPr} onOpenChange={(o) => !o && setParams({})}>
        <SheetContent className="max-w-4xl">
          {diffPr && fixById[diffPr.fixId] && (
            <>
              <div className="border-b border-border px-5 py-4 pr-12">
                <DialogPrimitive.Title className="text-[15px] font-semibold">{diffPr.title}</DialogPrimitive.Title>
                <DialogPrimitive.Description className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-3">
                  <span className="font-mono">#{diffPr.number}</span>
                  <span className="font-mono">{diffPr.branch} → {diffPr.base}</span>
                  <PrStatusBadge status={diffPr.status} />
                  <SourceBadge source={diffPr.source} />
                </DialogPrimitive.Description>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <Button size="sm" onClick={() => openGithub(diffPr)}><ExternalLink /> Open GitHub PR</Button>
                  <Button size="sm" asChild><Link to={`/fixes/${diffPr.fixId}`}><ShieldCheck /> Validation report</Link></Button>
                  <Button size="sm" variant="primary" asChild><Link to={`/receipts/${diffPr.fixId}`}><ReceiptText /> Proof receipt</Link></Button>
                </div>
              </div>
              <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 scroll-thin">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-medium text-ink">Description</span>
                    <CopyButton value={diffPr.body} toastLabel="PR body copied" aria-label="Copy PR body" />
                  </div>
                  <pre className="whitespace-pre-wrap rounded-lg border border-border bg-canvas px-3.5 py-3 font-mono text-[11.5px] leading-5 text-ink-2">{diffPr.body}</pre>
                </div>
                <div>
                  <div className="mb-1.5 text-xs font-medium text-ink">Files changed · {testById[fixById[diffPr.fixId].testId]?.suite}</div>
                  <CodeDiff files={latestAttempt(fixById[diffPr.fixId])?.files ?? []} defaultMode="unified" />
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Dialog>

      {/* Demo PR explanation */}
      <Dialog open={!!ghPr} onOpenChange={(o) => !o && setGhPr(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>This pull request is a demo record</DialogTitle>
            <DialogDescription>
              PR #{ghPr?.number} was created by the {ghPr?.source === "demo" ? "preloaded demo" : "in-browser simulation"} and does not exist on GitHub, so there is no page to open.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-2 text-[13px] text-ink-2">
            <p className="flex gap-2"><Info className="mt-0.5 size-4 shrink-0 text-ink-3" />With the backend connected to a GitHub App, FlakeHunter opens the PR through the REST API and links to it here.</p>
            <p className="text-xs text-ink-3">You can still review exactly what would be posted: the diff, the description and the proof receipt.</p>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setGhPr(null)}>Close</Button>
            <Button variant="primary" onClick={() => { const p = ghPr; setGhPr(null); if (p) setParams({ pr: p.id }); }}>Preview PR contents</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
