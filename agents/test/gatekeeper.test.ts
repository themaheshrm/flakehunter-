import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  achievedConfidence,
  backoffMs,
  decide,
  findRegressions,
  passByLuckProbability,
  requiredReruns,
  type SonarEvidence,
  type SuiteEvidence,
  type VerifyEvidence,
} from "../src/gatekeeper.ts";

describe("requiredReruns: N = ceil(ln(0.05) / ln(1 - p)), clamped to [20, 200]", () => {
  test("matches the formula where it is not clamped", () => {
    assert.equal(requiredReruns(0.08), 36); // ln(.05)/ln(.92) = 35.93
    assert.equal(requiredReruns(0.04), 74); // 73.38
    assert.equal(requiredReruns(0.135), 21); // 20.66
    for (const p of [0.02, 0.05, 0.1, 0.13]) {
      assert.equal(requiredReruns(p), Math.min(200, Math.max(20, Math.ceil(Math.log(0.05) / Math.log(1 - p)))));
    }
  });
  test("clamps to the minimum of 20 for very flaky tests", () => {
    assert.equal(requiredReruns(0.48), 20); // formula gives 5
    assert.equal(requiredReruns(0.14), 20); // 19.86 -> 20
    assert.equal(requiredReruns(0.9), 20);
  });
  test("clamps to the maximum of 200 for rarely failing tests", () => {
    assert.equal(requiredReruns(0.01), 200); // formula gives 299
    assert.equal(requiredReruns(0.001), 200);
  });
  test("edge cases: p <= 0 or not a number uses the maximum; p >= 1 the minimum", () => {
    assert.equal(requiredReruns(0), 200);
    assert.equal(requiredReruns(-0.1), 200);
    assert.equal(requiredReruns(Number.NaN), 200);
    assert.equal(requiredReruns(1), 20);
  });
  test("with N clean reruns, a test still flaky at rate p passes by luck less than 5% of the time", () => {
    for (const p of [0.015, 0.03, 0.08, 0.2, 0.48, 0.75]) {
      const n = requiredReruns(p);
      if (n < 200) assert.ok(passByLuckProbability(p, n) < 0.05, `p=${p} n=${n}`);
    }
  });
  test("the 200 cap is reported honestly: confidence falls below 95% for p = 1%", () => {
    assert.ok(achievedConfidence(0.01, 200) < 0.95);
    assert.equal(Number(achievedConfidence(0.01, 200).toFixed(3)), 0.866);
    assert.ok(achievedConfidence(0.48, 20) > 0.9999);
  });
});

const cleanVerify: VerifyEvidence = { planned: 20, runs: 20, failures: 0, missing: 0 };
const cleanSuite: SuiteEvidence = { exitCode: 1, tests: 13, regressions: [], knownFlakyFailures: ["test/report.test.js > report lists the users table"], missingTests: [] };
const sonarOk: SonarEvidence = { status: "OK", via: "pull_request", link: "https://sonarcloud.io/x" };

describe("decide", () => {
  test("VERIFIED only when reruns, suite and Sonar all pass", () => {
    assert.equal(decide({ verify: cleanVerify, suite: cleanSuite, sonar: sonarOk, attempt: 1, maxAttempts: 3 }).outcome, "VERIFIED");
  });
  test("a rerun failure goes back to the Fixer with the exact test output", () => {
    const verify: VerifyEvidence = { planned: 20, runs: 7, failures: 1, missing: 0, firstFailure: { rerun: 7, error: "Expected values to be strictly equal:\n\n6 !== 12", order: ["test/coupon.test.js", "test/pricing.test.js"] } };
    const d = decide({ verify, attempt: 1, maxAttempts: 3 });
    assert.equal(d.outcome, "RETRY");
    assert.deepEqual(d.failedChecks, ["reruns"]);
    assert.match(d.feedback!, /6 !== 12/);
    assert.match(d.feedback!, /rerun 7/);
    assert.match(d.feedback!, /coupon\.test\.js, test\/pricing/);
  });
  test("max 3 attempts: the third failure is NEEDS_HUMAN, with the evidence kept", () => {
    const verify: VerifyEvidence = { planned: 20, runs: 3, failures: 1, missing: 0, firstFailure: { rerun: 3, error: "boom", order: [] } };
    const d = decide({ verify, attempt: 3, maxAttempts: 3 });
    assert.equal(d.outcome, "NEEDS_HUMAN");
    assert.match(d.feedback!, /boom/);
  });
  test("a target test that went missing or was skipped is a failure, not a pass", () => {
    const d = decide({ verify: { planned: 20, runs: 1, failures: 0, missing: 1, firstFailure: { rerun: 1, error: null, order: [] } }, attempt: 1, maxAttempts: 3 });
    assert.equal(d.outcome, "RETRY");
    assert.match(d.feedback!, /not reported or skipped/);
  });
  test("fewer reruns than planned never passes", () => {
    assert.equal(decide({ verify: { planned: 20, runs: 19, failures: 0, missing: 0 }, attempt: 1, maxAttempts: 3 }).outcome, "RETRY");
  });
  test("suite regressions fail the gate with their messages", () => {
    const suite: SuiteEvidence = { exitCode: 1, tests: 13, regressions: [{ testId: "test/util.test.js > util > add sums two numbers", error: "4 !== 5" }], knownFlakyFailures: [], missingTests: [] };
    const d = decide({ verify: cleanVerify, suite, attempt: 2, maxAttempts: 3 });
    assert.equal(d.outcome, "RETRY");
    assert.deepEqual(d.failedChecks, ["suite"]);
    assert.match(d.feedback!, /add sums two numbers:\n4 !== 5/);
  });
  test("deleted tests fail the suite check", () => {
    const d = decide({ verify: cleanVerify, suite: { ...cleanSuite, missingTests: ["test/codes.test.js > generated code is numeric"] }, attempt: 1, maxAttempts: 3 });
    assert.equal(d.outcome, "RETRY");
    assert.match(d.feedback!, /Missing \(deleted or skipped\): test\/codes/);
  });
  test("a failed quality gate sends the Sonar issues back to the Fixer", () => {
    const sonar: SonarEvidence = {
      status: "ERROR",
      conditions: [{ metric: "new_code_smells", status: "ERROR", actual: "2", threshold: "0" }],
      issues: [{ rule: "javascript:S1481", severity: "MINOR", message: "Remove the declaration of the unused 'x' variable.", component: "target-repo/src/pricing.js", line: 14 }],
    };
    const d = decide({ verify: cleanVerify, suite: cleanSuite, sonar, attempt: 1, maxAttempts: 3 });
    assert.equal(d.outcome, "RETRY");
    assert.deepEqual(d.failedChecks, ["sonar"]);
    assert.match(d.feedback!, /S1481 target-repo\/src\/pricing\.js:14: Remove the declaration/);
    assert.match(d.feedback!, /new_code_smells: actual 2, threshold 0/);
  });
  test("Sonar unreachable is SONAR_UNAVAILABLE, never VERIFIED and never sent to the Fixer", () => {
    const d = decide({ verify: cleanVerify, suite: cleanSuite, sonar: { status: "SONAR_UNAVAILABLE", reason: "cannot reach https://sonarcloud.io" }, attempt: 1, maxAttempts: 3 });
    assert.equal(d.outcome, "SONAR_UNAVAILABLE");
    assert.match(d.feedback!, /cannot reach/);
  });
  test("refuses to decide a pass without the later evidence", () => {
    assert.throws(() => decide({ verify: cleanVerify, attempt: 1, maxAttempts: 3 }), /suite evidence is required/);
    assert.throws(() => decide({ verify: cleanVerify, suite: cleanSuite, attempt: 1, maxAttempts: 3 }), /sonar evidence is required/);
  });
});

describe("findRegressions", () => {
  const baseline = new Map([
    ["a > stable", 0],
    ["a > flaky other", 0.3],
    ["a > target", 0.48],
    ["a > gone", 0],
  ]);
  test("known-flaky failures are reported but not counted; new failures and the target count", () => {
    const s = findRegressions(
      baseline,
      [
        { testId: "a > stable", status: "fail", error: "e1" },
        { testId: "a > flaky other", status: "fail", error: "e2" },
        { testId: "a > target", status: "fail", error: "e3" },
        { testId: "a > brand new", status: "fail", error: "e4" },
      ],
      "a > target",
      1,
    );
    assert.deepEqual(s.regressions.map((r) => r.testId), ["a > stable", "a > target", "a > brand new"]);
    assert.deepEqual(s.knownFlakyFailures, ["a > flaky other"]);
    assert.deepEqual(s.missingTests, ["a > gone"]);
  });
  test("a skipped baseline test counts as missing", () => {
    const s = findRegressions(new Map([["x", 0]]), [{ testId: "x", status: "skip", error: null }], "t", 0);
    assert.deepEqual(s.missingTests, ["x"]);
  });
});

describe("backoffMs", () => {
  test("doubles per attempt, within [0.5, 1] of the raw value, and is capped", () => {
    assert.equal(backoffMs(0, 2000, 300_000, () => 1), 2000);
    assert.equal(backoffMs(3, 2000, 300_000, () => 1), 16_000);
    assert.equal(backoffMs(3, 2000, 300_000, () => 0), 8000);
    assert.equal(backoffMs(20, 2000, 300_000, () => 1), 300_000);
  });
});
