import type { AgentId, RootCause, Severity, StageId, TestStatus } from "@/types";

export const ROOT_CAUSES: Record<RootCause, { label: string; short: string; description: string }> = {
  race_condition: { label: "Race Condition", short: "Race", description: "Concurrent operations complete in a nondeterministic order." },
  shared_state: { label: "Shared State", short: "Shared state", description: "State leaks between tests through module globals, singletons or caches." },
  timing: { label: "Timing Dependency", short: "Timing", description: "Assertions depend on wall-clock time, sleeps or timeouts." },
  network: { label: "Network Dependency", short: "Network", description: "Test performs real network I/O with variable latency or availability." },
  test_order: { label: "Test Order Dependency", short: "Order", description: "Outcome depends on which tests ran before it." },
  external_service: { label: "External Service Dependency", short: "External svc", description: "Relies on a third-party service, database or queue outside test control." },
  randomness: { label: "Randomness", short: "Random", description: "Unseeded random values produce inputs that occasionally violate assertions." },
};

export const ROOT_CAUSE_ORDER: RootCause[] = [
  "shared_state",
  "race_condition",
  "timing",
  "test_order",
  "network",
  "external_service",
  "randomness",
];

export const SEVERITY_META: Record<Severity, { label: string; tone: "bad" | "warn" | "info" | "neutral"; rank: number }> = {
  critical: { label: "Critical", tone: "bad", rank: 4 },
  high: { label: "High", tone: "warn", rank: 3 },
  medium: { label: "Medium", tone: "info", rank: 2 },
  low: { label: "Low", tone: "neutral", rank: 1 },
};

export const TEST_STATUS_META: Record<TestStatus, { label: string; tone: "bad" | "warn" | "ok" | "accent" | "neutral" | "info" }> = {
  detected: { label: "Detected", tone: "bad" },
  investigating: { label: "Investigating", tone: "accent" },
  fix_in_progress: { label: "Fix in progress", tone: "accent" },
  verified: { label: "Verified fix", tone: "ok" },
  needs_review: { label: "Needs human review", tone: "warn" },
  quarantined: { label: "Quarantined", tone: "neutral" },
};

export interface AgentMeta {
  id: AgentId;
  name: string;
  role: string;
  description: string;
}

export const AGENTS: AgentMeta[] = [
  { id: "scout", name: "Scout", role: "Detection", description: "Discovers flaky tests by executing suites repeatedly under randomized order and parallelism." },
  { id: "diagnosis", name: "Diagnosis", role: "Root cause", description: "Clusters failure signatures and correlates them with order, timing and shared resources." },
  { id: "fixer", name: "Fixer", role: "Repair", description: "Generates minimal, targeted patches and incorporates feedback from validation and quality analysis." },
  { id: "gatekeeper", name: "Gatekeeper", role: "Validation", description: "Re-executes the test and regression suite, and enforces the retry limit." },
  { id: "sonarqube", name: "SonarQube Quality", role: "Quality gate", description: "Analyzes the fix branch and returns failing Quality Gate findings to the Fixer." },
];

export const AGENT_BY_ID = Object.fromEntries(AGENTS.map((a) => [a.id, a])) as Record<AgentId, AgentMeta>;

export const STAGES: { id: StageId; label: string }[] = [
  { id: "scout", label: "Scout" },
  { id: "diagnosis", label: "Diagnosis" },
  { id: "fixer", label: "Fixer" },
  { id: "gatekeeper", label: "Gatekeeper" },
  { id: "sonarqube", label: "SonarQube" },
  { id: "pull_request", label: "GitHub PR" },
  { id: "receipt", label: "Proof Receipt" },
];

export const STAGE_LABEL = Object.fromEntries(STAGES.map((s) => [s.id, s.label])) as Record<StageId, string>;
