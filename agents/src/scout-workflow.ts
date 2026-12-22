// The Scout agent as a durable Omega workflow.
//
//   in ──▶ rerun ──▶ out
//            ▲  │
//            └──┘  loop edge: until output.content.done == true, at most `plannedReruns` passes
//
// `rerun` is a tool step that runs the target repo's real test suite once. Each pass is one superstep, and the
// Omega workflow runner records an `after_superstep` checkpoint at the end of every superstep, so every completed
// rerun is a checkpoint. The checkpointer (createWorkflowCheckpointer over FileWorkflowRunStore, see main.ts) writes
// each one to disk with durability "sync" before the next rerun starts.
//
// The number of completed reruns lives in the workflow's declared `state` channel `completed`, not in process
// memory: the tool returns `omegaCommand.update.completed`, the runner reduces it into the channel at the superstep
// boundary (so it is part of the checkpoint), and the tool reads it back through `inputFrom: "state"`.
import { randomUUID } from "node:crypto";
import { tool } from "@future-agi/omega-sdk";
import { workflowLoopEdge } from "@future-agi/omega-core";
import { defineWorkflow, inputStep, outputStep, toolStep, workflowEdge } from "@future-agi/omega-core/framework";
import { appendRerun } from "./runlog.ts";
import { rerunSeed, seededShuffle } from "./shuffle.ts";
import { runTestsOnce } from "./test-runner.ts";

export const SCOUT_WORKFLOW_ID = "flakehunter-scout";
/** Most loop passes an Omega loop edge accepts (MAX_WORKFLOW_LOOP_PASSES in workflow-loop-graph.d.ts). */
export const MAX_RERUNS = 1000;

export interface ScoutRunContext {
  readonly runId: string;
  readonly plannedReruns: number;
  readonly targetDir: string;
  readonly testFiles: readonly string[];
  readonly timeoutMs: number;
  readonly logPath: string;
  readonly log: (message: string) => void;
}

export function createRerunTool(ctx: ScoutRunContext) {
  return tool({
    name: "scout_rerun",
    description: "Runs the target repo's test suite once in a seeded shuffled file order and appends per-test results to the run log.",
    inputSchema: { type: "object", properties: { completed: { type: "integer", minimum: 0 } }, required: ["completed"], additionalProperties: true },
    // The tool's result carries an omegaCommand state update; Omega honours it only for tools that declare this.
    returnsCommand: true,
    mutating: true,
    // Re-running a rerun after a crash is safe: the log is append-only and only committed attempts count (runlog.ts).
    annotations: { idempotent: true },
    execute: async (args: { completed: number }) => {
      const completed = args.completed;
      if (completed >= ctx.plannedReruns) {
        return { done: true, completed, rerun: completed, pass: 0, fail: 0, omegaCommand: { update: { completed } } };
      }
      const rerun = completed + 1;
      const seed = rerunSeed(ctx.runId, rerun);
      const order = seededShuffle(ctx.testFiles, seed);
      const attempt = randomUUID();
      const startedAt = new Date().toISOString();
      const result = await runTestsOnce({ targetDir: ctx.targetDir, files: order, timeoutMs: ctx.timeoutMs });
      const finishedAt = new Date().toISOString();
      await appendRerun(ctx.logPath, {
        runId: ctx.runId,
        rerun,
        attempt,
        seed,
        order,
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        startedAt,
        finishedAt,
        malformedLines: result.malformedLines,
        ...(result.results.length === 0 ? { stderrTail: result.stderrTail } : {}),
        results: result.results,
      });
      const failed = result.results.filter((r) => r.status === "fail");
      ctx.log(
        `rerun ${String(rerun).padStart(String(ctx.plannedReruns).length)}/${ctx.plannedReruns}  ` +
          `pass ${result.results.filter((r) => r.status === "pass").length}  fail ${failed.length}` +
          (result.timedOut ? "  TIMED OUT" : "") +
          (result.results.length === 0 ? `  NO RESULTS (exit ${result.exitCode})` : "") +
          (failed.length ? `  [${failed.map((f) => f.name).join("; ")}]` : ""),
      );
      return {
        done: rerun >= ctx.plannedReruns,
        completed: rerun,
        rerun,
        pass: result.results.filter((r) => r.status === "pass").length,
        fail: failed.length,
        omegaCommand: { update: { completed: rerun } },
      };
    },
  });
}

export function createScoutWorkflow(ctx: ScoutRunContext) {
  const rerunTool = createRerunTool(ctx);
  const workflow = defineWorkflow({
    id: SCOUT_WORKFLOW_ID,
    name: "FlakeHunter Scout",
    version: "1",
    description: "Reruns a test suite N times in shuffled order and records per-test pass/fail.",
    state: { channels: { completed: { reducer: "last", default: 0 } } },
    steps: [inputStep("in"), toolStep("rerun", rerunTool, { inputFrom: "state" }), outputStep("out")],
    edges: [
      workflowEdge("in", "rerun"),
      workflowLoopEdge("rerun", "rerun", { until: { path: "output.content.done", equals: true }, maxPasses: ctx.plannedReruns }),
      workflowEdge("rerun", "out"),
    ],
  });
  return { workflow, rerunTool };
}
