import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, Info, Play, Sparkles } from "lucide-react";
import { toast } from "sonner";
import type { ScenarioKind } from "@/types";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useData } from "@/state/selectors";
import { actions, useAppState } from "@/state/store";
import { defaultScenarioFor, scenarioOutcomes } from "@/state/engine";
import { RootCauseTag } from "@/components/common/RootCauseTag";
import { TestStatusBadge } from "@/components/common/StatusBadges";
import { useBackendHealth } from "@/features/system/useBackendHealth";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/common/EmptyState";
import { FolderGit2 } from "lucide-react";

const SCENARIOS: { id: ScenarioKind; label: string; detail: string }[] = [
  { id: "verifies_after_feedback", label: "SonarQube feedback loop", detail: "Attempt 1 passes tests but fails the Quality Gate; findings go back to the Fixer; attempt 2 is verified." },
  { id: "verifies_first_try", label: "Verified on first attempt", detail: "Patch passes validation, regression and Quality Gate on attempt 1." },
  { id: "exhausts_attempts", label: "Retry limit reached", detail: "Every attempt is rejected; after the configured limit the run stops and the test is marked NEEDS HUMAN REVIEW." },
];

interface Ctx {
  open: (testId?: string) => void;
}
const NewAnalysisContext = createContext<Ctx>({ open: () => {} });

export function useNewAnalysis() {
  return useContext(NewAnalysisContext).open;
}

export function NewAnalysisProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ open: boolean; testId?: string }>({ open: false });
  const open = useCallback((testId?: string) => setState({ open: true, testId }), []);
  const value = useMemo(() => ({ open }), [open]);
  return (
    <NewAnalysisContext.Provider value={value}>
      {children}
      <Dialog open={state.open} onOpenChange={(o) => setState((s) => ({ ...s, open: o }))}>
        {state.open && <NewAnalysisForm initialTestId={state.testId} onClose={() => setState({ open: false })} />}
      </Dialog>
    </NewAnalysisContext.Provider>
  );
}

function NewAnalysisForm({ initialTestId, onClose }: { initialTestId?: string; onClose: () => void }) {
  const navigate = useNavigate();
  const { allRepos, tests: allTests, testById, executions } = useData({ scoped: false });
  const settings = useAppState((s) => s.settings);
  const activeRepoId = useAppState((s) => s.prefs.activeRepoId);
  const health = useBackendHealth();

  const initialTest = initialTestId ? testById[initialTestId] : undefined;
  const reposWithTests = allRepos.filter((r) => allTests.some((t) => t.repoId === r.id));
  const [repoId, setRepoId] = useState(
    initialTest?.repoId ?? (reposWithTests.some((r) => r.id === activeRepoId) ? activeRepoId : reposWithTests[0]?.id) ?? "",
  );
  const tests = allTests.filter((t) => t.repoId === repoId);
  const firstOpen = tests.find((t) => t.status !== "verified" && t.status !== "quarantined") ?? tests[0];
  const [testId, setTestId] = useState(initialTest?.id ?? firstOpen?.id ?? "");
  const test = testById[testId];
  const [scenario, setScenario] = useState<ScenarioKind>(test ? defaultScenarioFor(test) : "verifies_first_try");
  const busy = executions.find((e) => e.testId === testId && (e.status === "running" || e.status === "paused"));
  const outcomes = scenarioOutcomes(scenario, settings.maxAttempts);

  if (!reposWithTests.length) {
    return (
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Start new analysis</DialogTitle>
        </DialogHeader>
        <EmptyState
          icon={FolderGit2}
          title="No repositories with detected tests"
          description="Enable Demo Mode to explore the sample scenario, or start the backend runner to scan a connected repository."
          action={<Button onClick={() => { actions.setPrefs({ demoMode: true }); }}>Enable Demo Mode</Button>}
        />
      </DialogContent>
    );
  }

  const start = () => {
    const id = actions.startAnalysis(testId, scenario);
    if (!id) return toast.error("Could not start analysis");
    toast.success("Simulated analysis started", { description: test?.suite });
    onClose();
    navigate(`/agents?run=${id}`);
  };

  return (
    <DialogContent className="max-w-xl">
      <DialogHeader>
        <DialogTitle>Start new analysis</DialogTitle>
        <DialogDescription>Run the full agent pipeline: Scout → Diagnosis → Fixer → Gatekeeper → SonarQube → PR → Proof Receipt.</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>Repository</Label>
            <Select
              className="w-full"
              value={repoId}
              onValueChange={(v) => {
                setRepoId(v);
                const t = allTests.find((x) => x.repoId === v && x.status !== "verified") ?? allTests.find((x) => x.repoId === v);
                setTestId(t?.id ?? "");
                if (t) setScenario(defaultScenarioFor(t));
              }}
              options={reposWithTests.map((r) => ({ value: r.id, label: r.name }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Branch</Label>
            <div className="flex h-8 items-center rounded-md border border-border bg-subtle px-2.5 font-mono text-[12px] text-ink-2">
              {allRepos.find((r) => r.id === repoId)?.selectedBranch}
            </div>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label>Flaky test</Label>
          <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-border p-1 scroll-thin">
            {tests.map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  setTestId(t.id);
                  setScenario(defaultScenarioFor(t));
                }}
                className={cn("flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left", t.id === testId ? "bg-accent-soft ring-1 ring-accent/30" : "hover:bg-subtle")}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[12px] text-ink">{t.suite}</span>
                  <span className="mt-0.5 flex items-center gap-3 text-[11px] text-ink-3">
                    <RootCauseTag cause={t.rootCause} short />
                    <span className="tabular">{((t.failures / t.executions) * 100).toFixed(1)}% flake rate</span>
                  </span>
                </span>
                <TestStatusBadge status={t.status} />
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label>Simulation scenario</Label>
          <div className="grid gap-1.5">
            {SCENARIOS.map((s) => (
              <label key={s.id} className={cn("flex cursor-pointer gap-2.5 rounded-md border px-3 py-2", scenario === s.id ? "border-accent/40 bg-accent-soft/50" : "border-border hover:bg-canvas")}>
                <input type="radio" name="scenario" className="mt-0.5 accent-[var(--color-accent)]" checked={scenario === s.id} onChange={() => setScenario(s.id)} />
                <span>
                  <span className="block text-[13px] font-medium text-ink">{s.label}</span>
                  <span className="block text-xs text-ink-3">{s.detail}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="text-[11px] text-ink-4">
            {settings.baselineRuns} baseline runs · {settings.minValidationRuns} validation runs per attempt · up to {settings.maxAttempts} attempts · this scenario uses {outcomes.length}
          </p>
        </div>
        <div className="flex gap-2.5 rounded-lg border border-accent/20 bg-accent-soft/60 px-3 py-2.5 text-xs text-accent-ink">
          <Sparkles className="mt-0.5 size-3.5 shrink-0" />
          <div>
            <b>Simulated execution.</b> Agents follow a scripted scenario in your browser — no code is executed, no AI model is called and no SonarQube scan or GitHub PR is created. Results are labelled SIMULATED.
            {health.isSuccess && health.data.runner.available ? null : (
              <span className="mt-1 flex items-center gap-1 text-accent-ink/80">
                <Info className="size-3" /> Live runs need the FlakeHunter backend runner ({health.isLoading ? "checking…" : "offline"}).
              </span>
            )}
          </div>
        </div>
        {busy && (
          <div className="flex items-center gap-2 rounded-md bg-warn-soft px-3 py-2 text-xs text-warn-ink">
            <AlertTriangle className="size-3.5" /> This test already has an active run. Starting will open it.
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!testId} onClick={start}>
          <Play className="fill-current" /> {busy ? "Open active run" : "Start simulated run"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
