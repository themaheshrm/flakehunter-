import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ExternalLink, FolderGit2, GitBranch, MoreHorizontal, Plus, RefreshCw, Trash2, Search } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SourceBadge } from "@/components/common/SourceBadge";
import { EmptyState } from "@/components/common/EmptyState";
import { ConnectRepoDialog } from "@/features/repos/ConnectRepoDialog";
import { HealthScore, LanguageDot, ScanStatusBadge } from "@/features/repos/RepoBits";
import { useScan } from "@/features/repos/useScan";
import { useData } from "@/state/selectors";
import { actions } from "@/state/store";
import { timeAgo } from "@/lib/format";

export default function Repositories() {
  const { allRepos, demoMode } = useData({ scoped: false });
  const [connectOpen, setConnectOpen] = useState(false);
  const [q, setQ] = useState("");
  const { scan, dialog } = useScan();
  const navigate = useNavigate();
  const repos = allRepos.filter((r) => !q || r.fullName.toLowerCase().includes(q.toLowerCase()) || r.language.toLowerCase().includes(q.toLowerCase()));

  return (
    <>
      <PageHeader
        title="Repositories"
        description="Repositories FlakeHunter monitors for flaky tests. Each scan executes the suite repeatedly under randomized order."
        actions={<Button variant="primary" onClick={() => setConnectOpen(true)}><Plus /> Connect repository</Button>}
      />
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2.5">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-4" />
            <Input placeholder="Filter repositories" value={q} onChange={(e) => setQ(e.target.value)} className="pl-8" />
          </div>
          <span className="text-xs text-ink-3">{repos.length} repositor{repos.length === 1 ? "y" : "ies"}</span>
        </div>
        {repos.length === 0 ? (
          <EmptyState
            icon={FolderGit2}
            title={q ? "No matching repositories" : "No repositories connected"}
            description={q ? "Try a different filter." : demoMode ? "Connect a public GitHub repository to get started." : "Demo Mode is off. Connect a GitHub repository, or turn Demo Mode on to explore sample data."}
            action={!q && <Button variant="primary" onClick={() => setConnectOpen(true)}><Plus /> Connect repository</Button>}
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Repository</TH>
                <TH>Language</TH>
                <TH>Branch</TH>
                <TH>Last analysis</TH>
                <TH className="text-right">Flaky tests</TH>
                <TH>Health</TH>
                <TH>Last scanned</TH>
                <TH className="w-[150px]" />
              </TR>
            </THead>
            <TBody>
              {repos.map((r) => (
                <TR key={r.id} className="hover:bg-canvas">
                  <TD>
                    <Link to={`/repositories/${r.id}`} className="group block">
                      <span className="flex items-center gap-2">
                        <span className="font-medium text-ink group-hover:underline">{r.name}</span>
                        <SourceBadge source={r.source} compact />
                      </span>
                      <span className="block font-mono text-[11px] text-ink-4">{r.owner}</span>
                    </Link>
                  </TD>
                  <TD><LanguageDot language={r.language} /></TD>
                  <TD>
                    <Select
                      ariaLabel={`Branch for ${r.name}`}
                      value={r.selectedBranch}
                      onValueChange={(b) => actions.selectBranch(r.id, b)}
                      className="h-7 w-[140px] font-mono text-[12px]"
                      prefix={<GitBranch className="size-3 text-ink-4" />}
                      options={r.branches.map((b) => ({ value: b, label: b }))}
                    />
                  </TD>
                  <TD><ScanStatusBadge status={r.lastScanStatus} /></TD>
                  <TD className="text-right font-medium text-ink tabular">{r.lastScanAt ? r.flakyCount : "—"}</TD>
                  <TD><HealthScore score={r.healthScore} /></TD>
                  <TD className="text-xs text-ink-3">{r.lastScanAt ? timeAgo(r.lastScanAt) : "Never"}</TD>
                  <TD>
                    <div className="flex items-center justify-end gap-1">
                      <Button size="sm" onClick={() => scan(r)} disabled={r.lastScanStatus === "running"}>
                        <RefreshCw className={r.lastScanStatus === "running" ? "animate-spin" : ""} /> Scan
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button size="icon-sm" variant="ghost" aria-label="More actions"><MoreHorizontal /></Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => navigate(`/repositories/${r.id}`)}><FolderGit2 />View details</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => { actions.setActiveRepo(r.id); navigate("/tests"); }}><Search />Show flaky tests</DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => (r.source === "demo" ? toast("Demo repository", { description: `${r.fullName} is sample data and does not exist on GitHub.` }) : window.open(r.url, "_blank", "noopener"))}
                          >
                            <ExternalLink />Open on GitHub
                          </DropdownMenuItem>
                          {r.source !== "demo" && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem className="text-bad-ink" onSelect={() => { actions.removeRepository(r.id); toast.success(`Disconnected ${r.fullName}`); }}>
                                <Trash2 />Disconnect
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      <ConnectRepoDialog open={connectOpen} onOpenChange={setConnectOpen} />
      {dialog}
    </>
  );
}
