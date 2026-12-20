"""Server-side port of src/lib/verification.ts. A fix is VERIFIED only if every check passes."""

from dataclasses import dataclass


@dataclass(frozen=True)
class AttemptEvidence:
    validation_runs: int | None
    validation_failures: int | None
    regression_passed: int | None
    regression_failed: int | None
    quality_gate: str | None  # "OK" | "ERROR" | None


def verdict(*, baseline_runs: int, baseline_failures: int, last: AttemptEvidence | None, attempts: int, max_attempts: int,
            min_validation_runs: int = 100, completed: bool = True, quality_gate_required: bool = True) -> str:
    checks = [
        baseline_runs > 0 and baseline_failures > 0,
        last is not None and (last.validation_runs or 0) >= min_validation_runs,
        last is not None and (last.validation_runs or 0) > 0 and last.validation_failures == 0,
        last is not None and last.regression_failed == 0 and (last.regression_passed or 0) > 0,
    ]
    if quality_gate_required:
        checks.append(last is not None and last.quality_gate == "OK")
    if all(checks):
        return "verified"
    if completed and attempts >= max_attempts:
        return "needs_review"
    return "rejected" if completed else "in_progress"
