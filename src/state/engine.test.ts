import { describe, expect, it } from "vitest";
import { buildDemoData, DEMO_TEST_ID, runToCompletion } from "@/data/demo";
import { advance, createExecution, pause, recoverInterrupted, resume, resumeFromCheckpoint, stop, type EngineConfig } from "@/state/engine";
import { fixVerdict, verificationChecks } from "@/lib/verification";
import { materialize } from "@/state/results";
import type { Execution } from "@/types";

const config: EngineConfig = { baselineRuns: 100, validationRuns: 100, maxAttempts: 3, model: "test-model" };
const NOW = Date.UTC(2026, 11, 20, 12);

function demo() {
  const data = buildDemoData(NOW, config);
  const test = data.tests.find((t) => t.id === DEMO_TEST_ID)!;
  const repo = data.repos.find((r) => r.id === test.repoId)!;
  return { data, test, repo };
}

describe("demo scenario", () => {
  it("reproduces 7/100 baseline failures and 0/100 after the fix", () => {
    const { data } = demo();
    const fix = data.fixes.find((f) => f.testId === DEMO_TEST_ID)!;
    expect(fix.before).toEqual({ executions: 100, failures: 7 });
    expect(fix.after).toEqual({ executions: 100, failures: 0 });
    expect(fix.attempts).toHaveLength(2);
    expect(fix.attempts[0].outcome).toBe("quality_gate_failed");
    expect(fix.attempts[0].sonar?.qualityGate).toBe("ERROR");
    expect(fix.attempts[1].sonar?.qualityGate).toBe("OK");
    expect(fixVerdict(fix)).toBe("verified");
    expect(data.prs.find((p) => p.fixId === fix.id)?.number).toBe(42);
  });

  it("stops after the retry limit and marks the fix for human review", () => {
    const { data } = demo();
    const fix = data.fixes.find((f) => f.testId === "t_webhook_retry")!;
    expect(fix.attempts).toHaveLength(3);
    expect(fixVerdict(fix)).toBe("needs_review");
    expect(fix.prId).toBeNull();
    expect(data.tests.find((t) => t.id === "t_webhook_retry")!.status).toBe("needs_review");
  });
});

describe("verification rule", () => {
  it("never verifies when the quality gate failed, even with zero failures", () => {
    const { data } = demo();
    const fix = structuredClone(data.fixes.find((f) => f.testId === DEMO_TEST_ID)!);
    fix.attempts = fix.attempts.slice(0, 1); // only the attempt that failed the gate
    expect(fix.attempts[0].validation?.failures).toBe(0);
    expect(fixVerdict(fix)).not.toBe("verified");
    expect(verificationChecks(fix).find((c) => c.id === "quality-gate")?.passed).toBe(false);
  });

  it("never verifies with fewer validation runs than required", () => {
    const { data } = demo();
    const fix = structuredClone(data.fixes.find((f) => f.testId === DEMO_TEST_ID)!);
    fix.attempts[1].validation = { executions: 20, failures: 0 };
    expect(fixVerdict(fix)).not.toBe("verified");
  });
});

describe("checkpoint recovery", () => {
  function step(e: Execution, n: number, t0: number, ctx: ReturnType<typeof demo>) {
    let x = e;
    for (let i = 0; i < n; i++) x = advance(x, { test: ctx.test, repo: ctx.repo, config, now: t0 + i * 350 });
    return x;
  }

  it("survives serialization, interruption and resume with an identical result", () => {
    const ctx = demo();
    const uninterrupted = runToCompletion({ id: "ex_a", test: ctx.test, repo: ctx.repo, scenario: "verifies_after_feedback", config, startAt: NOW, tickMs: 350 });

    let e = createExecution({ id: "ex_b", test: ctx.test, repo: ctx.repo, scenario: "verifies_after_feedback", config, now: NOW });
    e = step(e, 40, NOW, ctx); // mid-way through the first fixer/gatekeeper stage
    expect(e.status).toBe("running");
    const cpCount = e.checkpoints.length;
    expect(cpCount).toBeGreaterThan(1);

    // Simulate a page reload: persist → parse → recover.
    const reloaded = recoverInterrupted(JSON.parse(JSON.stringify(e)) as Execution, NOW + 60_000);
    expect(reloaded.status).toBe("interrupted");

    let r = resumeFromCheckpoint(reloaded, NOW + 61_000);
    expect(r.status).toBe("running");
    expect(r.stepIndex).toBe(reloaded.checkpoints[cpCount - 1].stepIndex);
    expect(r.stepTick).toBe(0);

    let guard = 0;
    while (r.status === "running" && guard++ < 1000) r = advance(r, { test: ctx.test, repo: ctx.repo, config, now: NOW + 62_000 + guard * 350 });
    expect(r.status).toBe("completed");
    expect(r.counters).toEqual(uninterrupted.counters);
    expect(r.attempts.map((a) => a.outcome)).toEqual(uninterrupted.attempts.map((a) => a.outcome));

    const m = materialize({ exec: r, test: ctx.test, repo: ctx.repo, prNumber: 7, minValidationRuns: 100, model: "m", source: "simulated" });
    expect(fixVerdict(m.fix)).toBe("verified");
  });

  it("pauses, resumes in place, and stops with checkpoint retained", () => {
    const ctx = demo();
    let e = createExecution({ id: "ex_c", test: ctx.test, repo: ctx.repo, scenario: "verifies_first_try", config, now: NOW });
    e = step(e, 5, NOW, ctx);
    const paused = pause(e, NOW + 5000);
    expect(advance(paused, { test: ctx.test, repo: ctx.repo, config, now: NOW + 6000 })).toBe(paused);
    const resumed = resume(paused, NOW + 7000);
    expect(resumed.stepTick).toBe(e.stepTick);
    const stopped = stop(resumed, NOW + 8000);
    expect(stopped.status).toBe("stopped");
    expect(resumeFromCheckpoint(stopped, NOW + 9000).status).toBe("running");
  });
});
