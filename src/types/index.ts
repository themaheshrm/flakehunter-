/**
 * FlakeHunter domain model.
 *
 * Every record carries a `source` so the UI can never present demo or
 * simulated data as if it came from a live integration.
 *   - "demo":      preloaded sample data, labelled DEMO DATA everywhere it appears
 *   - "simulated": produced by the in-browser simulation engine (scripted agents)
 *   - "live":      produced by a real backend / integration (GitHub, SonarQube, runners)
 */
export type DataSource = "demo" | "simulated" | "live";

export type RootCause =
  | "race_condition"
  | "shared_state"
  | "timing"
  | "network"
  | "test_order"
  | "external_service"
  | "randomness";

export type Severity = "critical" | "high" | "medium" | "low";

export type TestStatus =
  | "detected"
  | "investigating"
  | "fix_in_progress"
  | "verified"
  | "needs_review"
  | "quarantined";

export type RepoSource = "demo" | "github-public";

export type ScanStatus = "never" | "running" | "healthy" | "flaky_found" | "failed";

export interface Repository {
  id: string;
  owner: string;
  name: string;
  fullName: string;
  url: string;
  description: string;
  language: string;
  defaultBranch: string;
  branches: string[];
  selectedBranch: string;
  source: RepoSource;
  stars?: number;
  totalTests: number;
  flakyCount: number;
  /** 0–100, null until a scan has produced evidence. */
  healthScore: number | null;
  lastScanAt: string | null;
  lastScanStatus: ScanStatus;
  testFramework: string;
  addedAt: string;
}

export interface TestRun {
  index: number;
  outcome: "pass" | "fail";
  durationMs: number;
  at: string;
  /** Position of this test in the randomized execution order. */
  orderPosition: number;
  worker: string;
  /** Test that executed immediately before this one, when relevant. */
  precededBy?: string;
  error?: string;
}

export interface DailyPoint {
  date: string; // YYYY-MM-DD
  runs: number;
  failures: number;
}

export interface Evidence {
  kind: "statistic" | "pattern" | "log" | "correlation";
  title: string;
  detail: string;
  code?: string;
}

export interface TestDependency {
  name: string;
  relation: "shares_state" | "runs_before" | "imports" | "network" | "fixture";
  detail: string;
}

export interface FlakyTest {
  id: string;
  repoId: string;
  name: string;
  file: string;
  suite: string;
  rootCause: RootCause;
  /** Diagnosis confidence 0–1. */
  confidence: number;
  severity: Severity;
  status: TestStatus;
  executions: number;
  failures: number;
  firstDetectedAt: string;
  lastDetectedAt: string;
  errorSignature: string;
  history: DailyPoint[];
  recentRuns: TestRun[];
  evidence: Evidence[];
  dependencies: TestDependency[];
  source: DataSource;
}

export interface RunStats {
  executions: number;
  failures: number;
}

export interface FileChange {
  path: string;
  language: string;
  before: string;
  after: string;
}

export interface RegressionResult {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  durationMs: number;
}

export type QualityGateStatus = "OK" | "ERROR" | "NONE";
export type Rating = "A" | "B" | "C" | "D" | "E";

export interface SonarIssue {
  rule: string;
  severity: "BLOCKER" | "CRITICAL" | "MAJOR" | "MINOR" | "INFO";
  type: "BUG" | "VULNERABILITY" | "CODE_SMELL";
  message: string;
  file: string;
  line: number;
}

export interface SonarCondition {
  metric: string;
  comparator: "GT" | "LT";
  threshold: string;
  actual: string;
  status: "OK" | "ERROR";
}

export interface SonarAnalysis {
  source: DataSource;
  projectKey: string;
  branch: string;
  analyzedAt: string;
  qualityGate: QualityGateStatus;
  bugs: number;
  vulnerabilities: number;
  codeSmells: number;
  securityHotspots: number;
  reliability: Rating;
  security: Rating;
  maintainability: Rating;
  coverageOnNewCode: number | null;
  duplicationOnNewCode: number;
  conditions: SonarCondition[];
  newIssues: SonarIssue[];
}

export type AttemptOutcome = "pending" | "passed" | "tests_failed" | "regression_failed" | "quality_gate_failed";

export interface RepairAttempt {
  number: number;
  startedAt: string;
  durationMs: number;
  patchSummary: string;
  files: FileChange[];
  validation: RunStats | null;
  regression: RegressionResult | null;
  sonar: SonarAnalysis | null;
  outcome: AttemptOutcome;
  /** Findings fed back to the Fixer for the next attempt. */
  feedback?: string;
  costUsd: number;
  tokens: number;
}

export interface Fix {
  id: string;
  testId: string;
  repoId: string;
  executionId: string | null;
  rootCause: RootCause;
  diagnosisSummary: string;
  before: RunStats;
  /** Post-fix validation of the final attempt. */
  after: RunStats | null;
  attempts: RepairAttempt[];
  maxAttempts: number;
  minValidationRuns: number;
  prId: string | null;
  model: string;
  createdAt: string;
  completedAt: string | null;
  totalDurationMs: number;
  source: DataSource;
}

/** Derived, never stored: see lib/verification.ts */
export type FixVerdict = "verified" | "needs_review" | "in_progress" | "rejected";

export type PrStatus = "open" | "merged" | "closed" | "draft";

export interface PullRequest {
  id: string;
  repoId: string;
  fixId: string;
  number: number;
  title: string;
  branch: string;
  base: string;
  status: PrStatus;
  /** Only set for PRs that really exist on GitHub. */
  url: string | null;
  body: string;
  createdAt: string;
  source: DataSource;
}

export type AgentId = "scout" | "diagnosis" | "fixer" | "gatekeeper" | "sonarqube";
export type StageId = AgentId | "pull_request" | "receipt";

export type ExecutionStatus =
  | "running"
  | "paused"
  | "stopped"
  | "interrupted"
  | "completed"
  | "needs_review";

export interface LogEntry {
  at: string;
  agent: AgentId | "orchestrator";
  level: "info" | "success" | "warn" | "error";
  message: string;
}

export interface ExecutionCounters {
  baselineRuns: number;
  baselineFailures: number;
  validationRuns: number;
  validationFailures: number;
  regressionPassed: number;
  regressionTotal: number;
}

export interface Checkpoint {
  id: string;
  stepIndex: number;
  stage: StageId;
  attempt: number;
  label: string;
  savedAt: string;
  /** Serialized snapshot of the execution at the step boundary. */
  snapshot: ExecutionSnapshot;
}

/** One simulated execution of the target test inside an agent run. */
export interface SimRun {
  phase: "baseline" | "validation";
  attempt: number;
  outcome: "pass" | "fail";
}

export interface ExecutionSnapshot {
  stepIndex: number;
  attempt: number;
  counters: ExecutionCounters;
  costUsd: number;
  tokens: number;
  /** Attempts without patch file contents (kept on the execution itself). */
  attempts: RepairAttempt[];
  /** Compact run encoding: two chars per run, attempt digit (0 = baseline) + "p"/"f". */
  runs: string;
}

export interface Execution {
  id: string;
  mode: "simulated" | "live";
  repoId: string;
  testId: string;
  scenario: ScenarioKind;
  status: ExecutionStatus;
  stepIndex: number;
  /** Ticks elapsed inside the current step. */
  stepTick: number;
  attempt: number;
  maxAttempts: number;
  counters: ExecutionCounters;
  runs: SimRun[];
  attempts: RepairAttempt[];
  checkpoints: Checkpoint[];
  logs: LogEntry[];
  costUsd: number;
  tokens: number;
  startedAt: string;
  updatedAt: string;
  completedAt: string | null;
  /** Wall-clock milliseconds spent in "running" state. */
  activeMs: number;
  resultFixId: string | null;
  resultPrId: string | null;
  source: DataSource;
}

export type ScenarioKind = "verifies_after_feedback" | "verifies_first_try" | "exhausts_attempts";

export interface ActivityEvent {
  id: string;
  at: string;
  agent: AgentId | "github" | "system";
  title: string;
  detail: string;
  repoId: string | null;
  href?: string;
  tone: "neutral" | "ok" | "warn" | "bad" | "accent";
  source: DataSource;
}

export interface AppNotification {
  id: string;
  at: string;
  title: string;
  detail: string;
  href?: string;
  read: boolean;
  tone: "neutral" | "ok" | "warn" | "bad" | "accent";
}

export interface Settings {
  maxAttempts: number;
  minValidationRuns: number;
  baselineRuns: number;
  usdToInr: number;
  model: string;
  simulationSpeed: 1 | 2 | 4;
  autoOpenPr: boolean;
  qualityGateRequired: boolean;
}

export interface Preferences {
  activeRepoId: string | "all";
  demoMode: boolean;
  sidebarCollapsed: boolean;
  testTableSort: { key: string; dir: "asc" | "desc" };
}
