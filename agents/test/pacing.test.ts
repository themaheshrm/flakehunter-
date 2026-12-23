import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { idleWaitMs, minPassMs, nextPassAt, PACED_PASSES, verifiedPr } from "../src/pacing.ts";
import { MAX_TICKS } from "../src/night-shift.ts";

describe("pacing math", () => {
  test("a pass is at least hours*3600/950 seconds", () => {
    assert.equal(minPassMs(7), Math.ceil((7 * 3_600_000) / 950)); // 26,527 ms
    assert.equal(minPassMs(7), 26_527);
    assert.equal(minPassMs(1), 3_790);
    assert.equal(minPassMs(0), 0);
    assert.equal(minPassMs(-1), 0);
    assert.equal(minPassMs(Number.NaN), 0);
  });

  test("950 paced passes cover the whole shift and fit in the 1000-pass loop limit", () => {
    assert.ok(PACED_PASSES < MAX_TICKS);
    for (const hours of [0.25, 1, 2.5, 7, 12]) {
      assert.ok(minPassMs(hours) * PACED_PASSES >= hours * 3_600_000, `${hours} h`);
    }
  });

  test("last night's failure: 10 s idle cycles now stretch 1000 passes past 7 hours", () => {
    const hours = 7;
    const deadline = hours * 3_600_000;
    let now = 0;
    let next: number | undefined;
    let passes = 0;
    while (now < deadline && passes < MAX_TICKS) {
      now += idleWaitMs(now, next, deadline);
      if (now >= deadline) break;
      const start = now;
      next = nextPassAt(start, minPassMs(hours), deadline);
      now += 10_000; // each idle cycle (Scout only) took ~10 s
      passes++;
    }
    assert.ok(now >= deadline, `stopped at ${(now / 3_600_000).toFixed(2)} h after ${passes} passes`);
    assert.ok(passes <= PACED_PASSES + 1);
  });

  test("next pass time is capped at the deadline", () => {
    assert.equal(nextPassAt(1_000, 500, 10_000), 1_500);
    assert.equal(nextPassAt(9_800, 500, 10_000), 10_000);
    assert.equal(nextPassAt(1_000, -5, 10_000), 1_000);
  });

  test("idle wait: remaining time, zero when due, never past the deadline", () => {
    assert.equal(idleWaitMs(1_000, undefined, 10_000), 0);
    assert.equal(idleWaitMs(1_000, 4_000, 10_000), 3_000);
    assert.equal(idleWaitMs(5_000, 4_000, 10_000), 0);
    assert.equal(idleWaitMs(9_000, 20_000, 10_000), 1_000);
    assert.equal(idleWaitMs(1_000, Number.NaN, 10_000), 0);
  });

  test("a pass that works longer than the minimum needs no idle", () => {
    const next = nextPassAt(0, 26_527, 1e9);
    assert.equal(idleWaitMs(60_000, next, 1e9), 0);
  });
});

describe("fix pending in PR", () => {
  const pr = { number: 4, url: "https://github.com/o/r/pull/4" };
  test("only a VERIFIED receipt with a PR and branch counts", () => {
    assert.deepEqual(verifiedPr({ status: "VERIFIED", fix: { branch: "flakehunter/x", pullRequest: pr } }), { ...pr, branch: "flakehunter/x" });
    assert.equal(verifiedPr({ status: "NEEDS_HUMAN", fix: { branch: "flakehunter/x", pullRequest: pr } }), undefined);
    assert.equal(verifiedPr({ status: "SONAR_UNAVAILABLE", fix: { branch: "flakehunter/x", pullRequest: null } }), undefined);
    assert.equal(verifiedPr({ status: "VERIFIED", fix: { branch: null, pullRequest: pr } }), undefined);
    assert.equal(verifiedPr(undefined), undefined);
  });
});
