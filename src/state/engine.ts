/**
 * Scripted simulation engine for the agent pipeline.
 *
 * This is NOT a real agent runtime. It deterministically replays a scenario
 * (Scout → Diagnosis → Fixer ⇄ Gatekeeper ⇄ SonarQube → PR → Receipt) so the
 * product can be demonstrated without credentials. Everything it produces is
 * tagged `source: "simulated"`.
 *
 * The engine is a pure state machine: `advance()` takes an execution and returns
 * the next one. That keeps it serializable, so checkpoints can be written to
 * storage at every step boundary and an interrupted run can be restored from its
 * last checkpoint after a page reload (see `recoverInterrupted` / `resumeFromCheckpoint`).
 */
import type {
  AgentId,
  AttemptOutcome,
  Execution,
  ExecutionCounters,
  ExecutionSnapshot,
  FlakyTest,
  LogEntry,
  RepairAttempt,
  Repository,
  ScenarioKind,
  SimRun,
  SonarAnalysis,
  StageId,
} from "@/types";
import { patchFiles, patchTemplate } from "@/data/patches";
import { createRng, hashString } from "@/lib/rng";
import { ROOT_CAUSES } from "@/lib/domain";

export const TICK_MS = 350;
export const REGRESSION_SUITE_SIZE = 248;

export interface EngineConfig {
  baselineRuns: number;
  validationRuns: number;
  maxAttempts: number;
  model: string;
}

export interface EngineContext {
  test: FlakyTest;
  repo: Repository;
  config: EngineConfig;
  now: number;
  /** Simulated milliseconds represented by one tick (defaults to TICK_MS). */
  tickMs?: number;
}

export interface StepDef {
  stage: StageId;
  agent: AgentId | "orchestrator";
  attempt: number;
  label: string;
  ticks: number;
}

/** Outcome of each repair attempt for a scenario. */
export function scenarioOutcomes(scenario: ScenarioKind, maxAttempts: number): AttemptOutcome[] {
  switch (scenario) {
    case "verifies_first_try":
      return ["passed"];
    case "verifies_after_feedback":
      return maxAttempts >= 2 ? ["quality_gate_failed", "passed"] : ["quality_gate_failed"];
    case "exhausts_attempts": {
      const pattern: AttemptOutcome[] = ["tests_failed", "regression_failed", "tests_failed", "quality_gate_failed"];
      return Array.from({ length: maxAttempts }, (_, i) => pattern[i % pattern.length]);
    }
  }
}

export function scenarioSucceeds(scenario: ScenarioKind, maxAttempts: number) {
  const o = scenarioOutcomes(scenario, maxAttempts);
  return o[o.length - 1] === "passed";
}

export function defaultScenarioFor(test: FlakyTest): ScenarioKind {
  if (test.rootCause === "network" || test.rootCause === "external_service") return "exhausts_attempts";
  if (test.rootCause === "shared_state") return "verifies_after_feedback";
  return "verifies_first_try";
}

export function buildSteps(scenario: ScenarioKind, maxAttempts: number): StepDef[] {
  const steps: StepDef[] = [
    { stage: "scout", agent: "scout", attempt: 0, label: "Baseline executions", ticks: 20 },
    { stage: "diagnosis", agent: "diagnosis", attempt: 0, label: "Root cause analysis", ticks: 9 },
  ];
  const outcomes = scenarioOutcomes(scenario, maxAttempts);
  outcomes.forEach((outcome, i) => {
    const n = i + 1;
    steps.push({ stage: "fixer", agent: "fixer", attempt: n, label: `Generate patch (attempt ${n})`, ticks: 6 });
    steps.push({ stage: "gatekeeper", agent: "gatekeeper", attempt: n, label: `Validate patch (attempt ${n})`, ticks: 16 });
    if (outcome === "passed" || outcome === "quality_gate_failed") {
      steps.push({ stage: "sonarqube", agent: "sonarqube", attempt: n, label: `Quality analysis (attempt ${n})`, ticks: 6 });
    }
  });
  if (outcomes[outcomes.length - 1] === "passed") {
    steps.push({ stage: "pull_request", agent: "orchestrator", attempt: outcomes.length, label: "Open pull request", ticks: 4 });
    steps.push({ stage: "receipt", agent: "orchestrator", attempt: outcomes.length, label: "Generate proof receipt", ticks: 3 });
  }
  return steps;
}

const emptyCounters = (): ExecutionCounters => ({
  baselineRuns: 0,
  baselineFailures: 0,
  validationRuns: 0,
  validationFailures: 0,
  regressionPassed: 0,
  regressionTotal: 0,
});

export function encodeRuns(runs: SimRun[]): string {
  return runs.map((r) => `${r.phase === "baseline" ? 0 : r.attempt}${r.outcome === "fail" ? "f" : "p"}`).join("");
}

export function decodeRuns(s: string): SimRun[] {
  const out: SimRun[] = [];
  for (let i = 0; i + 1 < s.length; i += 2) {
    const attempt = Number(s[i]);
    out.push({ phase: attempt === 0 ? "baseline" : "validation", attempt, outcome: s[i + 1] === "f" ? "fail" : "pass" });
  }
  return out;
}

function snapshotOf(e: Execution): ExecutionSnapshot {
  return {
    stepIndex: e.stepIndex,
    attempt: e.attempt,
    counters: { ...e.counters },
    costUsd: e.costUsd,
    tokens: e.tokens,
    attempts: e.attempts.map((a) => ({ ...structuredClone({ ...a, files: [] }) })),
    runs: encodeRuns(e.runs),
  };
}

function withCheckpoint(e: Execution, steps: StepDef[], nowIso: string): Execution {
  const step = steps[e.stepIndex];
  const label = step ? `Before: ${step.label}` : "Run finished";
  const cp = {
    id: `cp_${e.id}_${e.stepIndex}_${e.checkpoints.length}`,
    stepIndex: e.stepIndex,
    stage: step?.stage ?? "receipt",
    attempt: e.attempt,
    label,
    savedAt: nowIso,
    snapshot: snapshotOf(e),
  };
  return { ...e, checkpoints: [...e.checkpoints, cp] };
}

export function createExecution(args: {
  id: string;
  test: FlakyTest;
  repo: Repository;
  scenario: ScenarioKind;
  config: EngineConfig;
  now: number;
}): Execution {
  const iso = new Date(args.now).toISOString();
  const base: Execution = {
    id: args.id,
    mode: "simulated",
    repoId: args.repo.id,
    testId: args.test.id,
    scenario: args.scenario,
    status: "running",
    stepIndex: 0,
    stepTick: 0,
    attempt: 0,
    maxAttempts: args.config.maxAttempts,
    counters: emptyCounters(),
    runs: [],
    attempts: [],
    checkpoints: [],
    logs: [
      {
        at: iso,
        agent: "orchestrator",
        level: "info",
        message: `Simulated run started for ${args.test.name} on ${args.repo.fullName}@${args.repo.selectedBranch}`,
      },
    ],
    costUsd: 0,
    tokens: 0,
    startedAt: iso,
    updatedAt: iso,
    completedAt: null,
    activeMs: 0,
    resultFixId: null,
    resultPrId: null,
    source: "simulated",
  };
  return withCheckpoint(base, buildSteps(args.scenario, args.config.maxAttempts), iso);
}

/** Deterministic set of run indexes that fail during the baseline. */
export function baselineFailureIndexes(test: FlakyTest, runs: number): Set<number> {
  const rate = test.executions > 0 ? test.failures / test.executions : 0.05;
  const count = Math.max(2, Math.round(rate * runs));
  const rng = createRng(hashString(test.id));
  const set = new Set<number>();
  while (set.size < Math.min(count, runs)) set.add(Math.floor(rng() * runs));
  return set;
}

function validationFailures(outcome: AttemptOutcome, attempt: number): number {
  if (outcome !== "tests_failed") return 0;
  return attempt === 1 ? 3 : 1;
}

function sonarFor(ctx: EngineContext, attempt: number, pass: boolean, iso: string): SonarAnalysis {
  const tpl = patchTemplate(ctx.test.rootCause);
  const files = patchFiles(ctx.test, "draft");
  const issueFile = files[Math.min(tpl.draftIssue.file, files.length - 1)];
  return {
    source: "simulated",
    projectKey: ctx.repo.fullName.replace("/", "_"),
    branch: `flakehunter/fix-${ctx.test.id}-a${attempt}`,
    analyzedAt: iso,
    qualityGate: pass ? "OK" : "ERROR",
    bugs: 0,
    vulnerabilities: 0,
    codeSmells: pass ? 0 : 1,
    securityHotspots: 0,
    reliability: "A",
    security: "A",
    maintainability: "A",
    coverageOnNewCode: pass ? 100 : 100,
    duplicationOnNewCode: 0,
    conditions: [
      { metric: "New issues", comparator: "GT", threshold: "0", actual: pass ? "0" : "1", status: pass ? "OK" : "ERROR" },
      { metric: "Coverage on new code", comparator: "LT", threshold: "80.0%", actual: "100.0%", status: "OK" },
      { metric: "Duplicated lines on new code", comparator: "GT", threshold: "3.0%", actual: "0.0%", status: "OK" },
      { metric: "Security hotspots reviewed", comparator: "LT", threshold: "100%", actual: "100%", status: "OK" },
    ],
    newIssues: pass
      ? []
      : [
          {
            rule: tpl.draftIssue.rule,
            severity: tpl.draftIssue.severity,
            type: "CODE_SMELL",
            message: tpl.draftIssue.message,
            file: issueFile.path,
            line: tpl.draftIssue.line,
          },
        ],
  };
}

function log(e: Execution, iso: string, agent: LogEntry["agent"], level: LogEntry["level"], message: string): Execution {
  return { ...e, logs: [...e.logs, { at: iso, agent, level, message }] };
}

function updateAttempt(e: Execution, n: number, patch: Partial<RepairAttempt>): Execution {
  return { ...e, attempts: e.attempts.map((a) => (a.number === n ? { ...a, ...patch } : a)) };
}

/** Advance a running execution by one tick. Non-running executions are returned unchanged. */
export function advance(exec: Execution, ctx: EngineContext): Execution {
  if (exec.status !== "running") return exec;
  const steps = buildSteps(exec.scenario, exec.maxAttempts);
  const step = steps[exec.stepIndex];
  if (!step) return exec;

  const iso = new Date(ctx.now).toISOString();
  const tick = exec.stepTick; // 0-based tick within step
  const last = tick === step.ticks - 1;
  const outcomes = scenarioOutcomes(exec.scenario, exec.maxAttempts);
  let e: Execution = { ...exec, stepTick: tick + 1, updatedAt: iso, activeMs: exec.activeMs + (ctx.tickMs ?? TICK_MS) };
  const rc = ROOT_CAUSES[ctx.test.rootCause];
  const tpl = patchTemplate(ctx.test.rootCause);

  switch (step.stage) {
    case "scout": {
      const total = ctx.config.baselineRuns;
      const failing = baselineFailureIndexes(ctx.test, total);
      if (tick === 0) e = log(e, iso, "scout", "info", `Executing ${ctx.test.name} ${total}× with randomized order (pytest-randomly / --sequence.shuffle) across 4 workers`);
      const from = Math.round((tick / step.ticks) * total);
      const to = Math.round(((tick + 1) / step.ticks) * total);
      const runs: SimRun[] = [];
      let fails = 0;
      for (let i = from; i < to; i++) {
        const fail = failing.has(i);
        if (fail) fails++;
        runs.push({ phase: "baseline", attempt: 0, outcome: fail ? "fail" : "pass" });
      }
      e = {
        ...e,
        runs: [...e.runs, ...runs],
        counters: { ...e.counters, baselineRuns: e.counters.baselineRuns + runs.length, baselineFailures: e.counters.baselineFailures + fails },
      };
      if (fails > 0) e = log(e, iso, "scout", "warn", `Run #${to}: intermittent failure — ${ctx.test.errorSignature}`);
      if (last) {
        const c = e.counters;
        e = log(e, iso, "scout", c.baselineFailures > 0 ? "warn" : "success", `Baseline complete: ${c.baselineFailures}/${c.baselineRuns} failed (${((c.baselineFailures / Math.max(1, c.baselineRuns)) * 100).toFixed(1)}% flake rate). Test classified as FLAKY.`);
      }
      break;
    }
    case "diagnosis": {
      const msgs: Record<number, string> = {
        0: `Clustering ${e.counters.baselineFailures} failure traces — 1 distinct signature`,
        3: "Correlating failures with execution order and worker assignment",
        5: ctx.test.evidence[0]?.detail ?? "Evaluating candidate causes",
        7: `Ruled out: ${(["timing", "network", "randomness"] as const).filter((r) => r !== ctx.test.rootCause).map((r) => ROOT_CAUSES[r].short.toLowerCase()).join(", ")}`,
      };
      if (msgs[tick]) e = log(e, iso, "diagnosis", "info", msgs[tick]);
      if (tick === 2) e = { ...e, costUsd: e.costUsd + 0.031, tokens: e.tokens + 9_400 };
      if (last) e = log(e, iso, "diagnosis", "success", `Root cause: ${rc.label} (confidence ${(ctx.test.confidence * 100).toFixed(0)}%). ${ctx.test.dependencies[0] ? `Implicated: ${ctx.test.dependencies[0].name}` : ""}`.trim());
      break;
    }
    case "fixer": {
      const n = step.attempt;
      const outcome = outcomes[n - 1];
      const isFinal = outcome === "passed";
      if (tick === 0) {
        const prev = e.attempts[n - 2];
        e = { ...e, attempt: n };
        e = log(e, iso, "fixer", "info", prev?.feedback ? `Attempt ${n}/${e.maxAttempts}: incorporating feedback — ${prev.feedback}` : `Attempt ${n}/${e.maxAttempts}: drafting minimal patch for ${rc.label.toLowerCase()}`);
      }
      if (last) {
        const cost = 0.058 + n * 0.007;
        const tokens = 18_200 + n * 2_100;
        const files = patchFiles(ctx.test, isFinal ? "final" : "draft");
        const attempt: RepairAttempt = {
          number: n,
          startedAt: iso,
          durationMs: step.ticks * (ctx.tickMs ?? TICK_MS),
          patchSummary: isFinal ? tpl.finalSummary : tpl.draftSummary,
          files,
          validation: null,
          regression: null,
          sonar: null,
          outcome: "pending",
          costUsd: cost,
          tokens,
        };
        e = { ...e, attempts: [...e.attempts.filter((a) => a.number !== n), attempt], costUsd: e.costUsd + cost, tokens: e.tokens + tokens };
        e = log(e, iso, "fixer", "success", `Patch generated: ${files.map((f) => f.path).join(", ")} — ${attempt.patchSummary}`);
      }
      break;
    }
    case "gatekeeper": {
      const n = step.attempt;
      const outcome = outcomes[n - 1];
      const total = ctx.config.validationRuns;
      const failTarget = validationFailures(outcome, n);
      if (tick === 0) {
        e = { ...e, counters: { ...e.counters, validationRuns: 0, validationFailures: 0, regressionPassed: 0, regressionTotal: 0 } };
        e = log(e, iso, "gatekeeper", "info", `Applying patch on branch flakehunter/fix-${ctx.test.id}-a${n}; executing ${total}× plus regression suite (${REGRESSION_SUITE_SIZE} tests)`);
      }
      const runTicks = step.ticks - 3;
      if (tick < runTicks) {
        const from = Math.round((tick / runTicks) * total);
        const to = Math.round(((tick + 1) / runTicks) * total);
        const failAt = new Set(Array.from({ length: failTarget }, (_, i) => Math.floor(((i + 1) * total) / (failTarget + 1))));
        const runs: SimRun[] = [];
        let fails = 0;
        for (let i = from; i < to; i++) {
          const fail = failAt.has(i);
          if (fail) fails++;
          runs.push({ phase: "validation", attempt: n, outcome: fail ? "fail" : "pass" });
        }
        e = {
          ...e,
          runs: [...e.runs, ...runs],
          counters: { ...e.counters, validationRuns: e.counters.validationRuns + runs.length, validationFailures: e.counters.validationFailures + fails },
        };
        if (fails) e = log(e, iso, "gatekeeper", "error", `Run #${to} failed after patch — ${ctx.test.errorSignature}`);
      } else {
        const regFailed = outcome === "regression_failed" ? 2 : 0;
        const doneFrac = (tick - runTicks + 1) / 3;
        e = { ...e, counters: { ...e.counters, regressionTotal: REGRESSION_SUITE_SIZE, regressionPassed: Math.round((REGRESSION_SUITE_SIZE - regFailed) * doneFrac) } };
      }
      if (last) {
        const regFailed = outcome === "regression_failed" ? 2 : 0;
        const validation = { executions: e.counters.validationRuns, failures: e.counters.validationFailures };
        const regression = { total: REGRESSION_SUITE_SIZE, passed: REGRESSION_SUITE_SIZE - regFailed, failed: regFailed, skipped: 0, durationMs: 41_200 + n * 900 };
        const patch: Partial<RepairAttempt> = { validation, regression };
        if (outcome === "tests_failed") {
          patch.outcome = "tests_failed";
          patch.feedback = `${validation.failures}/${validation.executions} post-fix runs still failed with "${ctx.test.errorSignature}"`;
        } else if (outcome === "regression_failed") {
          patch.outcome = "regression_failed";
          patch.feedback = `Regression: 2 tests failed (test_webhook_signature_header, test_retry_backoff_schedule)`;
        }
        e = updateAttempt(e, n, patch);
        if (outcome === "tests_failed") e = log(e, iso, "gatekeeper", "error", `Validation failed: ${validation.failures}/${validation.executions} failures. Returning to Fixer.`);
        else if (outcome === "regression_failed") e = log(e, iso, "gatekeeper", "error", `Target test stable (0/${validation.executions}) but regression suite failed: ${regFailed} tests broken by patch.`);
        else e = log(e, iso, "gatekeeper", "success", `Validation passed: 0/${validation.executions} failures; regression ${regression.passed}/${regression.total} passed.`);
        if (outcome === "tests_failed" || outcome === "regression_failed") e = afterFailedAttempt(e, n, iso);
      }
      break;
    }
    case "sonarqube": {
      const n = step.attempt;
      const outcome = outcomes[n - 1];
      if (tick === 0) e = log(e, iso, "sonarqube", "info", `Analyzing branch flakehunter/fix-${ctx.test.id}-a${n} (simulated scanner)`);
      if (last) {
        const pass = outcome === "passed";
        const sonar = sonarFor(ctx, n, pass, iso);
        const patch: Partial<RepairAttempt> = { sonar, outcome: pass ? "passed" : "quality_gate_failed" };
        if (!pass) patch.feedback = `SonarQube ${sonar.newIssues[0].rule}: ${sonar.newIssues[0].message} (${sonar.newIssues[0].file}:${sonar.newIssues[0].line})`;
        e = updateAttempt(e, n, patch);
        if (pass) e = log(e, iso, "sonarqube", "success", "Quality Gate OK — 0 new issues, reliability A, security A, maintainability A");
        else {
          e = log(e, iso, "sonarqube", "error", `Quality Gate ERROR — 1 new issue: ${sonar.newIssues[0].message}. Findings returned to Fixer.`);
          e = afterFailedAttempt(e, n, iso);
        }
      }
      break;
    }
    case "pull_request": {
      if (tick === 0) e = log(e, iso, "orchestrator", "info", "Preparing pull request with validation evidence (demo record — GitHub not connected)");
      if (last) e = log(e, iso, "orchestrator", "success", "Pull request record created");
      break;
    }
    case "receipt": {
      if (last) e = log(e, iso, "orchestrator", "success", "Proof receipt generated");
      break;
    }
  }

  if (e.status !== "running") return e;

  if (last) {
    e = { ...e, stepIndex: e.stepIndex + 1, stepTick: 0 };
    if (e.stepIndex >= steps.length) {
      const succeeded = outcomes[outcomes.length - 1] === "passed";
      e = { ...e, status: succeeded ? "completed" : "needs_review", completedAt: iso };
      if (!succeeded) {
        e = log(e, iso, "gatekeeper", "warn", `Retry limit reached (${e.maxAttempts} attempts). Automated repair stopped — marked NEEDS HUMAN REVIEW. Logs and evidence preserved.`);
      }
    }
    e = withCheckpoint(e, steps, iso);
  }
  return e;
}

function afterFailedAttempt(e: Execution, n: number, iso: string): Execution {
  if (n < e.maxAttempts) {
    return log(e, iso, "gatekeeper", "warn", `Attempt ${n}/${e.maxAttempts} rejected — retrying with feedback`);
  }
  return e;
}

/* ---------- lifecycle controls ---------- */

export function pause(e: Execution, now: number): Execution {
  if (e.status !== "running") return e;
  const iso = new Date(now).toISOString();
  return log({ ...e, status: "paused", updatedAt: iso }, iso, "orchestrator", "info", "Execution paused by user");
}

export function resume(e: Execution, now: number): Execution {
  if (e.status !== "paused") return e;
  const iso = new Date(now).toISOString();
  return log({ ...e, status: "running", updatedAt: iso }, iso, "orchestrator", "info", "Execution resumed");
}

export function stop(e: Execution, now: number): Execution {
  if (e.status !== "running" && e.status !== "paused") return e;
  const iso = new Date(now).toISOString();
  return log({ ...e, status: "stopped", updatedAt: iso }, iso, "orchestrator", "warn", "Execution stopped by user. Last checkpoint retained.");
}

export function canResumeFromCheckpoint(e: Execution) {
  return (e.status === "stopped" || e.status === "interrupted") && e.checkpoints.length > 0;
}

/** Restore the execution to its latest checkpoint and continue running. */
export function resumeFromCheckpoint(e: Execution, now: number, checkpointId?: string): Execution {
  if (!canResumeFromCheckpoint(e)) return e;
  const cp = checkpointId ? e.checkpoints.find((c) => c.id === checkpointId) : e.checkpoints[e.checkpoints.length - 1];
  if (!cp) return e;
  const iso = new Date(now).toISOString();
  const s = cp.snapshot;
  const restored: Execution = {
    ...e,
    status: "running",
    stepIndex: s.stepIndex,
    stepTick: 0,
    attempt: s.attempt,
    counters: { ...s.counters },
    costUsd: s.costUsd,
    tokens: s.tokens,
    // Patch text is not duplicated into snapshots; take it from the attempt record.
    attempts: s.attempts.map((a) => ({ ...structuredClone(a), files: e.attempts.find((x) => x.number === a.number)?.files ?? [] })),
    runs: decodeRuns(s.runs),
    // Drop checkpoints newer than the restored one.
    checkpoints: e.checkpoints.slice(0, e.checkpoints.indexOf(cp) + 1),
    updatedAt: iso,
  };
  return log(restored, iso, "orchestrator", "info", `Restored from checkpoint "${cp.label}" saved ${new Date(cp.savedAt).toLocaleTimeString()} — partial work after it was discarded`);
}

/**
 * Called once when persisted state is loaded. A run that was "running" when the
 * page closed cannot have continued, so it is marked interrupted.
 */
export function recoverInterrupted(e: Execution, now: number): Execution {
  if (e.status !== "running") return e;
  const iso = new Date(now).toISOString();
  return log({ ...e, status: "interrupted", updatedAt: iso }, iso, "orchestrator", "warn", "Session ended while running — execution interrupted. Resume from the last checkpoint to continue.");
}

export function currentStep(e: Execution): StepDef | undefined {
  return buildSteps(e.scenario, e.maxAttempts)[e.stepIndex];
}

export function progressOf(e: Execution) {
  const steps = buildSteps(e.scenario, e.maxAttempts);
  const total = steps.reduce((s, x) => s + x.ticks, 0);
  const done = steps.slice(0, e.stepIndex).reduce((s, x) => s + x.ticks, 0) + e.stepTick;
  return Math.min(1, done / total);
}

export function stepProgress(e: Execution) {
  const step = currentStep(e);
  if (!step) return 1;
  return e.stepTick / step.ticks;
}
