import { useMemo } from "react";
import type { DataSource } from "@/types";
import { useAppState } from "@/state/store";

const visible = (demoMode: boolean) => (x: { source: DataSource | string }) => demoMode || x.source === "live" || x.source === "github-public";

/**
 * Records visible under the current Demo Mode, optionally scoped to the repository
 * picked in the top bar. With Demo Mode off only live records remain.
 */
export function useData(opts: { scoped?: boolean } = {}) {
  const scoped = opts.scoped ?? true;
  const repos = useAppState((s) => s.repos);
  const tests = useAppState((s) => s.tests);
  const fixes = useAppState((s) => s.fixes);
  const prs = useAppState((s) => s.prs);
  const executions = useAppState((s) => s.executions);
  const activity = useAppState((s) => s.activity);
  const demoMode = useAppState((s) => s.prefs.demoMode);
  const activeRepoId = useAppState((s) => s.prefs.activeRepoId);

  return useMemo(() => {
    const v = visible(demoMode);
    const allRepos = repos.filter(v);
    const repoIds = new Set(allRepos.map((r) => r.id));
    const inScope = (repoId: string | null) => repoId != null && repoIds.has(repoId) && (!scoped || activeRepoId === "all" || repoId === activeRepoId);
    return {
      demoMode,
      activeRepoId,
      allRepos,
      repos: scoped && activeRepoId !== "all" ? allRepos.filter((r) => r.id === activeRepoId) : allRepos,
      tests: tests.filter((t) => v(t) && inScope(t.repoId)),
      fixes: fixes.filter((f) => v(f) && inScope(f.repoId)),
      prs: prs.filter((p) => v(p) && inScope(p.repoId)),
      executions: executions.filter((e) => v(e) && inScope(e.repoId)),
      activity: activity.filter((a) => v(a) && (a.repoId == null || inScope(a.repoId))),
      repoById: Object.fromEntries(repos.map((r) => [r.id, r])),
      testById: Object.fromEntries(tests.map((t) => [t.id, t])),
      fixById: Object.fromEntries(fixes.map((f) => [f.id, f])),
      prById: Object.fromEntries(prs.map((p) => [p.id, p])),
    };
  }, [repos, tests, fixes, prs, executions, activity, demoMode, activeRepoId, scoped]);
}
