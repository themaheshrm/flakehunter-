import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Info, Loader2, Search, Star } from "lucide-react";
import { toast } from "sonner";
import type { Repository } from "@/types";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ErrorState } from "@/components/common/EmptyState";
import { ApiError, github, parseRepoUrl, type GithubRepo } from "@/lib/api";
import { actions } from "@/state/store";
import { formatNumber } from "@/lib/format";

interface Lookup {
  repo: GithubRepo;
  branches: string[];
}

export function ConnectRepoDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [url, setUrl] = useState("");
  const [branch, setBranch] = useState("");
  const lookup = useMutation<Lookup, ApiError, string>({
    mutationFn: async (input) => {
      const parsed = parseRepoUrl(input);
      if (!parsed) throw new ApiError("Enter a GitHub URL like https://github.com/owner/repo or owner/repo", 400);
      const repo = await github.repo(parsed.owner, parsed.name);
      const branches = await github.branches(parsed.owner, parsed.name).then((b) => b.map((x) => x.name)).catch(() => [repo.default_branch]);
      return { repo, branches: branches.includes(repo.default_branch) ? branches : [repo.default_branch, ...branches] };
    },
    onSuccess: (d) => setBranch(d.repo.default_branch),
  });

  const errorMessage = (e: ApiError) =>
    e.status === 404
      ? "Repository not found, or it is private. Private repositories need the FlakeHunter GitHub App, installed through the backend."
      : e.status === 403
        ? "GitHub API rate limit reached for unauthenticated requests. Try again later or configure the backend GitHub App."
        : e.message;

  const connect = () => {
    if (!lookup.data) return;
    const r = lookup.data.repo;
    const repo: Repository = {
      id: `repo_gh_${r.id}`,
      owner: r.owner.login,
      name: r.name,
      fullName: r.full_name,
      url: r.html_url,
      description: r.description ?? "",
      language: r.language ?? "Unknown",
      defaultBranch: r.default_branch,
      branches: lookup.data.branches,
      selectedBranch: branch || r.default_branch,
      source: "github-public",
      stars: r.stargazers_count,
      totalTests: 0,
      flakyCount: 0,
      healthScore: null,
      lastScanAt: null,
      lastScanStatus: "never",
      testFramework: "Not detected yet",
      addedAt: new Date().toISOString(),
    };
    actions.addRepository(repo);
    toast.success(`Connected ${r.full_name}`, { description: "Public metadata only. Scanning requires the backend runner." });
    onOpenChange(false);
    setUrl("");
    lookup.reset();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Connect GitHub repository</DialogTitle>
          <DialogDescription>Look up a public repository by URL. FlakeHunter reads its metadata from the GitHub REST API.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <form
            className="space-y-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              lookup.mutate(url);
            }}
          >
            <Label htmlFor="repo-url">Repository URL</Label>
            <div className="flex gap-2">
              <Input id="repo-url" autoFocus placeholder="https://github.com/owner/repository" value={url} onChange={(e) => setUrl(e.target.value)} className="font-mono text-[12px]" />
              <Button type="submit" disabled={!url.trim() || lookup.isPending}>
                {lookup.isPending ? <Loader2 className="animate-spin" /> : <Search />} Look up
              </Button>
            </div>
          </form>

          {lookup.isError && <ErrorState title="Could not load repository" detail={errorMessage(lookup.error)} />}

          {lookup.data && (
            <div className="rounded-lg border border-border p-3.5 animate-slide-up">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono text-[13px] font-medium text-ink">{lookup.data.repo.full_name}</div>
                  <p className="mt-0.5 line-clamp-2 text-xs text-ink-3">{lookup.data.repo.description ?? "No description"}</p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs text-ink-3"><Star className="size-3" />{formatNumber(lookup.data.repo.stargazers_count)}</span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <div>
                  <Label>Language</Label>
                  <div className="mt-1 text-[13px] text-ink">{lookup.data.repo.language ?? "Unknown"}</div>
                </div>
                <div className="space-y-1">
                  <Label>Branch to analyze</Label>
                  <Select className="w-full" value={branch} onValueChange={setBranch} options={lookup.data.branches.map((b) => ({ value: b, label: b }))} />
                </div>
              </div>
            </div>
          )}

          <div className="flex gap-2 rounded-md bg-subtle px-3 py-2.5 text-xs text-ink-3">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            <span>
              Read-only and unauthenticated: no token is stored in the browser. Running tests, opening pull requests and private repositories require the
              FlakeHunter backend with a GitHub App installation.
            </span>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" disabled={!lookup.data} onClick={connect}>Connect repository</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
