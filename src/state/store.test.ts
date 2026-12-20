import { describe, expect, it } from "vitest";
import { actions, getState, tick } from "@/state/store";
import { fixVerdict } from "@/lib/verification";

function runToEnd(id: string) {
  let now = Date.now();
  for (let i = 0; i < 2000; i++) {
    const e = getState().executions.find((x) => x.id === id)!;
    if (e.status !== "running") return e;
    now += 350;
    tick(now);
  }
  throw new Error("run did not finish");
}

describe("store: live simulated run", () => {
  it("replays the flagship scenario and materializes a verified fix, PR and test status", () => {
    const before = getState();
    const id = actions.startAnalysis("t_ledger_currency", "verifies_after_feedback")!;
    expect(getState().tests.find((t) => t.id === "t_ledger_currency")!.status).toBe("investigating");
    const exec = runToEnd(id);
    expect(exec.status).toBe("completed");
    const s = getState();
    const fix = s.fixes.find((f) => f.executionId === id)!;
    expect(fixVerdict(fix)).toBe("verified");
    expect(fix.source).toBe("simulated");
    const pr = s.prs.find((p) => p.fixId === fix.id)!;
    expect(pr.url).toBeNull(); // never pretends to be a real GitHub PR
    expect(s.tests.find((t) => t.id === "t_ledger_currency")!.status).toBe("verified");
    expect(s.prs.length).toBe(before.prs.length + 1);
  });

  it("exhausting attempts yields NEEDS HUMAN REVIEW and no PR", () => {
    const prsBefore = getState().prs.length;
    const id = actions.startAnalysis("t_rate_limit", "exhausts_attempts")!;
    const exec = runToEnd(id);
    expect(exec.status).toBe("needs_review");
    expect(exec.attempts).toHaveLength(3);
    expect(getState().prs.length).toBe(prsBefore);
    expect(getState().tests.find((t) => t.id === "t_rate_limit")!.status).toBe("needs_review");
  });

  it("stop then resume from checkpoint completes the run", () => {
    const id = actions.startAnalysis("t_order_total", "verifies_first_try")!;
    for (let i = 0; i < 30; i++) tick(Date.now() + i * 350);
    actions.stop(id);
    expect(getState().executions.find((e) => e.id === id)!.status).toBe("stopped");
    actions.resumeFromCheckpoint(id);
    expect(runToEnd(id).status).toBe("completed");
  });
});
