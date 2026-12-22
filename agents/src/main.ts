// `npm start`: run (or resume) the Scout agent.
//
//   npm start                    resume the active run if there is one, else start a new run
//   npm start -- --runs 20       rerun count for a NEW run (default: scout.config.json, then 50)
//   npm start -- --new           abandon the active run pointer and start a new run
//
// Durable state is Omega's: the checkpointer writes every checkpoint to a FileWorkflowRunStore, and a run is
// continued by calling app.runWorkflow again with the same threadId. runs/active-run.json only remembers which
// thread (run id) to continue.
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createOmega } from "@future-agi/omega-sdk";
import { createWorkflowCheckpointer, FileWorkflowRunStore } from "@future-agi/omega-core";
import { readLog } from "./runlog.ts";
import { createScoutWorkflow, MAX_RERUNS } from "./scout-workflow.ts";
import { summarize, type RunSummary } from "./summary.ts";
import { discoverTestFiles } from "./test-runner.ts";

const AGENTS_DIR = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const RUNS_DIR = path.join(AGENTS_DIR, "runs");
const ACTIVE_POINTER = path.join(RUNS_DIR, "active-run.json");

interface ScoutConfig {
  readonly reruns: number;
  readonly targetDir: string;
  readonly testDir: string;
  readonly timeoutMs: number;
}

interface ActiveRun {
  readonly runId: string;
  readonly plannedReruns: number;
  readonly createdAt: string;
}

const log = (message: string) => console.log(`[scout] ${message}`);

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function checkReruns(value: unknown, source: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_RERUNS) throw new Error(`${source}: reruns must be a whole number from 1 to ${MAX_RERUNS}, got ${String(value)}`);
  return n;
}

async function loadConfig(): Promise<ScoutConfig> {
  const file = path.join(AGENTS_DIR, "scout.config.json");
  const raw = (await readJson<Partial<ScoutConfig>>(file)) ?? {};
  return {
    reruns: checkReruns(raw.reruns ?? 50, "scout.config.json"),
    targetDir: path.resolve(AGENTS_DIR, raw.targetDir ?? "../target-repo"),
    testDir: raw.testDir ?? "test",
    timeoutMs: raw.timeoutMs ?? 60_000,
  };
}

function newRunId(): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
  return `run-${stamp}-${randomBytes(2).toString("hex")}`;
}

/**
 * Omega's FileWorkflowRunStore takes a lock by renaming a file; OneDrive's sync intermittently blocks such renames
 * (EPERM), and this project lives under OneDrive. So the store defaults to a folder outside it. OMEGA_STORE_DIR overrides.
 */
function storeDir(): string {
  return process.env.OMEGA_STORE_DIR ? path.resolve(process.env.OMEGA_STORE_DIR) : path.join(os.homedir(), ".flakehunter", "omega-store");
}

function printSummary(summary: RunSummary): void {
  log(`summary: ${summary.completedReruns}/${summary.plannedReruns} reruns, ${summary.totals.tests} tests, ${summary.totals.flaky} flaky, ${summary.totals.failing} always failing, ${summary.totals.stable} stable`);
  const width = Math.max(...summary.tests.map((t) => t.testId.length), 10);
  console.log(`  ${"test".padEnd(width)}  fail/runs   rate   class`);
  for (const t of summary.tests) {
    console.log(`  ${t.testId.padEnd(width)}  ${`${t.failures}/${t.runs}`.padStart(9)}  ${(t.failureRate * 100).toFixed(1).padStart(5)}%  ${t.classification}`);
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      runs: { type: "string" },
      new: { type: "boolean", default: false },
      hours: { type: "string" },
      "budget-usd": { type: "string" },
      only: { type: "string" },
    },
  });
  if (values.hours !== undefined) {
    const { runNightShift } = await import("./night-shift-main.ts");
    return runNightShift({ hours: values.hours, budgetUsd: values["budget-usd"], only: values.only, fresh: values.new ?? false });
  }
  const config = await loadConfig();
  await mkdir(RUNS_DIR, { recursive: true });

  let active = values.new ? undefined : await readJson<ActiveRun>(ACTIVE_POINTER);
  if (active && values.runs !== undefined && Number(values.runs) !== active.plannedReruns) {
    log(`note: --runs ${values.runs} ignored; run ${active.runId} was started with ${active.plannedReruns} reruns (use --new to start over)`);
  }
  if (!active) {
    active = {
      runId: newRunId(),
      plannedReruns: values.runs !== undefined ? checkReruns(values.runs, "--runs") : process.env.SCOUT_RUNS ? checkReruns(process.env.SCOUT_RUNS, "SCOUT_RUNS") : config.reruns,
      createdAt: new Date().toISOString(),
    };
    await writeFile(ACTIVE_POINTER, JSON.stringify(active, null, 2) + "\n", "utf8");
  }
  const { runId, plannedReruns } = active;
  const logPath = path.join(RUNS_DIR, `${runId}.jsonl`);
  const summaryPath = path.join(RUNS_DIR, `${runId}-summary.json`);

  const testFiles = await discoverTestFiles(config.targetDir, config.testDir);
  if (testFiles.length === 0) throw new Error(`no *.test.js files under ${path.join(config.targetDir, config.testDir)}`);

  const store = new FileWorkflowRunStore(path.join(storeDir(), "scout-runs.json"));
  const checkpointer = createWorkflowCheckpointer({ store, durability: "sync", maxCheckpoints: Infinity });
  const { workflow, rerunTool } = createScoutWorkflow({ runId, plannedReruns, targetDir: config.targetDir, testFiles, timeoutMs: config.timeoutMs, logPath, log });
  const app = createOmega({ tools: [rerunTool] });

  const snapshot = await app.getWorkflowState(runId, { checkpointer });
  if (!snapshot) {
    log(`STARTED run ${runId}: ${plannedReruns} reruns of ${testFiles.length} test files in ${config.targetDir}`);
  } else if (snapshot.status === "succeeded") {
    log(`run ${runId} already finished in Omega (checkpoint ${snapshot.checkpointId}); writing its summary`);
  } else {
    const done = Number(snapshot.values?.completed ?? 0);
    log(`RESUMED from checkpoint ${snapshot.checkpointId} (run ${runId}, ${done}/${plannedReruns} reruns completed, superstep ${snapshot.superstep}, status ${snapshot.status})`);
  }
  log(`log: ${logPath}`);
  log(`omega store: ${path.join(storeDir(), "scout-runs.json")}`);

  if (snapshot?.status !== "succeeded") {
    const out = await app.runWorkflow(workflow, { runId }, {
      threadId: runId,
      checkpointer,
      // in + one superstep per rerun + out, with headroom. The budget is cumulative across resumes.
      maxSupersteps: plannedReruns + 4,
      onEvent: (event) => {
        if (event.kind === "workflow.checkpointed" && event.checkpoint) {
          log(`  checkpoint ${event.checkpoint.id} saved (${event.checkpoint.phase}, superstep ${event.checkpoint.superstep})`);
        }
      },
    });
    if (out.status !== "succeeded") {
      log(`workflow ended ${out.status}${out.stopReason ? `: ${out.stopReason.message}` : ""}. Run \`npm start\` again to resume ${runId}.`);
      process.exitCode = 1;
      return;
    }
  }

  const { lines, malformedLines } = await readLog(logPath);
  if (malformedLines > 0) log(`note: ${malformedLines} incomplete line(s) in the log were ignored (a write cut off by a kill)`);
  const summary = summarize(lines, { runId, plannedReruns });
  await writeFile(summaryPath, JSON.stringify(summary, null, 2) + "\n", "utf8");
  await rm(ACTIVE_POINTER, { force: true });
  printSummary(summary);
  log(`wrote ${summaryPath}`);
}

main().catch((error: unknown) => {
  console.error("[scout] failed:", error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
