import type { Fix, FixVerdict, RepairAttempt } from "@/types";

export interface VerificationCheck {
  id: string;
  label: string;
  passed: boolean | null; // null = not yet evaluated
  detail: string;
}

export function latestAttempt(fix: Fix): RepairAttempt | undefined {
  return fix.attempts[fix.attempts.length - 1];
}

/**
 * The single source of truth for whether a fix may be called VERIFIED.
 * A verdict is computed from evidence — it is never stored as a label —
 * so the UI cannot show VERIFIED unless every validation step really passed.
 */
export function verificationChecks(fix: Fix, opts: { qualityGateRequired?: boolean } = {}): VerificationCheck[] {
  const qgRequired = opts.qualityGateRequired ?? true;
  const a = latestAttempt(fix);
  const v = a?.validation ?? null;
  const r = a?.regression ?? null;
  const s = a?.sonar ?? null;

  const checks: VerificationCheck[] = [
    {
      id: "baseline",
      label: "Flakiness reproduced on baseline",
      passed: fix.before.executions > 0 ? fix.before.failures > 0 : null,
      detail: `${fix.before.failures} failures in ${fix.before.executions} baseline executions`,
    },
    {
      id: "runs",
      label: `At least ${fix.minValidationRuns} post-fix executions`,
      passed: v ? v.executions >= fix.minValidationRuns : null,
      detail: v ? `${v.executions} executions completed` : "Validation not run",
    },
    {
      id: "zero-failures",
      label: "Zero failures after patch",
      passed: v ? v.executions > 0 && v.failures === 0 : null,
      detail: v ? `${v.failures} failures observed` : "Validation not run",
    },
    {
      id: "regression",
      label: "Regression suite passes",
      passed: r ? r.failed === 0 && r.passed > 0 : null,
      detail: r ? `${r.passed}/${r.total} passed, ${r.failed} failed` : "Regression suite not run",
    },
  ];
  if (qgRequired) {
    checks.push({
      id: "quality-gate",
      label: "SonarQube Quality Gate passes",
      passed: s ? s.qualityGate === "OK" : null,
      detail: s ? `Quality Gate ${s.qualityGate}${s.source !== "live" ? " (simulated analysis)" : ""}` : "Analysis not run",
    });
  }
  return checks;
}

export function fixVerdict(fix: Fix, opts: { qualityGateRequired?: boolean } = {}): FixVerdict {
  const checks = verificationChecks(fix, opts);
  if (checks.every((c) => c.passed === true)) return "verified";
  if (fix.attempts.length >= fix.maxAttempts && fix.completedAt) return "needs_review";
  if (fix.completedAt) return "rejected";
  return "in_progress";
}
