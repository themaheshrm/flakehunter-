// Gatekeeper: deterministic. No LLM is involved in anything here. Pure functions; tested in test/gatekeeper.test.ts.

export const TARGET_CONFIDENCE = 0.95;
export const MIN_VERIFY_RERUNS = 20;
export const MAX_VERIFY_RERUNS = 200;

/**
 * Reruns needed so that a test that is still flaky at rate `p` has less than a 5% chance of passing all of them by
 * luck: N = ceil(ln(0.05) / ln(1 - p)), clamped to [min, max]. With p <= 0 there is no evidence of flakiness to
 * size against, so the maximum is used; with p >= 1 every run fails and the minimum suffices.
 */
export function requiredReruns(p: number, min = MIN_VERIFY_RERUNS, max = MAX_VERIFY_RERUNS): number {
  if (!(p > 0)) return max;
  if (p >= 1) return min;
  const n = Math.ceil(Math.log(1 - TARGET_CONFIDENCE) / Math.log(1 - p));
  return Math.min(max, Math.max(min, n));
}

/** Chance that a test still flaky at rate `p` passes `m` independent reruns: (1 - p)^m. */
export function passByLuckProbability(p: number, m: number): number {
  if (p <= 0) return 1;
  if (p >= 1) return m > 0 ? 0 : 1;
  return Math.pow(1 - p, m);
}

/** The confidence actually reached by `m` clean reruns: 1 - (1 - p)^m. Below 0.95 only when N hit the 200 cap. */
export function achievedConfidence(p: number, m: number): number {
  return 1 - passByLuckProbability(p, m);
}

export interface VerifyEvidence {
  readonly planned: number;
  readonly runs: number;
  readonly failures: number;
  /** Reruns in which the target test was not reported, or was skipped: a fix may not make the test disappear. */
  readonly missing: number;
  /** The first failing (or missing) rerun, with the runner's exact output. */
  readonly firstFailure?: { readonly rerun: number; readonly error: string | null; readonly order: readonly string[] };
}

export interface SuiteTestResult {
  readonly testId: string;
  readonly status: "pass" | "fail" | "skip";
  readonly error: string | null;
}

export interface SuiteEvidence {
  readonly exitCode: number | null;
  readonly tests: number;
  /** Failures of tests that never failed in Scout's baseline, or of the target test itself. */
  readonly regressions: readonly { readonly testId: string; readonly error: string | null }[];
  /** Failures of other tests Scout already saw fail (known flaky): reported, not counted against the fix. */
  readonly knownFlakyFailures: readonly string[];
  /** Baseline tests that no longer run (deleted or skipped). Counted as regressions. */
  readonly missingTests: readonly string[];
}

/**
 * Compares one full-suite run with Scout's baseline failure rates. A failure is a regression unless the test was
 * already failing sometimes in the baseline (and is not the target). A baseline test that is missing or skipped now
 * is a regression too: removing tests must not look like a fix.
 */
export function findRegressions(baseline: ReadonlyMap<string, number>, results: readonly SuiteTestResult[], targetTestId: string, exitCode: number | null): SuiteEvidence {
  const regressions: { testId: string; error: string | null }[] = [];
  const knownFlakyFailures: string[] = [];
  const ran = new Set<string>();
  for (const r of results) {
    if (r.status !== "skip") ran.add(r.testId);
    if (r.status !== "fail") continue;
    const rate = baseline.get(r.testId);
    if (r.testId !== targetTestId && rate !== undefined && rate > 0) knownFlakyFailures.push(r.testId);
    else regressions.push({ testId: r.testId, error: r.error });
  }
  const missingTests = [...baseline.keys()].filter((id) => !ran.has(id)).sort();
  return { exitCode, tests: results.length, regressions, knownFlakyFailures, missingTests };
}

export type SonarStatus = "OK" | "ERROR" | "SONAR_UNAVAILABLE";

export interface SonarEvidence {
  readonly status: SonarStatus;
  readonly via?: "branch" | "pull_request";
  readonly link?: string;
  readonly reason?: string;
  readonly conditions?: readonly { readonly metric: string; readonly status: string; readonly actual?: string; readonly threshold?: string }[];
  readonly issues?: readonly { readonly rule: string; readonly severity: string; readonly message: string; readonly component: string; readonly line?: number }[];
}

export type GateOutcome = "VERIFIED" | "RETRY" | "NEEDS_HUMAN" | "SONAR_UNAVAILABLE";

export interface GateDecision {
  readonly outcome: GateOutcome;
  readonly failedChecks: readonly ("reruns" | "suite" | "sonar")[];
  /** Exactly what failed, for the Fixer's next attempt (or the human). Null when nothing failed. */
  readonly feedback: string | null;
}

const cap = (s: string, n = 4000) => (s.length > n ? `${s.slice(0, n)}\n...[truncated]` : s);

export function verifyPassed(v: VerifyEvidence): boolean {
  return v.runs >= v.planned && v.failures === 0 && v.missing === 0;
}

export function suitePassed(s: SuiteEvidence): boolean {
  return s.regressions.length === 0 && s.missingTests.length === 0;
}

/**
 * VERIFIED only when the reruns, the suite and the Sonar quality gate all pass. A failed test check or a failed
 * quality gate goes back to the Fixer (RETRY) while attempts remain, then NEEDS_HUMAN. Sonar being unreachable is
 * not a code problem, so it is not retried by the Fixer: the result is SONAR_UNAVAILABLE, never a pass.
 * Checks that were not run (later stages after an earlier failure) are passed as undefined.
 */
export function decide(input: { verify: VerifyEvidence; suite?: SuiteEvidence; sonar?: SonarEvidence; attempt: number; maxAttempts: number }): GateDecision {
  const { verify, suite, sonar, attempt, maxAttempts } = input;
  const failed: ("reruns" | "suite" | "sonar")[] = [];
  const notes: string[] = [];

  if (!verifyPassed(verify)) {
    failed.push("reruns");
    const f = verify.firstFailure;
    notes.push(
      `Verification reruns: ${verify.failures} failed and ${verify.missing} missing out of ${verify.runs} run (planned ${verify.planned}).` +
        (f ? `\nFirst failure in rerun ${f.rerun} (file order: ${f.order.join(", ")}):\n${f.error ?? "(test not reported or skipped)"}` : ""),
    );
  } else if (!suite) {
    throw new Error("decide: suite evidence is required once the reruns pass");
  } else if (!suitePassed(suite)) {
    failed.push("suite");
    notes.push(
      `Full suite run: ${suite.regressions.length} regression(s), ${suite.missingTests.length} missing test(s).` +
        suite.regressions.map((r) => `\n- ${r.testId}:\n${r.error ?? "(no message)"}`).join("") +
        (suite.missingTests.length ? `\nMissing (deleted or skipped): ${suite.missingTests.join(", ")}` : ""),
    );
  } else if (!sonar) {
    throw new Error("decide: sonar evidence is required once the reruns and suite pass");
  } else if (sonar.status === "ERROR") {
    failed.push("sonar");
    notes.push(
      "SonarQube Cloud quality gate: ERROR." +
        (sonar.conditions ?? []).filter((c) => c.status === "ERROR").map((c) => `\n- condition ${c.metric}: actual ${c.actual ?? "?"}, threshold ${c.threshold ?? "?"}`).join("") +
        (sonar.issues ?? []).map((i) => `\n- [${i.severity}] ${i.rule} ${i.component}${i.line ? `:${i.line}` : ""}: ${i.message}`).join(""),
    );
  } else if (sonar.status === "SONAR_UNAVAILABLE") {
    return { outcome: "SONAR_UNAVAILABLE", failedChecks: [], feedback: `SonarQube Cloud could not be checked: ${sonar.reason ?? "unknown reason"}` };
  } else {
    return { outcome: "VERIFIED", failedChecks: [], feedback: null };
  }
  return { outcome: attempt < maxAttempts ? "RETRY" : "NEEDS_HUMAN", failedChecks: failed, feedback: cap(notes.join("\n")) };
}

/** Exponential backoff with jitter for LLM retries: base * 2^attempt, capped, scaled by a random factor in [0.5, 1]. */
export function backoffMs(attempt: number, baseMs = 2000, capMs = 300_000, random: () => number = Math.random): number {
  const raw = Math.min(capMs, baseMs * Math.pow(2, Math.max(0, attempt)));
  return Math.round(raw * (0.5 + random() * 0.5));
}
