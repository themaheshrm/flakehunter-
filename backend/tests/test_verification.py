from app.verification import AttemptEvidence, verdict

GOOD = AttemptEvidence(validation_runs=100, validation_failures=0, regression_passed=248, regression_failed=0, quality_gate="OK")


def test_verified_only_when_all_checks_pass():
    assert verdict(baseline_runs=100, baseline_failures=7, last=GOOD, attempts=2, max_attempts=3) == "verified"


def test_quality_gate_failure_blocks_verification():
    bad = AttemptEvidence(100, 0, 248, 0, "ERROR")
    assert verdict(baseline_runs=100, baseline_failures=7, last=bad, attempts=1, max_attempts=3) == "rejected"


def test_too_few_runs_blocks_verification():
    few = AttemptEvidence(20, 0, 248, 0, "OK")
    assert verdict(baseline_runs=100, baseline_failures=7, last=few, attempts=1, max_attempts=3) != "verified"


def test_retry_limit_needs_review():
    flaky = AttemptEvidence(100, 1, 248, 0, None)
    assert verdict(baseline_runs=100, baseline_failures=7, last=flaky, attempts=3, max_attempts=3) == "needs_review"
